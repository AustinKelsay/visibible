"use client";
import { memo, useLayoutEffect, useState, useCallback, useRef, useEffect } from "react";
import { useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { bulkItemRequestId } from "../../convex/_helpers/bulkRequestId";
import { readVerseAnswer, sendWaitingOutRefusals } from "@/lib/bulk-answer";
import { BulkRecovery, type Settlement } from "@/lib/bulk-recovery";
import { BULK_PAUSES, bulkPauseMessage, isBulkPauseReason, type BulkPauseReason } from "@/lib/bulk-pause";
import { useSession } from "@/context/session-context";
import { useConvexEnabled } from "@/components/convex-client-provider";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME, readCsrfToken } from "@/lib/csrf-constants";
import { readAdvancedSettings } from "@/lib/advanced-settings";
import type { BulkQueueItem } from "@/lib/bulk-generation";

import { DEFAULT_STATE, type BulkGenerationContextType, type BulkGenerationState, type BulkGenerationStatus } from "./bulk-generation-context";

interface BulkGenerationCounters { completedCount: number; failedCount: number; skippedCount: number; totalCreditsUsed: number; }
type BulkGenerationVerse = Doc<"bulkGenerationVerses">;
type BulkVerseStatus = BulkGenerationVerse["status"];
type VerseWriteExtra = { expectedCurrentStatus?: BulkVerseStatus; creditsCost?: number; error?: string; spentRequest?: boolean; };

const RUN_LOCK_TTL_MS = 15000;
const RUN_LOCK_HEARTBEAT_MS = 5000;
const RUN_LOCK_RETRY_JITTER_MS = 250;
const RUNNER_VERSE_PAGE_SIZE = 100;
const TAB_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab-${Math.random().toString(36).slice(2)}`;

const lockKey = (id: Id<"bulkGenerations">) => `bulk-gen-lock-${id}`;
function readLock(id: Id<"bulkGenerations">): { owner: string; expiresAt: number } | null {
  try {
    return JSON.parse(window.localStorage.getItem(lockKey(id)) ?? "null");
  } catch {
    return null;
  }
}
function ownsRunLock(id: Id<"bulkGenerations">) {
  const lock = readLock(id);
  return lock?.owner === TAB_ID && lock.expiresAt > Date.now();
}

const BULK_CONCURRENCY = 4;
/** The owner (an admin session) paints eight at once; the route allows it twice the image requests (#552). */
const OWNER_BULK_CONCURRENCY = 8;

/** A Convex write that failed. It ends the run for the save recovery rather than failing the verse it was about (#552). */
class SaveFailed extends Error {}
const saved = <T,>(write: Promise<T>) =>
  write.catch((error: unknown) => {
    throw new SaveFailed(error instanceof Error ? error.message : String(error), { cause: error });
  });

/** A job's counters as its verse rows record them, never lower than the job's own (a progress write can fail). */
function countersFrom(verses: BulkGenerationVerse[], job: BulkGenerationCounters): BulkGenerationCounters {
  const done = verses.filter((verse) => verse.status === "completed");
  return {
    completedCount: Math.max(job.completedCount, done.length),
    failedCount: Math.max(job.failedCount, verses.filter((verse) => verse.status === "failed").length),
    skippedCount: Math.max(job.skippedCount, verses.filter((verse) => verse.status === "skipped").length),
    totalCreditsUsed: Math.max(job.totalCreditsUsed, done.reduce((sum, verse) => sum + (verse.creditsCost ?? 0), 0)),
  };
}

export default memo(function BulkRunner({ activeBulk, publish }: {
  activeBulk: Doc<"bulkGenerations"> | null | undefined;
  publish: (controls: BulkGenerationContextType) => void;
}) {
  const { sid, tier } = useSession();
  const convexEnabled = useConvexEnabled();
  const { isAuthenticated } = useConvexAuth();
  const convex = useConvex();
  const [state, setState] = useState<BulkGenerationState>(DEFAULT_STATE);
  const [runLoopTrigger, setRunLoopTrigger] = useState(0);
  const isPausedRef = useRef(false);
  const isCancelledRef = useRef(false);
  // A pending Pause or Stop, the job last reported, the Done count, the settlement in flight and the save retry (#563).
  const [recovery] = useState(() => new BulkRecovery());
  // A Resume that lands while a run is still draining finds no runner to start, so that run restarts once it ends.
  const resumedDuringRunRef = useRef<"refresh" | "restart" | null>(null);
  // Bumped by each run and by Dismiss; a run whose number is stale leaves shared run state to its successor.
  const runGenerationRef = useRef(0);
  const tierRef = useRef(tier);
  useEffect(() => {
    tierRef.current = tier;
  }, [tier]);
  const isRunningRef = useRef(false);
  const lostLockRef = useRef(false);
  const pausedResolverRef = useRef<(() => void) | null>(null);
  const runLockBulkIdRef = useRef<Id<"bulkGenerations"> | null>(null);
  const runLockHeartbeatRef = useRef<number | null>(null);
  const runLockRetryTimeoutRef = useRef<number | null>(null);
  const runLockChannelRef = useRef<BroadcastChannel | null>(null);
  const settingsRef = useRef<{
    modelId: string; aspectRatio: string; resolution: string; translation: string; artStyleId: string;
    engine?: "legacy" | "generic";
  } | null>(null);
  const reconciledBulkIdRef = useRef<Id<"bulkGenerations"> | null>(null);
  const createBulk = useMutation(api.bulkGenerations.create);
  const updateVerseStatus = useMutation(api.bulkGenerations.updateVerseStatus);
  const updateProgress = useMutation(api.bulkGenerations.updateProgress);
  const pauseBulk = useMutation(api.bulkGenerations.pause);
  const resumeBulk = useMutation(api.bulkGenerations.resume);
  const cancelBulk = useMutation(api.bulkGenerations.cancel);
  const bindEngine = useMutation(api.bulkGenerations.bindEngine);
  const reconcileInterrupted = useMutation(api.bulkGenerations.reconcileInterrupted);
  const stopRunLockHeartbeat = useCallback(() => {
    if (runLockHeartbeatRef.current !== null) {
      window.clearInterval(runLockHeartbeatRef.current);
      runLockHeartbeatRef.current = null;
    }
    if (runLockRetryTimeoutRef.current !== null) {
      window.clearTimeout(runLockRetryTimeoutRef.current);
      runLockRetryTimeoutRef.current = null;
    }
  }, []);
  // A retry rechecks the current job before taking a lease. It may have
  // completed or been dismissed while this tab waited for the other tab.
  const scheduleRunLockRetry = useCallback((expiresAt: number) => {
    if (runLockRetryTimeoutRef.current !== null) window.clearTimeout(runLockRetryTimeoutRef.current);
    runLockRetryTimeoutRef.current = window.setTimeout(() => {
      runLockRetryTimeoutRef.current = null;
      if (!isRunningRef.current && !isCancelledRef.current) setRunLoopTrigger(value => value + 1);
    }, Math.max(0, expiresAt - Date.now()) + RUN_LOCK_RETRY_JITTER_MS);
  }, []);
  const releaseRunLock = useCallback((bulkId = runLockBulkIdRef.current) => {
    stopRunLockHeartbeat();
    if (!bulkId) return;
    if (readLock(bulkId)?.owner === TAB_ID) window.localStorage.removeItem(lockKey(bulkId));
    runLockChannelRef.current?.postMessage({ type: "release", bulkId, owner: TAB_ID });
    runLockChannelRef.current?.close();
    runLockChannelRef.current = null;
    runLockBulkIdRef.current = null;
    lostLockRef.current = false;
  }, [stopRunLockHeartbeat]);
  const checkLease = useCallback((bulkId: Id<"bulkGenerations">) => {
    if (runLockBulkIdRef.current !== bulkId || lostLockRef.current) return false;
    const lock = readLock(bulkId);
    if (lock?.owner === TAB_ID && lock.expiresAt > Date.now()) return true;
    stopRunLockHeartbeat();
    lostLockRef.current = true;
    pausedResolverRef.current?.();
    scheduleRunLockRetry(lock?.expiresAt ?? 0);
    return false;
  }, [scheduleRunLockRetry, stopRunLockHeartbeat]);
  const acquireRunLock = useCallback((bulkId: Id<"bulkGenerations">) => {
    const existing = readLock(bulkId);
    if (existing && existing.owner !== TAB_ID && existing.expiresAt > Date.now()) {
      scheduleRunLockRetry(existing.expiresAt);
      return false;
    }
    const renew = () => window.localStorage.setItem(lockKey(bulkId), JSON.stringify({
      owner: TAB_ID, expiresAt: Date.now() + RUN_LOCK_TTL_MS,
    }));
    renew();
    if (!ownsRunLock(bulkId)) return false;
    stopRunLockHeartbeat();
    runLockBulkIdRef.current = bulkId;
    lostLockRef.current = false;
    runLockChannelRef.current?.close();
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(`bulk-gen-${bulkId}`) : null;
    runLockChannelRef.current = channel;
    if (channel) {
      channel.onmessage = () => checkLease(bulkId);
      channel.postMessage({ type: "takeover", bulkId, owner: TAB_ID });
    }
    runLockHeartbeatRef.current = window.setInterval(() => {
      // A sleeping tab may wake up before the storage event announcing its replacement.
      if (!checkLease(bulkId)) return;
      renew();
      channel?.postMessage({ type: "heartbeat", bulkId, owner: TAB_ID });
    }, RUN_LOCK_HEARTBEAT_MS);
    return true;
  }, [checkLease, scheduleRunLockRetry, stopRunLockHeartbeat]);
  const subscribedBulk = useQuery(
    api.bulkGenerations.get,
    convexEnabled && isAuthenticated && sid && state.bulkId ? { id: state.bulkId, sid } : "skip");
  const bulkForState = subscribedBulk ?? activeBulk;
  const loadAllVerses = useCallback(
    async (bulkGenerationId: Id<"bulkGenerations">) => {
      if (!sid) return [];
      const verses: BulkGenerationVerse[] = [];
      let fromOrder: number | undefined;
      let offset = 0;
      while (true) {
        const page: BulkGenerationVerse[] = await convex.query(api.bulkGenerations.getVerses, {
          sid, bulkGenerationId, limit: RUNNER_VERSE_PAGE_SIZE, fromOrder, offset,
        });
        // Orders can have gaps. Preserve tied rows even across a page boundary.
        for (const verse of page) {
          offset = verse.order === fromOrder ? offset + 1 : 1;
          fromOrder = verse.order;
          verses.push(verse);
        }
        if (page.length < RUNNER_VERSE_PAGE_SIZE) break;
      }
      return verses;
    },
    [convex, sid]);
  useEffect(() => {
    if (!bulkForState) return;
    if (isPausedRef.current && bulkForState.status === "active" && isRunningRef.current) {
      resumedDuringRunRef.current = "refresh";
    }
    recovery.report(bulkForState._id, bulkForState.status);
    isPausedRef.current = bulkForState.status === "paused" || recovery.pausing;
    isCancelledRef.current = bulkForState.status === "cancelled" || recovery.stopping;
    if (bulkForState.status !== "paused") {
      pausedResolverRef.current?.();
      pausedResolverRef.current = null;
    }
    // The job's own configuration, never current UI defaults: style and bound engine included (#178).
    settingsRef.current = {
      modelId: bulkForState.modelId, aspectRatio: bulkForState.aspectRatio, resolution: bulkForState.resolution,
      translation: bulkForState.translation, artStyleId: bulkForState.artStyleId ?? "classical",
      engine: bulkForState.engine ?? settingsRef.current?.engine,
    };
    setState((prev) => ({
      ...prev, bulkId: bulkForState._id,
      // A pause shows as the table says, live and after a reload (#552).
      status: bulkForState.status === "paused" && isBulkPauseReason(bulkForState.pausedReason)
        ? BULK_PAUSES[bulkForState.pausedReason].shows
        : bulkForState.status as BulkGenerationStatus,
      totalVerses: bulkForState.totalVerses, completedCount: bulkForState.completedCount, failedCount: bulkForState.failedCount,
      skippedCount: bulkForState.skippedCount, totalCreditsUsed: bulkForState.totalCreditsUsed,
      // A recorded reason shows its own message, whichever tab wrote it (#552); otherwise a pause's message stands
      // through the progress that verses still painting write after it (#530).
      errorMessage:
        bulkForState.status === "paused" && isBulkPauseReason(bulkForState.pausedReason)
          ? bulkPauseMessage(bulkForState.pausedReason)
          : bulkForState.status === "paused" && (prev.status === "blocked" || prev.status === "paused") ? prev.errorMessage : null,
    }));
  }, [bulkForState, recovery]);
  // Dismiss and unmount both retire the workers before a new reader in this tab can take the lease.
  const discardRun = useCallback(() => {
    runGenerationRef.current++;
    recovery.dismiss();
    resumedDuringRunRef.current = null;
    isPausedRef.current = false;
    isCancelledRef.current = false;
    isRunningRef.current = false;
    pausedResolverRef.current?.();
    settingsRef.current = null;
    releaseRunLock();
  }, [recovery, releaseRunLock]);
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      const bulkId = runLockBulkIdRef.current;
      if (bulkId && event.key === lockKey(bulkId)) checkLease(bulkId);
    };
    const handleBeforeUnload = () => releaseRunLock();
    window.addEventListener("storage", handleStorage);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      discardRun();
    };
  }, [checkLease, discardRun, releaseRunLock]);
  // A Convex write failed (a claim, an outcome, progress, reconciliation): the job starts again shortly, a few times
  // in a row, then shows why it stopped. The server job is paused too if that write gets through (#552).
  const scheduleSaveRetry = useCallback((bulkId: Id<"bulkGenerations">, dismissals: number) => {
    // A job the reader stopped or paused stays as they left it, and a reply from a dismissed job leaves its
    // successor's recovery alone.
    if (!sid) return;
    const next = recovery.countFailedSave(bulkId, dismissals, isCancelledRef.current);
    if (next === "none") return;
    if (next === "retry") {
      // A claim whose reply was lost may still have landed: the next run settles such verses from their request
      // records first, as after a reload.
      reconciledBulkIdRef.current = null;
      const generation = runGenerationRef.current;
      recovery.scheduleRetry(() => {
        if (runGenerationRef.current === generation) setRunLoopTrigger((value) => value + 1);
      });
      return;
    }
    isPausedRef.current = true;
    setState((prev) => ({ ...prev, status: BULK_PAUSES.save_failed.shows, errorMessage: bulkPauseMessage("save_failed") }));
    void pauseBulk({ id: bulkId, sid, reason: "save_failed" }).catch((error) => {
      console.error("Failed to pause bulk generation after failed saves:", error);
    });
  }, [pauseBulk, recovery, sid]);
  const runGenerationLoop = useCallback(
    async (bulkId: Id<"bulkGenerations">, queue: BulkQueueItem[], initialCounters: BulkGenerationCounters) => {
      if (!sid) return;
      if (isRunningRef.current) return;
      isRunningRef.current = true;
      const generation = ++runGenerationRef.current;
      const dismissals = recovery.dismissals;
      // A Convex write (a claim, an outcome, progress) failed: the run ends, then starts again (#552).
      let saveFailed = false;
      try {
        const current = () => runGenerationRef.current === generation;
        const setRunState: typeof setState = update => { if (current()) setState(update); };
        const counts = { ...initialCounters };
        const inFlight = new Map<number, string>();
        // A pause can return after Stop or Done. Only the run that saved it may update the reader.
        const pauseJob = async (reason: BulkPauseReason) => {
          const paused = await saved(pauseBulk({ id: bulkId, sid, reason }));
          if (!current() || paused?.updated === false || isCancelledRef.current) return;
          isPausedRef.current = true;
          setState(prev => ({
            ...prev, status: BULK_PAUSES[reason].shows, errorMessage: bulkPauseMessage(reason),
            currentVerseReference: inFlight.size ? prev.currentVerseReference : null,
          }));
        };
        const settings = settingsRef.current;
        if (!settings || !readCsrfToken()) {
          const reason = settings ? "security_token" : "settings_lost";
          console.error("Bulk generation could not start", { bulkId, reason });
          await pauseJob(reason);
          return;
        }
        // Up to four verses are painted at once (#530). Each is claimed queued → generating, so no two workers take one.
        // Pop from the end so taking each verse leaves the rest of a long queue in place.
        const pending = [...queue].reverse();
        // Verses refused for credits while others were painting: their holds may be what the balance lacked, so these
        // are tried again one at a time once the parallel workers drain.
        const deferred: BulkQueueItem[] = [];
        // The first pause stops new claims. Other workers finish saving their in-flight results.
        let halted = false;
        let workerFailed = false;
        // Whether a verse refused before admission may be sent again after a wait: not once the job stops or pauses.
        const stillWanted = () => current() && !halted && !workerFailed && !isCancelledRef.current && !isPausedRef.current && !lostLockRef.current && ownsRunLock(bulkId);
        const showInFlight = () => {
          const earliest = [...inFlight.entries()].sort(([a], [b]) => a - b)[0];
          setRunState((prev) => ({ ...prev, currentVerseReference: earliest?.[1] ?? null }));
        };
        // A reader's pause holds every worker after its current verse; resume releases them together.
        let resumed: Promise<void> | null = null;
        const waitForResume = () => resumed ??= new Promise<void>((resolve) => {
          pausedResolverRef.current = () => {
            pausedResolverRef.current = null;
            resumed = null;
            resolve();
          };
        });
        const paintItem = async (item: BulkQueueItem): Promise<boolean> => {
          const writeVerse = (status: BulkVerseStatus, extra: VerseWriteExtra, claim?: number) =>
            saved(updateVerseStatus({ sid, bulkGenerationId: bulkId, verseId: item.verseId, status, ...(claim !== undefined ? { claim } : {}), ...extra }));
          const claimResult = await writeVerse("generating", { expectedCurrentStatus: "queued" });
          if (!claimResult?.updated) return true;
          // Every later write for this verse carries the claim it belongs to, so one from a replaced claim changes nothing (#552).
          const claim = "claim" in claimResult ? claimResult.claim : undefined;
          const setVerse = (status: BulkVerseStatus, extra: VerseWriteExtra = {}) => writeVerse(status, extra, claim);
          const requeue = (spentRequest = false) =>
            setVerse("queued", { expectedCurrentStatus: "generating", ...(spentRequest ? { spentRequest: true } : {}) });
          // The verse goes back to the queue and the run takes no more. Only the run's first pause writes the job's
          // reason and shows its message; a job that was stopped meanwhile stays stopped.
          // A requeue Convex refused belongs to a replaced claim: the tab that holds the verse now decides about the job.
          const pauseFor = async (reason: BulkPauseReason, options: { spentRequest?: boolean } = {}) => {
            const first = !halted;
            halted = true;
            const moved = await requeue(options.spentRequest);
            if (first && moved?.updated && current()) await pauseJob(reason);
            return false;
          };
          try {
            const payload: Record<string, unknown> = {
              reference: item.reference,
              model: settings.modelId,
              translation: settings.translation,
              aspectRatio: settings.aspectRatio,
              resolution: settings.resolution,
              style: settings.artStyleId,
              // No guest accepts a quote for each item: the server quotes it and requires the whole estimate.
              automatic: true,
              // The bound engine, once known: the route refuses rather than admits on another engine.
              ...(settings.engine ? { engine: settings.engine } : {}),
              requestId: bulkItemRequestId(bulkId, item.order, item.attempt),
            };
            const csrfToken = readCsrfToken();
            if (!csrfToken) {
              console.error("Bulk generation paused: missing csrfToken before fetch", {
                bulkId,
                verseId: item.verseId,
                csrfCookieName: CSRF_COOKIE_NAME,
                hasCookieString: document.cookie.length > 0,
                csrfToken: null,
              });
              return await pauseFor("security_token");
            }
            const submit = () => fetch("/api/generate-image", {
              method: "POST",
              headers: { "Content-Type": "application/json", [CSRF_HEADER_NAME]: csrfToken },
              body: JSON.stringify(payload),
            });
            // A verse sent back after a wait goes to the front of the queue. After losing the run lock the new owner
            // reconciles this verse: writing it back could undo that owner's claim.
            const putBack = async () => {
              if (!current()) return false;
              if (lostLockRef.current || !ownsRunLock(bulkId)) {
                lostLockRef.current = true;
                return false;
              }
              if (!(await requeue())?.updated) return false;
              pending.push(item);
              return true;
            };
            // Stop, Pause or another tab may have taken over while the claim was out: nothing is sent then.
            if (!stillWanted()) return await putBack();
            const overlappedAtSend = inFlight.size > 1;
            const response = await sendWaitingOutRefusals(submit, stillWanted);
            if (!response) return await putBack();
            const answer = await readVerseAnswer(response);
            switch (answer.kind) {
              case "painted": {
                if (!settings.engine && answer.engine) {
                  // The first accepted item binds the job; every later item is submitted with this engine.
                  settings.engine = answer.engine;
                  await bindEngine({ sid, id: bulkId, engine: answer.engine }).catch((error) => {
                    console.error("Failed to bind bulk job engine:", error);
                  });
                }
                // Counted only once saved: a refused write means another tab's claim holds the verse, and it records the outcome.
                if (!(await setVerse("completed", { expectedCurrentStatus: "generating", creditsCost: answer.creditsCost }))?.updated) return false;
                counts.completedCount++;
                counts.totalCreditsUsed += answer.creditsCost;
                if (current()) recovery.resetSaveFailures();
                break;
              }
              case "credits": {
                // A refused hold whose request could not be withdrawn, or a refused final charge, left its request
                // failed: the requeue marks it spent, and Convex gives the verse its next request id only then (#562).
                // Other verses' holds may be what the balance lacked: this one is tried again, alone, once they settle,
                // under the id Convex now has for it.
                if (overlappedAtSend || inFlight.size > 1) {
                  const moved = await requeue(true);
                  if (moved?.updated) deferred.push("attempt" in moved ? { ...item, attempt: moved.attempt } : item);
                  return false;
                }
                return await pauseFor("credits", { spentRequest: true });
              }
              case "pause":
                return await pauseFor(answer.reason, { spentRequest: answer.spentRequest });
              case "failed":
                if (!(await setVerse("failed", { expectedCurrentStatus: "generating", error: answer.error }))?.updated) return false;
                counts.failedCount++;
                break;
            }
          } catch (err) {
            // Only the image request and its answer fail the verse; a failed save ends the run for the save recovery.
            if (err instanceof SaveFailed) throw err;
            if (!(await setVerse("failed", { expectedCurrentStatus: "generating", error: err instanceof Error ? err.message : "Unknown error" }))?.updated) return false;
            counts.failedCount++;
          }
          await updateProgress({ sid, id: bulkId, ...counts });
          const progress = { ...counts };
          setRunState(prev => ({
            ...prev, ...progress,
            // A pause, this run's or one another tab recorded, keeps its message through late progress.
            errorMessage: halted || prev.status === "paused" || prev.status === "blocked" ? prev.errorMessage : null,
          }));
          return !halted;
        };
        const worker = async (limit = Infinity) => {
          for (let taken = 0; !halted && !workerFailed && taken < limit; taken++) {
            // A dismissed run's lease is gone because another job may hold the lock now, not because this one lost it.
            if (!current()) return;
            if (lostLockRef.current || !ownsRunLock(bulkId)) {
              lostLockRef.current = true;
              return;
            }
            if (isCancelledRef.current) return;
            if (isPausedRef.current) {
              await waitForResume();
              taken--;
              continue;
            }
            const item = pending.pop();
            if (!item) return;
            inFlight.set(item.order, item.reference);
            showInFlight();
            try {
              if (!(await paintItem(item))) return;
            } catch (error) {
              // A failed write stops new claims; the run lock is released only once every worker has settled, so
              // workers waiting for Resume are woken to finish.
              workerFailed = true;
              saveFailed = true;
              pausedResolverRef.current?.();
              throw error;
            } finally {
              inFlight.delete(item.order);
              showInFlight();
            }
          }
        };
        const runWorkers = async (count: number, limit?: number) => {
          const settled = await Promise.allSettled(Array.from({ length: count }, () => worker(limit)));
          const rejected = settled.find((result): result is PromiseRejectedResult => result.status === "rejected");
          if (rejected) throw rejected.reason;
        };
        // An unbound job paints one verse at a time until one binds it, so every later verse goes out bound (#178).
        while (current() && !settings.engine && pending.length > 0 && !halted && !isCancelledRef.current && !lostLockRef.current) {
          await runWorkers(1, 1);
        }
        await runWorkers(tierRef.current === "admin" ? OWNER_BULK_CONCURRENCY : BULK_CONCURRENCY);
        // Verses refused for credits while others painted are tried again one at a time; a refusal now pauses the job.
        if (deferred.length > 0) {
          pending.push(...deferred.reverse());
          await runWorkers(1);
        }
        if (current() && !lostLockRef.current && !isCancelledRef.current && !isPausedRef.current && !halted) {
          setState((prev) => ({...prev, status: "completed", currentVerseReference: null, errorMessage: null }));
        }
      } catch (error) {
        if (error instanceof SaveFailed) saveFailed = true;
        console.error("Bulk generation loop failed:", error);
      } finally {
        // Dismiss already released this job's lock; the heartbeat now belongs to the successor.
        if (runGenerationRef.current === generation) {
          const lostLock = lostLockRef.current;
          releaseRunLock(bulkId);
          pausedResolverRef.current = null;
          isRunningRef.current = false;
          const resumed = resumedDuringRunRef.current;
          resumedDuringRunRef.current = null;
          // A failed write may still have landed (a claim whose reply was lost): the next sync settles such verses from
          // their request records, whether or not this run tries again.
          if (saveFailed || lostLock) reconciledBulkIdRef.current = null;
          // The reader's Resume restarts the job at once; otherwise a run that ended on a failed save tries again shortly.
          if ((resumed || lostLock) && !isPausedRef.current && !isCancelledRef.current) {
            setRunLoopTrigger((value) => value + 1);
          } else if (saveFailed && !lostLock && !isPausedRef.current && !isCancelledRef.current) {
            scheduleSaveRetry(bulkId, dismissals);
          }
        }
      }
    },
    [
      updateVerseStatus, updateProgress, pauseBulk, bindEngine,
      recovery, releaseRunLock, scheduleSaveRetry, sid,
    ]);
  useEffect(() => {
    if (!bulkForState) return;
    let cancelled = false;
    const syncRunnerQueue = async () => {
      const bulkId = bulkForState._id;
      const dismissals = recovery.dismissals;
      // Nothing is written or started while the recovery holds this job (`BulkRecovery.holds`). Checked again after
      // every read, since each hold can outlast the start of any of them (#552).
      // The run lock this sync took to settle interrupted verses goes back unless the run it starts holds it.
      let settlement: Settlement | null = null;
      let launched = false;
      const held = () => recovery.holds(bulkId, settlement);
      // Keep the first server reference and a fresh snapshot on Resume. Later
      // progress already comes from this tab's workers and the job subscription.
      if (held()) return;
      const hasProgress = bulkForState.completedCount + bulkForState.failedCount + bulkForState.skippedCount > 0;
      if (isRunningRef.current) {
        if (resumedDuringRunRef.current === "refresh" && bulkForState.status === "active") {
          resumedDuringRunRef.current = "restart";
        } else if (hasProgress) return;
      }
      try {
        let verses = await loadAllVerses(bulkId);
        if (cancelled || held()) return;
        let generatingVerse = verses.find(verse => verse.status === "generating");
        const showGenerating = (verse: BulkGenerationVerse) => setState(prev =>
          prev.currentVerseReference === verse.reference ? prev : { ...prev, currentVerseReference: verse.reference });
        // Other tabs can display the current verse. Only the lock owner may
        // reconcile interrupted requests or start work.
        if (sid && !isRunningRef.current && reconciledBulkIdRef.current !== bulkId && generatingVerse) {
          if (!acquireRunLock(bulkId)) return showGenerating(generatingVerse);
          settlement = recovery.startSettlement(bulkId);
          try {
            await reconcileInterrupted({ sid, id: bulkId });
          } catch (error) {
            // Not settled: the job tries again like any failed save (#552).
            scheduleSaveRetry(bulkId, dismissals);
            throw error;
          }
          reconciledBulkIdRef.current = bulkId;
          if (!cancelled) verses = await loadAllVerses(bulkId);
          // A newer snapshot met this settlement in flight: the fresh sync it is owed picks the job up.
          if (cancelled || settlement.skippedSync) return;
          generatingVerse = verses.find(verse => verse.status === "generating");
        }
        if (generatingVerse) showGenerating(generatingVerse);
        if (bulkForState.status !== "active" || isRunningRef.current) return;
        const pendingQueue = verses.filter(verse => verse.status === "queued");
        // The rows are the record of each verse's outcome; a progress write that failed leaves the job's counters behind.
        const counters = countersFrom(verses, bulkForState);
        // Every verse has an outcome but the job never heard: its last progress write failed. Save it from the rows.
        if (
          sid && !generatingVerse && pendingQueue.length === 0 &&
          counters.completedCount + counters.failedCount + counters.skippedCount >= bulkForState.totalVerses) {
          if (held()) return;
          try {
            await updateProgress({ sid, id: bulkId, ...counters });
          } catch (error) {
            if (!cancelled) scheduleSaveRetry(bulkId, dismissals);
            throw error;
          }
        }
        if (isPausedRef.current || held() || !pendingQueue.length) return;
        if (!acquireRunLock(bulkForState._id)) return;
        isCancelledRef.current = false;
        launched = true;
        void runGenerationLoop(bulkForState._id, pendingQueue, counters);
      } catch (error) {
        if (!cancelled) console.error("Failed to load bulk generation queue:", error);
      } finally {
        if (settlement) {
          recovery.endSettlement(settlement);
          // Dismiss gave this lock back already; the lease held now may be the next job's.
          if (!launched && dismissals === recovery.dismissals && runLockBulkIdRef.current === bulkId) releaseRunLock(bulkId);
          // A sync this settlement held belonged to its job: after Done there is none to owe.
          if (!launched && settlement.skippedSync && dismissals === recovery.dismissals) setRunLoopTrigger((value) => value + 1);
        }
      }
    };
    void syncRunnerQueue();
    return () => {
      cancelled = true;
    };
  }, [acquireRunLock, bulkForState, loadAllVerses, reconcileInterrupted, recovery, releaseRunLock, runGenerationLoop, runLoopTrigger, scheduleSaveRetry, sid, updateProgress]);
  const startBulkGeneration = useCallback<BulkGenerationContextType["startBulkGeneration"]>(
    async (params) => {
      if (!sid || !convexEnabled || !isAuthenticated) return;
      const advanced = readAdvancedSettings();
      const settings = {
        modelId: params.modelId ?? advanced.imageModel, aspectRatio: params.aspectRatio ?? advanced.aspectRatio,
        resolution: params.resolution ?? advanced.resolution, translation: params.translation, artStyleId: params.artStyleId ?? "classical",
      };
      if (params.queue.length === 0) throw new Error("Cannot start bulk generation with an empty queue");
      const { dismissals } = recovery;
      const bulk = await createBulk({
        sid, scopeType: params.scope.type, scopeLabel: params.scopeLabel, startVerseId: params.queue[0].verseId,
        estimatedTotalCredits: params.estimatedTotalCredits, ...settings,
        verses: params.queue.map((v) => ({ verseId: v.verseId, reference: v.reference, order: v.order })),
      });
      // A subscription can show a finished job before its creation reply arrives.
      if (dismissals !== recovery.dismissals) return;
      const { bulkId, status, totalVerses, completedCount, failedCount, skippedCount, totalCreditsUsed } = bulk;
      const counts = { completedCount, failedCount, skippedCount, totalCreditsUsed };
      setState(prev => ({
        bulkId, status, totalVerses, ...counts, errorMessage: null,
        currentVerseReference: bulk.created ? params.queue[0].reference : prev.currentVerseReference,
      }));
      if (!bulk.created) return;
      isPausedRef.current = false;
      isCancelledRef.current = false;
      settingsRef.current = settings;
      if (acquireRunLock(bulkId)) void runGenerationLoop(bulkId, params.queue, counts);
    },
    [sid, convexEnabled, isAuthenticated, acquireRunLock, createBulk, recovery, runGenerationLoop]);
  const changeJob = useCallback(async (action: "pause" | "resume" | "cancel") => {
    const { bulkId: id, status } = state;
    if (!id || !sid) return;
    const { dismissals } = recovery;
    if (action === "pause") {
      recovery.pausing = isPausedRef.current = true;
    } else if (action === "cancel") {
      recovery.stopping = isCancelledRef.current = true;
      isPausedRef.current = false;
      pausedResolverRef.current?.();
    } else {
      recovery.clearRetry();
    }

    const mutate = { pause: pauseBulk, resume: resumeBulk, cancel: cancelBulk }[action];
    let updated = false;
    let failed = false;
    try {
      updated = (await mutate({ id, sid }))?.updated;
    } catch (error) {
      failed = true;
      console.error(`Failed to ${action} bulk generation:`, error);
    }
    // Done releases the old job's holds. A late reply must not touch the next job or its lease.
    if (dismissals !== recovery.dismissals) return;
    if (action === "pause") recovery.pausing = false;
    if (action === "cancel") recovery.stopping = false;

    // A failed save can block the UI even though the server still considers the job active.
    const restart = action === "resume" && !failed && bulkForState?.status === "active" && !isRunningRef.current;
    if (!updated && !restart) {
      if (action === "resume" && !failed) return;
      isPausedRef.current = status === "paused" || status === "blocked";
      if (action === "cancel") isCancelledRef.current = status === "cancelled";
      if (action === "pause" && !isPausedRef.current) pausedResolverRef.current?.();
      if (action !== "resume" && !isRunningRef.current) setRunLoopTrigger(value => value + 1);
      return;
    }

    if (action === "pause") {
      setState(prev => ({ ...prev, status: "paused", errorMessage: null }));
      return;
    }
    recovery.resetSaveFailures();
    if (action === "cancel") {
      recovery.clearRetry();
      setState(prev => ({ ...prev, status: "cancelled", currentVerseReference: null, errorMessage: null }));
      releaseRunLock(id);
      return;
    }
    setState(prev => ({ ...prev, status: "active", errorMessage: null }));
    if (isRunningRef.current) resumedDuringRunRef.current = "refresh";
    isPausedRef.current = false;
    lostLockRef.current = false;
    pausedResolverRef.current?.();
    if (!updated) setRunLoopTrigger(value => value + 1);
  }, [state, sid, recovery, pauseBulk, resumeBulk, cancelBulk, bulkForState, releaseRunLock]);
  const dismissBulkGeneration = useCallback(() => {
    discardRun();
    setState(DEFAULT_STATE);
  }, [discardRun]);
  useLayoutEffect(() => {
    publish({
      state, startBulkGeneration, dismissBulkGeneration,
      pauseBulkGeneration: () => changeJob("pause"),
      resumeBulkGeneration: () => changeJob("resume"),
      cancelBulkGeneration: () => changeJob("cancel"),
    });
  }, [publish, state, startBulkGeneration, changeJob, dismissBulkGeneration]);
  return null;
});
