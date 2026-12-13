"use client";
import { useContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useConvexEnabled } from "@/components/convex-client-provider";
import { usePreferences } from "@/context/preferences-context";
import { useAdvancedSettings } from "@/lib/advanced-settings";
import { useSession } from "@/context/session-context";
import { imageModelsUrl, useEffectiveArtStyle, useWorkScope } from "@/context/work-scope-context";
import {
  canAffordImageGeneration, DEFAULT_IMAGE_ESTIMATED_CREDITS_COST, getEstimatedCreditsCostForResolution, DEFAULT_ETA_SECONDS,
} from "@/lib/image-models";
import {
  type GenerationTriggerSource, trackCreditsInsufficient, trackGenerationError, trackImageGenerated, trackImageGenerationStarted,
} from "@/lib/analytics";
import { resolveHasCreditsAfterGeneration } from "@/lib/analytics-event-utils";
import { CSRF_HEADER_NAME, readCsrfToken } from "@/lib/csrf-constants";
import { computeImageGenerationProgress } from "@/lib/image-generation-progress";
import { artStyleLabel, resolveArtStyle } from "@/lib/art-styles";
import { formatQuote, parseQuote, parseStaleQuote, sameQuoteNumbers, type DisplayQuote } from "@/lib/quote-display";
import { ChapterCatalog, type Catalog, type CatalogCache } from "./chapter-catalog";
import { IMAGES_UNAVAILABLE } from "@/lib/image-errors";

/** How long the moment and settings must hold still before their quote is read. */
const QUOTE_DEBOUNCE_MS = 400;

const pending: CatalogCache = new Map();

function readCatalog(url: string, key: string, chapter: CatalogCache | null) {
  const cache = chapter ?? pending;
  const existing = cache.get(key);
  if (existing) return existing;
  const request = fetch(url, { cache: "no-store" }).then(async response => {
    if (!response.ok) throw new Error("Image pricing unavailable");
    const catalog: Catalog = await response.json();
    if (!Array.isArray(catalog.models)) throw new Error("Invalid image catalog");
    return catalog;
  });
  cache.set(key, request);
  const forget = () => cache.delete(key);
  void request.then(chapter ? undefined : forget, forget);
  return request;
}

export interface VerseGenerationOptions {
  verseId: string | null; reference: string | undefined;
  styleImageCount: number | undefined; autoGenerateBlocked?: boolean; quoteVisible?: boolean; onAttemptStart?: () => void;
  onImage?: (image: { savedImageId: string | null; url: string; model: string }) => void;
}

// Contents needs only the shared catalog. It never starts a single-image request or quote.
export function useImagePricing() {
  const { imageModel, resolution, aspectRatio: imageAspectRatio } = useAdvancedSettings();
  const { artStyle, offered: offeredStyles } = useEffectiveArtStyle();
  const catalogUrl = imageModelsUrl(useWorkScope());
  const isConvexEnabled = useConvexEnabled();
  const { tier, sid, isLoading: sessionLoading } = useSession();
  const chapter = useContext(ChapterCatalog);
  const catalogKey = JSON.stringify([catalogUrl, sid, tier]);
  const waitingForSession = Boolean(chapter && sessionLoading);
  const [pricing, setPricing] = useState<{ key: string; catalog: Catalog | null }>();
  useEffect(() => {
    if (waitingForSession) return;
    let cancelled = false;
    readCatalog(catalogUrl, catalogKey, chapter).catch(() => null)
      .then(catalog => { if (!cancelled) setPricing({ key: catalogKey, catalog }); });
    return () => { cancelled = true; };
  }, [catalogUrl, catalogKey, chapter, waitingForSession]);
  const catalog = pricing?.key === catalogKey && !waitingForSession ? pricing.catalog : undefined;
  const pricingLoaded = catalog !== undefined;
  const configured = catalog ? catalog.configured !== false : undefined;
  const styleAvailability = catalog?.artStyles ?? null;
  const model = catalog?.models.find(m => m.id === imageModel);
  const effectiveCost = (model && getEstimatedCreditsCostForResolution(model, resolution)) ?? DEFAULT_IMAGE_ESTIMATED_CREDITS_COST;
  const pricingPending = isConvexEnabled && !pricingLoaded;
  const styleAvailable = resolveArtStyle(artStyle, styleAvailability, offeredStyles).available !== false;
  let pricingUnavailable: string | undefined;
  if (pricingLoaded) {
    if (!model) pricingUnavailable = catalog ? "Saved model unavailable. Choose another model." : "Image pricing unavailable. Reopen the reader to retry.";
    else if (model.creditsCost == null || model.availability === "unavailable") {
      pricingUnavailable = model.unavailableReason || "Image pricing is unavailable right now. Please try again shortly.";
    } else if (!styleAvailable) {
      pricingUnavailable = `${artStyleLabel(artStyle)} is temporarily unavailable for new images. Saved images stay available; choose another style to generate.`;
    }
  }
  return { configured, pricingPending, pricingUnavailable, effectiveCost, effectiveEta: model?.etaSeconds ?? DEFAULT_ETA_SECONDS,
    available: pricingLoaded && !pricingUnavailable, artStyle, imageModel, imageAspectRatio, imageResolution: resolution };
}

export function useVerseGeneration({
  verseId, reference, styleImageCount, autoGenerateBlocked = false, quoteVisible = true, onAttemptStart, onImage,
}: VerseGenerationOptions) {
  const { translation, autoGenerate } = usePreferences();
  const scope = useWorkScope();
  const { tier, credits, sid, isLoading: sessionLoading } = useSession();
  const { configured, pricingPending, pricingUnavailable, effectiveCost, effectiveEta, available,
    artStyle, imageModel, imageAspectRatio, imageResolution } = useImagePricing();
  const isAdmin = tier === "admin";
  const canGenerate = available && (isAdmin || canAffordImageGeneration(credits, effectiveCost));
  const showCreditsCost = useConvexEnabled() && !isAdmin && available;
  const [error, setError] = useState<string | null>(null);
  // Each caller is keyed by verse. A finished attempt prevents another automatic paint, even after a failure.
  type Attempt = { requestId: string; startedAt: number; following?: boolean };
  const [attempt, setAttempt] = useState<Attempt | "done" | null>(null);
  const active = attempt === "done" ? null : attempt;
  const isGenerating = active !== null;
  const activeRequest = useRef<AbortController | null>(null);
  const { isAuthenticated } = useConvexAuth();
  const status = useQuery(api.verseImages.getGenerationRequestStatus,
    isAuthenticated && active ? { requestId: active.requestId } : "skip");
  const phase = status?.status === "generating" ? "generating" : "starting";
  if (active?.following && (status?.status === "succeeded" || status?.status === "failed")) {
    setAttempt("done");
    if (status.status === "failed") setError(status.error || "The original generation failed");
  }
  const [progress, setProgress] = useState(0);
  const startedAt = active?.startedAt;
  useEffect(() => {
    if (startedAt === undefined) return;
    const timer = window.setInterval(() => setProgress(computeImageGenerationProgress(Date.now() - startedAt, effectiveEta)), 200);
    return () => window.clearInterval(timer);
  }, [startedAt, effectiveEta]);
  useEffect(() => () => activeRequest.current?.abort(), []);
  const callbacksRef = useRef({ onAttemptStart, onImage });
  useEffect(() => { callbacksRef.current = { onAttemptStart, onImage }; });
  const imageRequest = useMemo(() => ({
    reference, model: imageModel, translation, aspectRatio: imageAspectRatio, resolution: imageResolution,
    style: artStyle,
    // A prose moment names its work and unit; the reference is then only a label.
    ...(scope ? { workId: scope.workId, unitId: scope.unitId } : {}),
  }), [reference, imageModel, translation, imageAspectRatio, imageResolution, artStyle, scope]);
  // The server's quote for this image (#60): the estimate and maximum the generate controls show, and the id a click
  // accepts. It is read again when the moment, a setting or the balance changes, and after each attempt, since a
  // quote is accepted once.
  const [quoteEpoch, setQuoteEpoch] = useState(0);
  const [quoteState, setQuoteState] = useState<{ key: string; quote: DisplayQuote; confirm?: "changed" | "unconfirmed" } | null>(null);
  const quoteKey = verseId && reference ? JSON.stringify([sid, tier, verseId, imageRequest, credits, quoteEpoch]) : null;
  const offer = quoteState?.key === quoteKey ? quoteState : null;
  const quote = offer?.quote ?? null;
  const priceToConfirm = offer?.confirm;
  // The owner is not charged and a guest without credits cannot accept, so neither is quoted.
  const quoteWanted = quoteVisible && showCreditsCost && !sessionLoading && credits > 0 && !isGenerating;
  const quoteLabel = quote ? formatQuote(quote) : null;
  const priceNotice = priceToConfirm && quoteLabel
    ? `${priceToConfirm === "changed" ? "The price changed." : "Please confirm the price."} ${quoteLabel}.`
    : null;
  useEffect(() => {
    if (!quoteKey || !quoteWanted || priceToConfirm) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const csrfToken = readCsrfToken();
      if (!csrfToken) return;
      try {
        const response = await fetch("/api/generate-image/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json", [CSRF_HEADER_NAME]: csrfToken },
          body: JSON.stringify(imageRequest), signal: controller.signal,
        });
        const fresh = response.ok ? parseQuote((await response.json())?.quote) : null;
        if (!controller.signal.aborted) setQuoteState(fresh ? { key: quoteKey, quote: fresh } : null);
      } catch {
        // No price is shown; a click still asks the server, which answers with the quote to accept.
      }
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [quoteKey, quoteWanted, imageRequest, priceToConfirm]);
  const generateImage = useCallback(async (source: GenerationTriggerSource) => {
    if (!verseId || !reference || activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    callbacksRef.current.onAttemptStart?.();
    setError(null);
    setQuoteState(null);
    const acceptedQuote = quote;
    let keepQuote = false;
    const fail = (message: string, errorType: string) => {
      setError(message);
      trackGenerationError({ imageModel, artStyle, errorType, source, tier, hasCredits: credits > 0 });
    };
    const clientRequestId = typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const current = { requestId: clientRequestId, startedAt: Date.now() };
    setAttempt(current);
    setProgress(computeImageGenerationProgress(0, effectiveEta));
    let next: Attempt | "done" = "done";
    try {
      const csrfToken = readCsrfToken();
      const payload: Record<string, unknown> = {
        ...imageRequest, requestId: clientRequestId,
        // An automatic image has no click to accept a quote; the server then requires the whole estimate.
        ...(source === "auto_generate" ? { automatic: true } : acceptedQuote ? { quoteId: acceptedQuote.quoteId } : {}),
      };
      const existingImageCount = styleImageCount ?? 0;
      const generationNumber = existingImageCount + 1;
      if (existingImageCount > 0) payload.generation = generationNumber;
      if (!csrfToken) return fail("Security check failed. Please refresh the page and try again.", "csrf_missing");
      trackImageGenerationStarted({
        imageModel: imageModel || "unknown", aspectRatio: imageAspectRatio, resolution: imageResolution, artStyle, generationNumber,
        source, tier, hasCredits: credits > 0,
      });
      const submit = () => fetch("/api/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json", [CSRF_HEADER_NAME]: csrfToken },
        body: JSON.stringify(payload), signal: controller.signal,
      });
      let response = await submit();
      // A quote that no longer holds: nothing was started, and the answer carries a fresh quote. At the price the
      // guest just accepted (the quote had only expired) it is accepted for them, once; at any other price, or when
      // none was on screen, it is shown and waits for another click.
      let conflictBody: unknown;
      for (let attempt = 0; response.status === 409; attempt++) {
        conflictBody = await response.json().catch(() => null);
        const fresh = parseStaleQuote(response.status, conflictBody);
        if (!fresh) break;
        if (controller.signal.aborted) return;
        if (attempt > 0 || !sameQuoteNumbers(fresh, acceptedQuote)) {
          keepQuote = true;
          if (quoteKey) setQuoteState({ key: quoteKey, quote: fresh, confirm: acceptedQuote ? "changed" : "unconfirmed" });
          return;
        }
        payload.quoteId = fresh.quoteId;
        conflictBody = undefined;
        response = await submit();
      }
      if (controller.signal.aborted) return;
      if (response.status === 403) {
        const body = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        const reason = `${body?.error ?? ""} ${body?.message ?? ""}`.toLowerCase();
        if (reason.includes("csrf")) return fail("Security check failed. Please refresh the page and try again.", "csrf_failed");
        if (reason.includes("disabled")) return fail("Image generation is disabled", "disabled");
        return fail("Request blocked. Please refresh the page and try again.", "forbidden");
      }
      if (response.status === 401) return fail("Session required - please refresh the page", "unauthorized");
      if (response.status === 402) {
        setError("Insufficient credits");
        trackCreditsInsufficient({ feature: "image", source, requiredCredits: effectiveCost, tier, hasCredits: credits > 0 });
        return;
      }
      const data = conflictBody !== undefined ? conflictBody as Record<string, unknown> | null : await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        // A retryable refusal (a scene still preparing, a style not admitted) and an outage carry their own explanation.
        const explained = data?.retryable || data?.error === IMAGES_UNAVAILABLE;
        const detail = response.status === 503 && explained && typeof data?.message === "string" ? data.message : null;
        throw new Error(detail ? `${data?.error || "Preparing scene"}: ${detail}` : String(data?.error || "Failed to generate image"));
      }
      if (response.status === 202 && data?.reused) {
        next = { ...current, requestId: typeof data.requestId === "string" ? data.requestId : clientRequestId, following: true };
        return;
      }
      if (typeof data?.imageUrl === "string" && data.imageUrl) {
        const modelUsed = typeof data.model === "string" && data.model ? data.model : imageModel || "unknown";
        const savedImageId = typeof data.savedImageId === "string" ? data.savedImageId : null;
        trackImageGenerated({
          imageModel: modelUsed,
          aspectRatio: typeof data.aspectRatio === "string" && data.aspectRatio ? data.aspectRatio : imageAspectRatio,
          resolution: imageResolution,
          artStyle: typeof data.style === "string" ? data.style : artStyle,
          generationNumber: typeof data.generationNumber === "number" && data.generationNumber ? data.generationNumber : generationNumber,
          source,
          durationMs: typeof data.durationMs === "number" ? data.durationMs : undefined,
          tier,
          hasCredits: resolveHasCreditsAfterGeneration({
            returnedCredits: typeof data.credits === "number" ? data.credits : undefined,
            currentCredits: credits,
          }),
        });
        callbacksRef.current.onImage?.({ savedImageId, url: data.imageUrl, model: modelUsed });
      } else {
        throw new Error("Missing image URL");
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      const errorMessage = err instanceof Error ? err.message : "Failed to generate image";
      console.error("Image generation error:", err);
      // Sanitize error type for analytics (avoid leaking sensitive details)
      const errorType =
        err instanceof TypeError ? "network_error" :
        errorMessage.includes("Missing image URL") ? "missing_url" :
        errorMessage.includes("timed out") ? "timeout" : "generation_failed";
      fail(errorMessage, errorType);
    } finally {
      if (!controller.signal.aborted) {
        activeRequest.current = null;
        setAttempt(next);
        // The quote was used by this attempt (or was never read): read a new one, unless a fresh one is waiting.
        if (!keepQuote) setQuoteEpoch((epoch) => epoch + 1);
      }
    }
  }, [verseId, reference, imageRequest, quote, quoteKey, artStyle, styleImageCount, imageModel, imageAspectRatio, imageResolution, tier, credits, effectiveCost, effectiveEta]);
  const generate = useCallback((source: GenerationTriggerSource) => {
    if (pricingPending || pricingUnavailable) return;
    void generateImage(source);
  }, [generateImage, pricingPending, pricingUnavailable]);
  // Spend-down grace applies only to explicit requests. A waiting price confirmation also counts as an attempt.
  const automatic = autoGenerate && available && !autoGenerateBlocked && styleImageCount === 0 &&
    !sessionLoading && (isAdmin || credits >= effectiveCost);
  useEffect(() => {
    if (automatic && !attempt) void generateImage("auto_generate");
  }, [automatic, attempt, generateImage]);
  return {
    canGenerate, configured, pricingPending, pricingUnavailable, effectiveCost,
    showCreditsCost, quote, priceNotice, isGenerating, progress, phase, error,
    generate,
  };
}
