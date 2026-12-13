import { readFileSync } from "node:fs";
import type { ChatModel } from "./chat-models";
import { catalogImageQuote, imageCapabilities, normalizeImageBilling } from "./image-catalog";
import { geminiGenerateUrl, geminiModelId } from "./image-evals/adapters";
import { geminiUsageUsd, googleImagePricing } from "./image-evals/suite-run";
import {
  DEFAULT_ETA_SECONDS, DEFAULT_IMAGE_MODEL, DEFAULT_RESOLUTION, IMAGE_RESERVATION_HEADROOM_MULTIPLIER,
  imageModelDisplayName, supportsResolution, type ImageAspectRatio, type ImageModel, type ImageResolution,
} from "./image-models";

export const GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/";
export const DEFAULT_GEMINI_CHAT_MODEL = "google/gemini-2.5-flash";

/** Curated Gemini chat models exposed when running directly against the Google Gemini Developer API. */
export const DIRECT_GEMINI_CHAT_MODELS: readonly ChatModel[] = [
  { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash", provider: "Google", contextLength: 1_048_576, pricing: { prompt: "0.0000003", completion: "0.0000025" }, isFree: false },
  { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", provider: "Google", contextLength: 1_048_576, pricing: { prompt: "0.00000125", completion: "0.00001" }, isFree: false },
  { id: "google/gemini-3-flash-preview", name: "Gemini 3 Flash Preview", provider: "Google", contextLength: 1_048_576, pricing: { prompt: "0.0000005", completion: "0.000003" }, isFree: false },
  { id: "google/gemini-3.1-pro-preview", name: "Gemini 3.1 Pro Preview", provider: "Google", contextLength: 1_048_576, pricing: { prompt: "0.000002", completion: "0.000012" }, isFree: false },
  { id: "google/gemini-3.5-flash", name: "Gemini 3.5 Flash", provider: "Google", contextLength: 1_048_576, pricing: { prompt: "0.0000005", completion: "0.000003" }, isFree: false },
  { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", provider: "Google", contextLength: 1_048_576, pricing: { prompt: "0.0000005", completion: "0.000003" }, isFree: false },
];

function readGeminiApiKey(env: Record<string, string | undefined>): string | null {
  const direct = env.GEMINI_API_KEY?.trim();
  if (direct) return direct;
  const keyFile = env.GEMINI_API_KEY_FILE?.trim();
  if (!keyFile) return null;
  try {
    const value = readFileSync(keyFile, "utf8").trim();
    return value || null;
  } catch {
    return null;
  }
}

/**
 * Returns a direct Google Gemini API key only when OpenRouter is not configured (used by chat routes).
 * Supports either `GEMINI_API_KEY` or `GEMINI_API_KEY_FILE` (for keeping the Ultra key outside `.env.local`).
 */
export function getDirectGeminiApiKey(env: Record<string, string | undefined> = process.env): string | null {
  if (env.OPENROUTER_API_KEY?.trim()) return null;
  return readGeminiApiKey(env);
}

/**
 * Returns a direct Google Gemini API key for image routing, even when OpenRouter is also configured
 * (so images can prefer Gemini up to a monthly budget and fall back to OpenRouter).
 */
export function getGeminiImageApiKey(env: Record<string, string | undefined> = process.env): string | null {
  return readGeminiApiKey(env);
}

/** Monthly USD cap for direct Google Gemini image generation when OpenRouter fallback is available. */
export function getGeminiMonthlyBudgetUsd(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.GEMINI_MONTHLY_BUDGET_USD?.trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function supportsDirectGeminiImageModel(modelId: string): boolean {
  return Boolean(googleImagePricing(modelId));
}

export function resolveDirectGeminiChatModel(requestedModel?: string | null): ChatModel {
  const normalized = requestedModel?.trim().toLowerCase();
  const matched = normalized
    ? DIRECT_GEMINI_CHAT_MODELS.find((model) => model.id.toLowerCase() === normalized)
    : undefined;
  return matched ?? DIRECT_GEMINI_CHAT_MODELS[0];
}

export function directGeminiChatPricing(modelId: string): { prompt: string; completion: string; contextLength: number } | null {
  const model = DIRECT_GEMINI_CHAT_MODELS.find((m) => m.id.toLowerCase() === modelId.toLowerCase());
  if (!model?.pricing?.prompt || !model.pricing.completion) return null;
  return {
    prompt: model.pricing.prompt,
    completion: model.pricing.completion,
    contextLength: model.contextLength,
  };
}

export function directGeminiImageModels(): ImageModel[] {
  const modelId = DEFAULT_IMAGE_MODEL;
  const pricing = googleImagePricing(modelId);
  const capabilities = imageCapabilities(modelId);
  if (!pricing || !capabilities || pricing.imageOutput === null) return [];
  const billing = normalizeImageBilling(modelId, {
    prompt: String(pricing.prompt),
    completion: String(pricing.completion),
    image_output: String(pricing.imageOutput),
  }, Date.now());
  if (!billing) return [];
  const quote = catalogImageQuote(modelId, billing, DEFAULT_RESOLUTION);
  const creditsCost = quote?.credits ?? null;
  return [{
    id: modelId,
    name: imageModelDisplayName(modelId),
    provider: "Google",
    billing,
    capabilities,
    availability: "available",
    pricing: { imageOutput: String(pricing.imageOutput) },
    creditsCost,
    reservationCreditsCost: creditsCost !== null ? creditsCost * IMAGE_RESERVATION_HEADROOM_MULTIPLIER : null,
    etaSeconds: DEFAULT_ETA_SECONDS,
  }];
}

export function buildGeminiImageRequest(input: {
  modelId: string; prompt: string; references: ReadonlyArray<{ bytes: Uint8Array }>;
  aspectRatio: ImageAspectRatio; resolution: ImageResolution;
}) {
  const parts: Array<Record<string, unknown>> = [{ text: input.prompt }];
  for (const ref of input.references) {
    parts.push({ inlineData: { mimeType: "image/jpeg", data: Buffer.from(ref.bytes).toString("base64") } });
  }
  return {
    url: geminiGenerateUrl(input.modelId),
    body: {
      contents: [{ role: "user", parts }],
      generationConfig: {
        responseModalities: ["IMAGE", "TEXT"],
        imageConfig: {
          aspectRatio: input.aspectRatio,
          ...(supportsResolution(input.modelId) ? { imageSize: input.resolution } : {}),
        },
      },
    },
  };
}

export function parseGeminiImageResponse(
  payload: Record<string, unknown>,
  modelId: string,
): { imageUrl: string; providerRequestId: string | undefined; usageUsd: number | null } | { noImage: string } {
  const candidates = Array.isArray(payload.candidates)
    ? payload.candidates as Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; inlineData?: { mimeType?: string; data?: string } }> } }>
    : [];
  const parts = candidates.flatMap((c) => c.content?.parts ?? []);
  const imagePart = parts.find((p) => p?.inlineData?.data);
  if (!imagePart?.inlineData?.data) {
    const text = parts.map((p) => p.text?.trim()).filter(Boolean).join(" ").trim();
    const finish = candidates.map((c) => c.finishReason).filter(Boolean).join(", ");
    return { noImage: text || (finish ? `Model returned no image (${finish}).` : "Model returned no image output.") };
  }
  const mimeType = typeof imagePart.inlineData.mimeType === "string" ? imagePart.inlineData.mimeType : "image/jpeg";
  const pricing = googleImagePricing(modelId);
  const usageUsd = pricing ? geminiUsageUsd(payload, pricing) : null;
  return {
    imageUrl: `data:${mimeType};base64,${imagePart.inlineData.data}`,
    providerRequestId: typeof payload.responseId === "string" ? payload.responseId : undefined,
    usageUsd,
  };
}

export { geminiModelId };
