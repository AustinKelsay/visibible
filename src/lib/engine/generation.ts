// Image generation through the request path (ADR 0012). One admitted request: deployed inputs checked against the registered
// analysis → the moment and its in-section neighbours from the imported reference text → the section's cast with its canon
// stages → current reference blobs, sent inline as JPEGs → one prompt built from the text itself, rejected before any paid
// call when over budget → a prompt-aware quote, whose estimate and maximum the guest has accepted (#60) → the request record
// with its engine commitments and the exact packet snapshot → a hold of exactly the accepted maximum → one provider call →
// settlement from actual usage, never above that maximum, or the accepted estimate when usage is missing → the saved image
// with WEB text and full provenance. A scene that cannot be packed is declined before any request record exists, and a replay
// never pays twice.
import type { FunctionArgs } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { fetchImageModels, CREDIT_USD, DEFAULT_IMAGE_MODEL, canAffordImageGeneration, getProviderName } from "../image-models";
import {
  buildGeminiImageRequest, directGeminiImageModels, parseGeminiImageResponse, supportsDirectGeminiImageModel,
} from "../gemini-provider";
import { imageCapabilities, IMAGE_BILLING_VERSION } from "../image-catalog";
import { extractNoImageText, extractOpenRouterUsageUsd, findResponseImageUrl, reportsZeroUsageUsd, summarizeNoImageResponse } from "../image-response";
import { logApiFailure, logApiTimeout, logInfo, logSettlementEvent, logWarn, redactSid } from "../observability";
import { LEAN_PROMPT_VERSION } from "./lean";
import { BILLING_POLICY_VERSION, QUOTE_STALE_ERROR, QUOTE_STALE_STATUS, imageQuoteAmounts, imageQuoteFingerprint } from "../quotes";
import { quoteGenericImage } from "./quote";
import { createReferenceBlobCache } from "./references";
import { assembleLean, type ReferenceRecord } from "./lean-assemble";
import { loadWorkInputs, type MomentRange, type WorkInputs } from "./work-inputs";
import type { ConvexClient, GenericEngine, GenericGenerationInput, GenericGenerationOutcome } from "./dispatch";
import { analysisAccess, listAnalysisRecords } from "./analysis-records";
import { makeThumbnail as makeThumbnailFromBytes } from "../thumbnails";
import { ART_STYLE_UNAVAILABLE, DAILY_LIMIT_EXCEEDED, IMAGES_UNAVAILABLE } from "../image-errors";

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
type Runtime = GenericGenerationInput["runtime"];
type Blob = { bytes: Uint8Array; mimeType: string };
export type GenericEngineDeps = {
  loadInputs?: (workId: string) => Promise<WorkInputs>; fetch?: FetchLike;
  loadReferenceBytes?: (runtime: Runtime, storageId: string) => Promise<Blob>;
  toJpeg?: (blob: Blob) => Promise<Blob>; makeThumbnail?: (imageUrl: string) => Promise<string>; modelId?: string;
  imageTimeoutMs?: () => number; now?: () => number; sleep?: (ms: number) => Promise<void>;
};

const DEFAULT_COST_MARKUP_MULTIPLIER = 1.25;
const COST_EVENT_PERSIST_TIMEOUT_MS = 1500;
const TIMEOUT_PREFIX = "Image generation timed out after";
const BIBLE_REFERENCE_TRANSLATION = "web";
const REFERENCE_FETCH_TIMEOUT_MS = 10_000;
// A thumbnail takes well under a second; past this the picture is saved without one.
const THUMBNAIL_TIMEOUT_MS = 5_000;

// A provider refusal made before any work is not billed, so sending the call again keeps one paid call per image (ADR 0012).
const PROVIDER_RETRIES = 2;
const PROVIDER_RETRY_DELAYS_MS = [2000, 4000];
const PROVIDER_RETRY_AFTER_CAP_MS = 10_000;
const GEMINI_DEFAULT_COOLDOWN_MS = 60_000;
const GEMINI_AUTH_COOLDOWN_MS = 300_000;
const GEMINI_MIN_RETRY_AFTER_COOLDOWN_MS = 15_000;
const GEMINI_MAX_RETRY_AFTER_COOLDOWN_MS = 300_000;

// Provider answers that say nothing is wrong with this request, only that images cannot be made now: the key is refused or out
// of credit (401, 402), the call timed out or was rate limited (408, 429), or the provider is down.
const PROVIDER_UNAVAILABLE_STATUSES = new Set([401, 402, 408, 429]);
const PROVIDER_REASON_LIMIT = 300;
// What a provider's reason may echo that must not reach a log: known key shapes (OpenRouter `sk-`, Google `AIza` and `AQ.`), a
// bearer credential in any case, and any unbroken run of 32 or more letters, digits or underscores, the shape of other
// providers' keys.
const CREDENTIAL_PATTERN = /\b(sk-[\w-]{8,}|AIza[\w-]{30,}|AQ\.[\w.-]{20,}|bearer\s+\S+|\w{32,})/gi;

/** A `Retry-After` header as a wait in ms: delay seconds or an HTTP date (RFC 9110), or null when absent or unreadable. */
function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const seconds = Number(header.trim());
  if (header.trim() !== "" && Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : null;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

// A provider answer other than success: the reason it gave and which limit refused it (OpenRouter's
// `error.metadata.limit_source`).
class ProviderError extends Error {
  constructor(
    readonly status: number, reason: string, readonly limitSource: string | null = null, readonly providerCode: unknown = null,
    readonly retryAfterMs: number | null = null, readonly providerLabel = "OpenRouter",
  ) {
    super(`${providerLabel} API error ${status}: ${reason}`);
    this.name = "ProviderError";
  }
  get providerUnavailable(): boolean {
    return PROVIDER_UNAVAILABLE_STATUSES.has(this.status) || this.status >= 500;
  }
  // Rate limits and a full in-flight budget clear on their own, so the call is sent again; a used-up key cap or balance does
  // not (#530).
  get temporary(): boolean {
    return this.status === 429 || (this.status === 402 && this.limitSource === "openrouter_in_flight_budget");
  }
}

async function readProviderError(response: Response, providerLabel = "OpenRouter"): Promise<ProviderError> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  const error = body?.error;
  const text = (value: unknown) => typeof value === "string" ? value.trim() : value === undefined || value === null ? "" : JSON.stringify(value);
  const fields = error && typeof error === "object"
    ? error as { message?: unknown; metadata?: { raw?: unknown; provider_name?: unknown; limit_source?: unknown; provider_code?: unknown } }
    : { message: error };
  const raw = text(fields.metadata?.raw);
  const provider = text(fields.metadata?.provider_name);
  const joined = [text(fields.message), raw && (provider ? `${provider}: ${raw}` : raw)].filter(Boolean).join(" | ");
  const reason = joined ? joined.replace(CREDENTIAL_PATTERN, "[redacted]").slice(0, PROVIDER_REASON_LIMIT) : "no reason given";
  // Only short, plain values reach the log: these fields come from the provider and are not otherwise masked.
  const limitSource = fields.metadata?.limit_source;
  const providerCode = fields.metadata?.provider_code;
  const plain = (value: unknown) => typeof value === "string" && /^[\w.-]{1,64}$/.test(value) && value.replace(CREDENTIAL_PATTERN, "") === value;
  return new ProviderError(
    response.status,
    reason,
    plain(limitSource) ? limitSource as string : null,
    typeof providerCode === "number" || plain(providerCode) ? providerCode : null,
    retryAfterMs(response.headers?.get("retry-after") ?? null),
    providerLabel,
  );
}

/** Decide whether a direct Gemini failure should immediately fall back to OpenRouter and for how long to cool down. */
function geminiFallbackCooldown(error: unknown): { cooldownMs: number; reason: string } | null {
  if (error instanceof ProviderError) {
    if (error.status === 401 || error.status === 402 || error.status === 403) {
      return { cooldownMs: GEMINI_AUTH_COOLDOWN_MS, reason: `http_${error.status}` };
    }
    if (error.status === 429) {
      const cooldownMs = error.retryAfterMs !== null
        ? Math.min(GEMINI_MAX_RETRY_AFTER_COOLDOWN_MS, Math.max(GEMINI_MIN_RETRY_AFTER_COOLDOWN_MS, error.retryAfterMs))
        : GEMINI_DEFAULT_COOLDOWN_MS;
      return { cooldownMs, reason: "http_429" };
    }
    if (error.status === 408 || error.status >= 500) {
      return { cooldownMs: GEMINI_DEFAULT_COOLDOWN_MS, reason: `http_${error.status}` };
    }
    return null;
  }
  if (error instanceof Error && error.name !== "AbortError") {
    return { cooldownMs: GEMINI_DEFAULT_COOLDOWN_MS, reason: "network_error" };
  }
  return null;
}

function imageTimeoutMsFromEnv() {
  const parsed = Number.parseInt(process.env.OPENROUTER_IMAGE_TIMEOUT_MS || "45000", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 45000;
}

async function defaultLoadReferenceBytes(runtime: Runtime, storageId: string): Promise<Blob> {
  const located = await runtime.convex.query(api.analysis.getReferenceBlobUrl, { serverSecret: runtime.serverSecret, storageId: storageId as never });
  if (!located?.url) throw new Error(`Reference blob ${storageId} is missing`);
  const response = await fetch(located.url, { signal: AbortSignal.timeout(REFERENCE_FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Reference blob ${storageId} returned ${response.status}`);
  return { bytes: new Uint8Array(await response.arrayBuffer()), mimeType: located.contentType ?? response.headers.get("content-type") ?? "image/png" };
}

async function defaultToJpeg(blob: Blob): Promise<Blob> {
  if (blob.mimeType === "image/jpeg") return blob;
  const sharp = (await import("sharp")).default;
  const out = await sharp(Buffer.from(blob.bytes)).jpeg({ quality: 88 }).toBuffer();
  return { bytes: new Uint8Array(out), mimeType: "image/jpeg" };
}

async function defaultMakeThumbnail(imageUrl: string): Promise<string> {
  const match = imageUrl.match(/^data:[^;]+;base64,(.+)$/);
  if (!match) throw new Error("The picture is not image data");
  return makeThumbnailFromBytes(new Uint8Array(Buffer.from(match[1], "base64")));
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, timeout]).finally(() => { if (timer) clearTimeout(timer); });
}

export function createGenericEngine(deps: GenericEngineDeps = {}): GenericEngine {
  const loadInputs = deps.loadInputs ?? ((workId: string) => loadWorkInputs(workId));
  const fetchImpl: FetchLike = deps.fetch ?? ((input, init) => fetch(input, init));
  const loadReferenceBytes = deps.loadReferenceBytes ?? defaultLoadReferenceBytes;
  const toJpeg = deps.toJpeg ?? defaultToJpeg;
  const makeThumbnail = deps.makeThumbnail ?? defaultMakeThumbnail;
  const modelId = deps.modelId ?? DEFAULT_IMAGE_MODEL;
  const imageTimeoutMs = deps.imageTimeoutMs ?? imageTimeoutMsFromEnv;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // One bounded JPEG cache per Convex client (one per server instance in production).
  const caches = new WeakMap<object, ReturnType<typeof createReferenceBlobCache>>();
  const cacheFor = (runtime: Runtime) => {
    let cache = caches.get(runtime.convex);
    if (!cache) {
      cache = createReferenceBlobCache(async (storageId) => (await toJpeg(await loadReferenceBytes(runtime, storageId))).bytes);
      caches.set(runtime.convex, cache);
    }
    return cache;
  };
  const momentLists = new Map<string, Promise<MomentRange[]>>();
  const listMomentsFor = (convex: ConvexClient, workId: string, generation: number) => (): Promise<MomentRange[]> => {
    const key = `${workId}#${generation}`;
    let list = momentLists.get(key);
    if (!list) {
      list = listAnalysisRecords(convex, workId, generation, "moment")
        .then((records) => records.filter((r) => r.payload.kind === "moment").map((r) => ({ id: r.recordId, firstUnit: (r.payload as { firstUnit: string }).firstUnit, lastUnit: (r.payload as { lastUnit: string }).lastUnit })))
        .catch((error) => { momentLists.delete(key); throw error; });
      momentLists.set(key, list);
    }
    return list;
  };
  return {
    id: `generic:${modelId}`,
    async execute(input): Promise<GenericGenerationOutcome> {
      const { runtime, workId, sid } = input;
      const { convex, serverSecret, requestContext } = runtime;
      const decline = (status: number, error: string, message: string, retryable: boolean, details?: Record<string, unknown>): Extract<GenericGenerationOutcome, { kind: "declined" }> =>
        ({ kind: "declined", status, error, message, retryable, ...(details ? { details } : {}) });
      const preparing = (message: string, details?: Record<string, unknown>) => decline(503, "Preparing scene", message, true, details);
      const respond = (status: number, body: Record<string, unknown>): GenericGenerationOutcome => ({ kind: "response", status, body });
      // Shared with the outer guard: once a request record exists, any unexpected throw must release the hold and fail it.
      let generationId: string | undefined;
      let reservationMade = false;
      let started = 0;
      type Progress = Omit<FunctionArgs<typeof api.verseImages.updateGenerationRequest>, "requestId" | "generationId" | "serverSecret" | "status">;
      const update = (status: "succeeded" | "failed", updates: Progress) =>
        convex.mutation(api.verseImages.updateGenerationRequest, { requestId: input.requestId, generationId, status, serverSecret, ...updates });
      const markFailed = (error: string) =>
        update("failed", { error, ...(started ? { durationMs: now() - started } : {}) }).catch(() => null);
      const release = async (stage: string) => {
        if (!reservationMade || !generationId) return;
        await convex.action(api.sessions.releaseReservation, { sid, generationId, serverSecret }).catch((error) => {
          logSettlementEvent({ context: requestContext, outcome: "release_failed", sid, generationId, details: { stage } });
          logApiFailure({ context: requestContext, stage, error, statusCode: 500, sid, generationId });
        });
      };
      try {
      // 1. Deployed inputs must be the ones the active analysis was registered against.
      let inputs: WorkInputs;
      try {
        inputs = await loadInputs(workId);
      } catch (error) {
        logApiFailure({ context: requestContext, stage: "generic_inputs", error, statusCode: 503, sid });
        return preparing("The work's inputs are not available on this server.");
      }
      if (inputs.workVersion !== input.readiness.workVersion || inputs.briefVersion !== input.readiness.briefVersion) {
        logWarn("generic.inputs_mismatch", { requestId: input.requestId, workId, deployedWork: inputs.workVersion, registeredWork: input.readiness.workVersion, deployedBrief: inputs.briefVersion, registeredBrief: input.readiness.briefVersion });
        return preparing("The deployed work or brief differs from the registered analysis.");
      }
      const localSyntheticMoments = process.env.LOCAL_SYNTHETIC_MOMENTS === "true" && workId === "bible-web";
      const syntheticBibleRecord = (kind: "moment" | "section" | "entry", recordId: string) => {
        if (!localSyntheticMoments || kind === "entry") return null;
        if (kind === "moment") {
          const match = recordId.match(/^(.+-\d+)-\d+$/);
          if (!match) return null;
          return { recordId, version: "local", payload: { kind: "moment", firstUnit: recordId, lastUnit: recordId, sectionId: match[1] } };
        }
        const units = inputs.work.units.filter((u) => u.divisionId === recordId);
        if (!units.length) return null;
        const book = units[0].rootDivisionId;
        const ntBooks = new Set(["matthew", "mark", "luke", "john", "acts", "romans", "1-corinthians", "2-corinthians", "galatians", "ephesians", "philippians", "colossians", "1-thessalonians", "2-thessalonians", "1-timothy", "2-timothy", "titus", "philemon", "hebrews", "james", "1-peter", "2-peter", "1-john", "2-john", "3-john", "jude", "revelation"]);
        const era = book === "revelation"
          ? "visionary-heaven-and-the-end-of-days"
          : ntBooks.has(book)
            ? "roman-era-judea-galilee-and-the-early-church"
            : book === "genesis" || book === "job"
              ? "primeval-and-patriarchal-ancient-near-east"
              : ["exodus", "leviticus", "numbers", "deuteronomy", "joshua", "judges", "ruth"].includes(book)
                ? "exodus-wilderness-and-conquest-of-canaan"
                : "monarchy-of-israel-and-judah";
        return { recordId, version: "local", payload: { kind: "section", firstUnit: units[0].id, lastUnit: units[units.length - 1].id, era, cast: [] } };
      };
      const cache = cacheFor(runtime);
      let assembled;
      try {
        assembled = await assembleLean({
          inputs,
          getRecord: async (kind, recordId) => {
            const existing = await convex.query(api.analysis.getActiveRecord, { workId, kind, recordId, ...analysisAccess(workId) });
            return (existing ?? syntheticBibleRecord(kind, recordId)) as never;
          },
          listMoments: listMomentsFor(convex, workId, input.readiness.activeGeneration),
          getReference: (kind, recordId) => convex.query(api.analysis.getReference, { workId, kind, recordId, ...analysisAccess(workId) }) as Promise<ReferenceRecord | null>,
          loadReference: (storageId) => cache.get(storageId),
          onReferenceSkipped: (kind, id, reason) => logInfo("generic.reference_skipped", { requestId: input.requestId, workId, kind, id, reason }),
          onReferenceUnavailable: (kind, id, error) => logWarn("generic.reference_unavailable", { requestId: input.requestId, workId, kind, id, error: error instanceof Error ? error.message : String(error) }),
        }, { workId, unitId: input.verseId, styleId: input.styleId, aspectRatio: input.aspectRatio });
      } catch (error) {
        logApiFailure({ context: requestContext, stage: "generic_moment_lookup", error, statusCode: 503, sid });
        return preparing("The work's analysis could not be read.");
      }
      if (!assembled.ok) {
        switch (assembled.reason) {
          case "style": return decline(503, ART_STYLE_UNAVAILABLE, assembled.message, false);
          case "unit": return decline(400, "Invalid or unavailable reference", assembled.message, false);
          case "moment": return preparing(assembled.message);
          case "canon":
            logWarn("generic.cast_without_canon", { requestId: input.requestId, workId, momentId: input.verseId, message: assembled.message });
            return preparing(assembled.message);
          case "context":
            logApiFailure({ context: requestContext, stage: "generic_moment_context", error: assembled.error, statusCode: 503, sid });
            return preparing(assembled.message);
          case "packet":
            await convex.mutation(api.analysis.noteAttention, { serverSecret, workId, reason: "prompt_over_budget", kind: "moment", recordId: assembled.momentId, detail: assembled.message }).catch(() => {});
            logWarn("generic.prompt_over_budget", { requestId: input.requestId, workId, momentId: assembled.momentId, message: assembled.message });
            return decline(503, "Scene unavailable", assembled.message, false);
        }
      }
      const { momentId, sectionId, context, prompt, packet, sentReferences, styleEntry } = assembled;
      const { style } = styleEntry;
      const unit = inputs.work.getUnit(input.verseId);
      const directGeminiOnly = !runtime.openRouterApiKey && Boolean(runtime.geminiApiKey);
      const geminiFirstWithFallback = Boolean(
        runtime.openRouterApiKey &&
        runtime.geminiApiKey &&
        runtime.geminiMonthlyBudgetUsd &&
        runtime.geminiMonthlyBudgetUsd > 0 &&
        supportsDirectGeminiImageModel(modelId),
      );
      // 7. A quote for the actual prompt and the references that will be sent.
      let catalog;
      try {
        catalog = directGeminiOnly
          ? { models: directGeminiImageModels() }
          : await fetchImageModels(runtime.openRouterApiKey);
      } catch (error) {
        logApiFailure({ context: requestContext, stage: "generic_catalog", error, statusCode: 503, sid });
        return decline(503, "Model or settings unavailable", "The image model catalog could not be read. Please try again.", true);
      }
      const model = catalog.models.find((m) => m.id === modelId);
      const capabilities = imageCapabilities(modelId);
      if (!model || model.availability === "unavailable" || !capabilities) {
        return decline(503, "Model or settings unavailable", model?.unavailableReason ?? "The image model is not available right now. Please try again.", true);
      }
      if (!capabilities.aspectRatios.includes(input.aspectRatio)) return decline(400, "Unsupported image settings", "The image model does not support this aspect ratio.", false);
      const quote = quoteGenericImage({ modelId, billing: model.billing, resolution: input.resolution, promptChars: prompt.length, referenceImages: sentReferences.length });
      if (!quote) return decline(503, "Model or settings unavailable", "The image cannot be priced right now. Please try again.", true);
      if (!quote.withinEnvelope) {
        await convex.mutation(api.analysis.noteAttention, { serverSecret, workId, reason: "quote_over_envelope", kind: "moment", recordId: momentId, detail: `Quote of ${quote.credits} credits (${quote.promptTokens} prompt tokens, ${quote.referenceImages} references) passes the image envelope` }).catch(() => {});
        return decline(503, "Scene unavailable", "This scene cannot be rendered within the image price envelope.", false);
      }
      const requestId = input.requestId;
      // 8. Refuse before admission so a refused request id stays usable after a top-up or reset. An explicit image
      // may spend a short balance down; automatic and bulk generation must cover the whole estimate.
      const explicit = !input.automatic;
      const affordable = input.isOwner || (explicit ? canAffordImageGeneration(input.session.credits, quote.credits) : input.session.credits >= quote.credits);
      if (!affordable) {
        return respond(402, { error: "Insufficient credits", requestId, required: quote.credits, available: input.session.credits });
      }
      // The estimate and the maximum charge: what a quote shows, and what this request holds and settles within.
      const { estimateCredits: estimatedCreditsCost, maximumCredits } = imageQuoteAmounts(quote.credits, input.isOwner ? null : input.session.credits);
      const estimatedCostUsd = estimatedCreditsCost * CREDIT_USD;
      const reservationCreditsCost = maximumCredits;
      const reservationCostUsd = reservationCreditsCost * CREDIT_USD;
      if (!input.isOwner && input.session.dailySpendUsd + reservationCostUsd > input.session.dailySpendLimitUsd) {
        return respond(429, { error: DAILY_LIMIT_EXCEEDED, dailyLimit: input.session.dailySpendLimitUsd, dailySpent: input.session.dailySpendUsd, requestId, remaining: Math.max(0, input.session.dailySpendLimitUsd - input.session.dailySpendUsd) });
      }
      // 8b. The quote. Its terms are recomputed here from the request about to be made, so a quote issued for another
      // prompt, setting, price or balance is refused, with a fresh one, before any record, hold or model call.
      const quoteTerms = {
        sid, operation: "image" as const, policyVersion: BILLING_POLICY_VERSION, estimateCredits: estimatedCreditsCost, maximumCredits,
        fingerprint: imageQuoteFingerprint({
          workId, unitId: unit.id, reference: input.reference, translationId: input.translationId, styleId: style.id, modelId,
          aspectRatio: input.aspectRatio, resolution: input.resolution, prompt, referenceImages: sentReferences.length, billingVersion: model.billing?.version ?? IMAGE_BILLING_VERSION,
          rates: model.billing,
        }),
      };
      let quoteId: string | undefined;
      try {
        if (input.quoteOnly) {
          return respond(200, { quote: input.isOwner ? null : await convex.mutation(api.quotes.create, { ...quoteTerms, serverSecret }) });
        }
        if (!input.isOwner && input.automatic) {
          quoteId = (await convex.mutation(api.quotes.create, { ...quoteTerms, usedBy: requestId, serverSecret })).quoteId;
        } else if (!input.isOwner) {
          const acceptance = input.quoteId
            ? await convex.mutation(api.quotes.accept, { ...quoteTerms, quoteId: input.quoteId, usedBy: requestId, serverSecret })
            : { accepted: false as const, reason: "missing" as const };
          if (!acceptance.accepted) {
            logInfo("generic.quote_stale", { requestId, sid: redactSid(sid), reason: acceptance.reason });
            return respond(QUOTE_STALE_STATUS, {
              error: QUOTE_STALE_ERROR, message: "The price for this image needs to be confirmed again.", reason: acceptance.reason, requestId,
              quote: await convex.mutation(api.quotes.create, { ...quoteTerms, serverSecret }),
            });
          }
          quoteId = input.quoteId;
        }
      } catch (error) {
        logApiFailure({ context: requestContext, stage: "generic_quote", error, statusCode: 503, sid });
        return decline(503, "Unable to safely start image generation", "Please try again.", true);
      }
      // 9. One request identity, bound to the generic engine and its commitments.
      const commitments = { workId, momentId, briefVersion: inputs.briefVersion, analysisGeneration: input.readiness.activeGeneration, promptVersion: LEAN_PROMPT_VERSION, billingVersion: IMAGE_BILLING_VERSION };
      try {
        const admission = await convex.mutation(api.verseImages.createGenerationRequest, {
          requestId, sid, verseId: unit.id, translationId: input.translationId, reference: input.reference, modelId,
          aspectRatio: input.aspectRatio, resolution: input.resolution, promptVersion: LEAN_PROMPT_VERSION, estimatedCreditsCost, estimatedCostUsd, serverSecret, inputFingerprint: input.inputFingerprint, generationId: crypto.randomUUID(),
          executorVersion: "next-image-v1", billingPolicyVersion: BILLING_POLICY_VERSION, ...(quoteId ? { quoteId } : {}), maximumCreditsCost: maximumCredits,
          engine: "generic", artStyleId: style.id, engineCommitments: commitments, renderingPacket: packet,
        });
        if (admission.alreadyExists) return { kind: "existing", admission };
        if (!admission.generationId) throw new Error("Missing admitted billing identity");
        generationId = admission.generationId;
      } catch (error) {
        logApiFailure({ context: requestContext, stage: "image_admission", error, statusCode: 503, sid });
        return decline(503, "Unable to safely start image generation", "Please try again.", true);
      }
      // 11. The guest's hold, exactly the accepted maximum, or the owner's audit entry.
      const hold = { sid, amount: maximumCredits, modelId, generationId, costUsd: reservationCostUsd, serverSecret };
      if (!input.isOwner) {
        let reserve;
        try {
          reserve = await convex.action(api.sessions.reserveCredits, hold);
        } catch (error) {
          // The hold may have committed before the error reached us: release by generation id, which is a no-op otherwise.
          logApiFailure({ context: requestContext, stage: "generic_reserve", error, statusCode: 503, sid, generationId });
          reservationMade = true;
          await release("generic_release_after_reserve_error");
          await markFailed("Credit reservation failed");
          return decline(503, "Unable to safely start image generation", "Please try again.", true);
        }
        if (!reserve.success) {
          // Nothing was held or attempted: withdraw the request so its id can be sent again (#530). Should that fail,
          // it ends failed as before, but only if it is still this admission's: a retry may already own the id.
          const withdrawn = await convex.mutation(api.verseImages.withdrawRefusedRequest, { requestId, generationId, serverSecret })
            .then((result) => result.withdrawn, () => false);
          if ("dailyLimit" in reserve) {
            if (!withdrawn) await markFailed(DAILY_LIMIT_EXCEEDED);
            return respond(429, { error: DAILY_LIMIT_EXCEEDED, dailyLimit: reserve.dailyLimit, dailySpent: reserve.dailySpent, requestId, remaining: reserve.remaining });
          }
          if (!withdrawn) await markFailed("Insufficient credits");
          return respond(402, { error: "Insufficient credits", requestId, required: estimatedCreditsCost, available: "available" in reserve ? reserve.available : 0 });
        }
        reservationMade = true;
      } else {
        await convex.action(api.sessions.logAdminUsage, { sid, endpoint: "generate-image", modelId, estimatedCredits: reservationCreditsCost, estimatedCostUsd: reservationCostUsd, serverSecret })
          .catch((error) => logWarn("generic.admin_audit_failed", { requestId, error: error instanceof Error ? error.message : String(error) }));
      }
      // `recorded` is what the request record keeps (and a replay answers with) when it differs from what the reader is told.
      const fail = async (status: number, error: string, message: string, { discardImage = false, retryable, recorded = message }: { discardImage?: boolean; retryable?: boolean; recorded?: string } = {}) => {
        // Marking failed first lets a save still in flight observe it and clean up its own blobs.
        // Without a confirmed mark the hold stays held, since a save may still commit.
        const marked = await markFailed(recorded);
        const body = { error, message, requestId, ...(retryable !== undefined ? { retryable } : {}) };
        if (!marked?.success) return respond(status, body);
        if (discardImage && generationId) {
          await convex.action(api.verseImages.discardImageByGenerationId, { generationId, serverSecret }).catch(() => {});
        }
        await release("generic_release_on_failure");
        return respond(status, body);
      };
      // 12. One provider call, references inline after the prompt in packet order.
      started = now();
      const timeoutMs = imageTimeoutMs();
      type ProviderRoute = "gemini-direct" | "openrouter";
      const callProvider = async (route: ProviderRoute): Promise<Record<string, unknown>> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const response = route === "gemini-direct"
            ? (() => {
                const req = buildGeminiImageRequest({
                  modelId, prompt, references: sentReferences, aspectRatio: input.aspectRatio, resolution: input.resolution,
                });
                return fetchImpl(req.url, {
                  method: "POST",
                  headers: { "x-goog-api-key": runtime.geminiApiKey!, "Content-Type": "application/json" },
                  body: JSON.stringify(req.body),
                  signal: controller.signal,
                });
              })()
            : fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
                method: "POST",
                headers: { Authorization: `Bearer ${runtime.openRouterApiKey}`, "Content-Type": "application/json", "HTTP-Referer": process.env.OPENROUTER_REFERRER || "http://localhost:3000", "X-Title": process.env.OPENROUTER_TITLE || "visibible" },
                body: JSON.stringify({
                  model: modelId,
                  messages: [{ role: "user", content: [
                    { type: "text", text: prompt },
                    ...sentReferences.map((r) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${Buffer.from(r.bytes).toString("base64")}` } })),
                  ] }],
                  modalities: ["image", "text"],
                  image_config: { aspect_ratio: input.aspectRatio, ...(capabilities.resolutions.length > 1 && { image_size: input.resolution }) },
                  usage: { include: true },
                }),
                signal: controller.signal,
              });
          const resolved = await response;
          if (!resolved.ok) throw await readProviderError(resolved, route === "gemini-direct" ? "Google Gemini" : "OpenRouter");
          return (await resolved.json()) as Record<string, unknown>;
        } finally {
          clearTimeout(timer);
        }
      };
      type ImageAttempt = { data: Record<string, unknown>; imageUrl: string; providerRequestId: string | undefined; directUsageUsd?: number | null };
      const toAttempt = (data: Record<string, unknown>, route: ProviderRoute): ImageAttempt | { noImage: string } => {
        if (route === "gemini-direct") {
          const parsed = parseGeminiImageResponse(data, modelId);
          if ("noImage" in parsed) return parsed;
          return { data, imageUrl: parsed.imageUrl, providerRequestId: parsed.providerRequestId, directUsageUsd: parsed.usageUsd };
        }
        const choices = Array.isArray(data.choices) ? data.choices : [];
        const message = choices[0] && typeof choices[0] === "object" ? (choices[0] as { message?: unknown }).message : undefined;
        const imageUrl = findResponseImageUrl(message);
        if (!imageUrl) return { noImage: extractNoImageText(message) ?? "Model returned no image output." };
        return { data, imageUrl, providerRequestId: typeof data.id === "string" ? data.id : undefined };
      };
      let usedRoute: ProviderRoute = directGeminiOnly ? "gemini-direct" : "openrouter";
      let firstData: Record<string, unknown> | undefined;
      let geminiBudgetReserved = false;
      const settleGeminiBudget = async (
        outcome: "settled" | "returned",
        opts?: { costUsd?: number; cooldownMs?: number; fallbackReason?: string },
      ) => {
        if (!geminiBudgetReserved || !generationId) return;
        geminiBudgetReserved = false;
        await convex.mutation(api.geminiBudget.settle, {
          generationId,
          outcome,
          ...(opts?.costUsd !== undefined ? { costUsd: opts.costUsd } : {}),
          ...(opts?.cooldownMs !== undefined ? { cooldownMs: opts.cooldownMs } : {}),
          ...(opts?.fallbackReason ? { fallbackReason: opts.fallbackReason } : {}),
          serverSecret,
        }).catch((error) => {
          logWarn("generic.gemini_budget_settle_failed", {
            requestId, generationId, outcome, error: error instanceof Error ? error.message : String(error),
          });
        });
      };
      try {
        if (geminiFirstWithFallback) {
          const estimatedGeminiUsd = quote.providerUsd > 0 ? quote.providerUsd : estimatedCostUsd;
          try {
            const budget = await convex.mutation(api.geminiBudget.reserve, {
              generationId,
              estimatedCostUsd: estimatedGeminiUsd,
              monthlyBudgetUsd: runtime.geminiMonthlyBudgetUsd!,
              serverSecret,
            });
            if (budget.allowed) {
              geminiBudgetReserved = true;
            } else {
              logInfo("generic.gemini_skipped", { requestId, generationId, reason: budget.reason });
            }
          } catch (error) {
            logWarn("generic.gemini_budget_reserve_failed", {
              requestId, generationId, error: error instanceof Error ? error.message : String(error),
            });
          }
          if (geminiBudgetReserved) {
            try {
              firstData = await callProvider("gemini-direct");
              usedRoute = "gemini-direct";
            } catch (error) {
              const fallback = geminiFallbackCooldown(error);
              if (fallback) {
                await settleGeminiBudget("returned", { cooldownMs: fallback.cooldownMs, fallbackReason: fallback.reason });
                logWarn("generic.gemini_fallback", { requestId, generationId, reason: fallback.reason, cooldownMs: fallback.cooldownMs });
              } else {
                const timedOut = error instanceof Error && error.name === "AbortError";
                await settleGeminiBudget(timedOut ? "settled" : "returned");
                throw error;
              }
            }
          }
        }
        if (!firstData) {
          const fallbackRoute: ProviderRoute = directGeminiOnly ? "gemini-direct" : "openrouter";
          usedRoute = fallbackRoute;
          for (let attempt = 0; ; attempt++) {
            try {
              firstData = await callProvider(fallbackRoute);
              break;
            } catch (error) {
              if (!(error instanceof ProviderError)) throw error;
              // A provider that asks for a longer wait than the request can spend is not sent the call early.
              const retrying = error.temporary && attempt < PROVIDER_RETRIES && (error.retryAfterMs ?? 0) <= PROVIDER_RETRY_AFTER_CAP_MS;
              logWarn("generic.provider_refused", { requestId, generationId, status: error.status, limitSource: error.limitSource, providerCode: error.providerCode, attempt: attempt + 1, retrying });
              if (!retrying) throw error;
              await sleep(error.retryAfterMs ?? PROVIDER_RETRY_DELAYS_MS[attempt]);
            }
          }
        }
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "AbortError";
        if (timedOut) {
          logApiTimeout({ context: requestContext, stage: "openrouter_generation", timeoutMs, sid, generationId });
          return fail(504, "Image generation timed out", `${TIMEOUT_PREFIX} ${timeoutMs}ms`);
        }
        if (error instanceof ProviderError && error.providerUnavailable) {
          // Nothing was made, so nothing is charged; the reader is told to come back rather than shown a failure. This
          // request id is spent (a retry under it replays the failure), so it is not `retryable`; a new request may succeed.
          logApiFailure({ context: requestContext, stage: "openrouter_unavailable", error, statusCode: 503, sid, generationId });
          return fail(503, IMAGES_UNAVAILABLE, "No credits were used. Please try again later.", { retryable: false, recorded: `${error.providerLabel} API error ${error.status}` });
        }
        logApiFailure({ context: requestContext, stage: "generate_image_handler", error, statusCode: 500, sid, generationId });
        // The provider's reason stays in the log: the request record and the answer carry only its status.
        const detail = error instanceof ProviderError ? `${error.providerLabel} API error ${error.status}` : error instanceof Error ? error.message : "Failed to generate image";
        return fail(500, "Failed to generate image", detail);
      }
      const first = toAttempt(firstData, usedRoute);
      if ("noImage" in first) {
        await settleGeminiBudget("returned");
        logWarn("generic.no_image", { requestId, generationId, ...summarizeNoImageResponse(firstData) });
        return fail(500, "Model returned no image output", first.noImage);
      }
      const { data, imageUrl, providerRequestId, directUsageUsd } = first;
      if (usedRoute === "gemini-direct") {
        await settleGeminiBudget("settled", directUsageUsd !== null && directUsageUsd !== undefined ? { costUsd: directUsageUsd } : undefined);
      }
      const durationMs = now() - started;
      // 13. The saved image: the work's reference text, never the reader's translation, with full provenance.
      const provenance = {
        workId, momentId, sectionId, eraId: packet.eraId, styleId: packet.styleId, styleVersion: packet.styleVersion, briefVersion: packet.briefVersion,
        promptVersion: packet.promptVersion, depictionVersion: packet.depictionVersion, analysisGeneration: input.readiness.activeGeneration,
        canon: packet.canon, references: packet.references.map((r) => ({ kind: r.kind, id: r.id, version: r.version })), requestTranslationId: input.translationId,
      };
      const sourceTranslationId = workId === "bible-web" ? BIBLE_REFERENCE_TRANSLATION : workId;
      // The small copy is saved with the picture. Making it can fail; the picture is then saved alone and readers use
      // the full picture.
      const openRouterUsageUsd = usedRoute === "gemini-direct" ? (directUsageUsd ?? null) : extractOpenRouterUsageUsd(data);
      // A reported cost of zero is known usage, not missing data: it settles at the one-credit minimum.
      const reportedZero = usedRoute === "gemini-direct" ? directUsageUsd === 0 : reportsZeroUsageUsd(data);
      const usedActual = openRouterUsageUsd !== null || reportedZero;
      let actualCredits = estimatedCreditsCost;
      let actualCostUsd = estimatedCostUsd;
      if (openRouterUsageUsd !== null) {
        try {
          const actual = await convex.action(api.costs.quoteUsdCost, { usd: openRouterUsageUsd, serverSecret });
          actualCredits = actual.credits; actualCostUsd = actual.billedUsd;
        } catch (error) {
          logWarn("generic.neutral_quote_failed", { requestId, error: error instanceof Error ? error.message : String(error) });
          actualCostUsd = openRouterUsageUsd * DEFAULT_COST_MARKUP_MULTIPLIER;
          actualCredits = Math.max(1, Math.ceil(actualCostUsd / CREDIT_USD));
        }
      } else if (reportedZero) {
        actualCredits = 1; actualCostUsd = CREDIT_USD;
      } else {
        logWarn("generic.usage_missing", { requestId, generationId, fallbackCredits: estimatedCreditsCost, referenceImages: sentReferences.length });
      }
      // A guest is never charged more than the maximum they accepted; Visibible absorbs the rest. The wallet's daily
      // limit still counts the image's full cost, so work above the cap is not free of that limit.
      let chargedCredits = actualCredits;
      let chargedCostUsd = actualCostUsd;
      let chargeCapped: { wantedCredits: number; chargedCredits: number } | null = null;
      if (reservationMade && actualCredits > maximumCredits) {
        chargeCapped = { wantedCredits: actualCredits, chargedCredits: maximumCredits };
        chargedCredits = maximumCredits;
        chargedCostUsd = maximumCredits * CREDIT_USD;
        logSettlementEvent({ context: requestContext, outcome: "capped", sid, generationId, details: { maximumCredits, wantedCredits: actualCredits } });
      }
      let thumbnailUrl: string | undefined;
      try {
        thumbnailUrl = await withTimeout(makeThumbnail(imageUrl), THUMBNAIL_TIMEOUT_MS, "Thumbnail timed out");
      } catch (error) {
        logWarn("generic.thumbnail_failed", { requestId, generationId, error: error instanceof Error ? error.message : String(error) });
      }
      let savedImageId: string | undefined;
      try {
        const saved = await convex.action(api.verseImages.saveImage, {
          verseId: unit.id, imageUrl, ...(thumbnailUrl ? { thumbnailUrl } : {}), model: modelId, prompt, reference: context.moment.reference, verseText: context.moment.text,
          generationNumber: input.generationNumber ?? undefined, promptVersion: LEAN_PROMPT_VERSION, translationId: sourceTranslationId,
          provider: getProviderName(modelId), providerRequestId, creditsCost: chargedCredits, costUsd: chargedCostUsd, durationMs,
          aspectRatio: input.aspectRatio, generationId, requestId, engine: "generic", artStyleId: style.id, provenance, serverSecret,
        });
        if (saved && typeof saved.id === "string") savedImageId = saved.id;
      } catch (error) {
        logApiFailure({ context: requestContext, stage: "generic_save_image", error, statusCode: 500, sid, generationId });
        // The save may have committed before its response was lost; the discard happens after the failure mark.
        return fail(500, "Failed to generate image", "The image could not be saved", { discardImage: true });
      }
      // Settlement follows persistence: a picture that could not be saved releases its hold instead of charging.
      // 14. Settlement from actual usage, or from the accepted estimate when usage is missing (recorded as estimated).
      // Only the debit can report the final balance. A hold may exceed the actual charge.
      let updatedCredits: number | undefined;
      let settlementPending = false;
      if (reservationMade) {
        let deduct: Awaited<ReturnType<typeof convex.action<typeof api.sessions.deductCredits>>> | undefined;
        let settleError: unknown;
        // A lost response is ambiguous. A retry is safe: the second call sees the charge and reports it.
        for (let attempt = 0; attempt < 2 && deduct === undefined; attempt++) {
          try {
            deduct = await convex.action(api.sessions.deductCredits, { ...hold, actualAmount: chargedCredits, actualCostUsd });
          } catch (error) {
            settleError = error;
          }
        }
        if (!deduct) {
          logApiFailure({ context: requestContext, stage: "generic_settlement", error: settleError, statusCode: 500, sid, generationId });
          const settledState = await convex.query(api.verseImages.getSettlementState, { generationId, sid, serverSecret }).catch(() => null);
          if (settledState === "charged") {
            logSettlementEvent({ context: requestContext, outcome: "confirmed", sid, generationId, details: { actualCredits: chargedCredits, usedActual, recovered: true } });
          } else {
            // Unknown or not charged: keep the image and its hold. The stale sweep releases the hold if the
            // debit never lands; a later landing charges while the picture still exists.
            settlementPending = true;
            logSettlementEvent({ context: requestContext, outcome: "pending", sid, generationId, details: { actualCredits: chargedCredits, settledState } });
          }
        }
        if (deduct && !deduct.success) {
          logSettlementEvent({ context: requestContext, outcome: "deduct_failed", sid, generationId, details: { actualCredits: chargedCredits } });
          return fail(402, "Insufficient credits", "Insufficient credits", { discardImage: true });
        }
        if (deduct && "newBalance" in deduct) updatedCredits = deduct.newBalance;
        if (deduct) logSettlementEvent({ context: requestContext, outcome: "confirmed", sid, generationId, details: { actualCredits: chargedCredits, usedActual } });
      }
      void convex.mutation(api.modelStats.recordGeneration, { modelId, durationMs, serverSecret }).catch(() => {});
      // 15. The cost event, with the outbox when persistence is slow or down.
      const billing = { usedFallbackEstimate: !usedActual, actualCreditsCost: chargedCredits, actualCostUsd: chargedCostUsd, durationMs };
      const costEvent = {
        sid, requestId, generationId, modelId, verseId: unit.id, translationId: input.translationId, styleProfileId: style.id, reference: input.reference,
        aspectRatio: input.aspectRatio, resolution: input.resolution, ...billing, estimatedCreditsCost, estimatedCostUsd, reservationCreditsCost, reservationCostUsd,
        providerRoute: usedRoute,
        ...(openRouterUsageUsd !== null ? { openRouterUsageUsd } : {}),
      };
      try {
        await withTimeout(convex.action(api.costs.recordImageCostEvent, { ...costEvent, serverSecret }), COST_EVENT_PERSIST_TIMEOUT_MS, "Cost event persistence timeout");
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        logSettlementEvent({ context: requestContext, outcome: "outbox_enqueued", sid, generationId, details: { reason } });
        await convex.action(api.costs.enqueueImageCostEventOutbox, { ...costEvent, enqueueReason: reason, serverSecret }).catch((enqueueError) => {
          logApiFailure({ context: requestContext, stage: "cost_event_outbox_enqueue", error: enqueueError, statusCode: 500, sid, generationId });
        });
      }
      await update("succeeded", { providerRequestId, ...billing }).catch(() => {});
      logInfo("generic.generated", { requestId, generationId, sid: redactSid(sid), workId, momentId, styleId: style.id, references: sentReferences.length, promptChars: prompt.length, credits: chargedCredits, durationMs, providerRoute: usedRoute });
      return respond(200, {
        requestId, engine: "generic", imageUrl, ...(savedImageId ? { savedImageId } : {}), model: modelId, provider: getProviderName(modelId), providerRequestId, generationId,
        prompt, promptVersion: LEAN_PROMPT_VERSION, reference: context.moment.reference, translationId: sourceTranslationId, requestTranslationId: input.translationId, verseText: context.moment.text,
        generationNumber: input.generationNumber ?? undefined, style: style.id, creditsCost: chargedCredits, costUsd: chargedCostUsd,
        estimatedCreditsCost, estimatedCostUsd, maximumCreditsCost: maximumCredits, ...(quoteId ? { quoteId } : {}), billingPolicyVersion: BILLING_POLICY_VERSION,
        openRouterUsageUsd, usedActualCost: usedActual, usedFallbackEstimate: !usedActual, ...(chargeCapped && { chargeCapped }), durationMs, aspectRatio: input.aspectRatio, resolution: input.resolution,
        billingVersion: model.billing?.version, catalogEstimatedProviderUsd: quote.providerUsd, provenance,
        ...(updatedCredits !== undefined && { credits: updatedCredits }),
        ...(settlementPending && { billingPending: true }),
      });
      } catch (error) {
        // Anything unexpected: never leave a request in `generating` with a hold behind it.
        logApiFailure({ context: requestContext, stage: "generic_unexpected", error, statusCode: 500, sid, generationId });
        if (generationId) {
          const message = error instanceof Error ? error.message : "Failed to generate image";
          const marked = await markFailed(message);
          // A confirmed mark releases the hold; an existing picture stays and survives as the replay result.
          if (marked?.success) await release("generic_release_after_unexpected_error");
          return respond(500, { error: "Failed to generate image", requestId: input.requestId });
        }
        return decline(503, "Preparing scene", "The scene could not be assembled.", true);
      }
    },
  };
}
