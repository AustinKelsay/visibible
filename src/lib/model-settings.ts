// Reading saved settings needs the models' supported sizes, without pricing or catalog requests.
// Chosen on the 17 November 2026 release gate (llm/releases/2026-11-17-chat-luna), with reasoning off
// (CHAT_MODEL_REASONING_EFFORT).
export const DEFAULT_CHAT_MODEL = "openai/gpt-6-luna";
export const DEFAULT_IMAGE_MODEL = "google/gemini-nano-banana-2.1";

export type ImageResolution = "1K" | "2K" | "4K";
export type ImageAspectRatio = "16:9" | "21:9" | "3:2";
export const IMAGE_CAPABILITY_SOURCE = "https://ai.google.dev/gemini-api/docs/image-generation";
export const IMAGE_PRICING_SOURCE = "https://ai.google.dev/gemini-api/docs/pricing";

// These counts are documented per output image, independent of our three ratios.
// Only these models are offered; others stay hidden until their billing units and request settings are verified.
const OUTPUT_TOKENS: Record<string, Partial<Record<ImageResolution, number>>> = {
  "google/gemini-2.5-flash-image": { "1K": 1290 },
  "google/gemini-3.1-flash-image": { "1K": 1120, "2K": 1680, "4K": 2520 },
  "google/gemini-3.1-flash-image-preview": { "1K": 1120, "2K": 1680, "4K": 2520 },
  "google/gemini-3.1-flash-lite-image": { "1K": 1120 },
  // Measured on 254 calls (9 November 2026); its 2K and 4K counts are not verified, so only 1K is offered.
  "google/gemini-nano-banana-2.1": { "1K": 1120 },
};

export function imageCapabilities(modelId: string) {
  const tokens = OUTPUT_TOKENS[modelId.toLowerCase()];
  return tokens ? {
    resolutions: Object.keys(tokens) as ImageResolution[], aspectRatios: ["16:9", "21:9", "3:2"] as ImageAspectRatio[],
    outputTokens: tokens, source: IMAGE_CAPABILITY_SOURCE, pricingSource: IMAGE_PRICING_SOURCE,
  } : null;
}

export const ASPECT_RATIOS: Record<ImageAspectRatio, { label: string; cssRatio: string }> = {
  "16:9": { label: "Widescreen (16:9)", cssRatio: "16/9" }, "21:9": { label: "Ultra-wide (21:9)", cssRatio: "21/9" },
  "3:2": { label: "Classic (3:2)", cssRatio: "3/2" },
};

export const DEFAULT_ASPECT_RATIO: ImageAspectRatio = "16:9";

export const RESOLUTIONS: Record<ImageResolution, { label: string }> = {
  "1K": { label: "1K Standard" }, "2K": { label: "2K High" }, "4K": { label: "4K Ultra" },
};

export const DEFAULT_RESOLUTION: ImageResolution = "1K";

export function supportsResolution(modelId: string): boolean { return (imageCapabilities(modelId)?.resolutions.length ?? 0) > 1; }

export function normalizeResolutionForModel(modelId: string, resolution: ImageResolution): ImageResolution {
  return supportsResolution(modelId) ? resolution : DEFAULT_RESOLUTION;
}

export function isValidAspectRatio(value: string): value is ImageAspectRatio { return Object.hasOwn(ASPECT_RATIOS, value); }

export function isValidResolution(value: string): value is ImageResolution { return Object.hasOwn(RESOLUTIONS, value); }
