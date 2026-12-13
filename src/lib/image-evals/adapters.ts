import { supportsResolution } from "../image-models";
import { geminiUsageUsd, type ModelPricing } from "./suite-run";

export interface EvalImageProvider {
  readonly id: string;
  generate(request: { label: string; prompt: string; model: string; aspectRatio: string; resolution: string; /** Reference images attached after the prompt, in order. */ references?: Array<{ bytes: Uint8Array; mimeType: string }> }): Promise<{ bytes: Uint8Array; mimeType: string; costUsd: number | null; elapsedMs: number; providerRequestId?: string | null }>;
}
/** Keep the HTTP status so funding failures never depend on matching provider error text. */
export class EvalProviderError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "EvalProviderError";
  }
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const geminiModelId = (model: string) => model.replace(/^google\//, "");
export const geminiGenerateUrl = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModelId(model))}:generateContent`;

// Evaluations use the direct Gemini Developer API with the supplied project key.
export function createGeminiEvalImageProvider(options: { apiKey: string; pricing?: ModelPricing; fetch?: FetchLike; timeoutMs?: number }): EvalImageProvider {
  const fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
  return {
    id: "gemini-image",
    async generate(request) {
      const started = Date.now();
      const parts: Array<Record<string, unknown>> = [{ text: request.prompt }];
      for (const r of request.references ?? []) {
        parts.push({ inlineData: { mimeType: r.mimeType, data: Buffer.from(r.bytes).toString("base64") } });
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000);
      let response: Response;
      let payload: Record<string, unknown>;
      try {
        response = await fetchImpl(geminiGenerateUrl(request.model), {
          method: "POST",
          headers: { "x-goog-api-key": options.apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              responseModalities: ["IMAGE", "TEXT"],
              imageConfig: { aspectRatio: request.aspectRatio, ...(supportsResolution(request.model) ? { imageSize: request.resolution } : {}) },
            },
          }),
          signal: controller.signal,
        });
        payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) throw new EvalProviderError(response.status, `Gemini ${response.status}: ${JSON.stringify(payload.error ?? payload).slice(0, 300)}`);
      const candidates = Array.isArray(payload.candidates) ? payload.candidates as Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }> : [];
      const imagePart = candidates.flatMap((c) => c.content?.parts ?? []).find((p) => p?.inlineData?.data);
      if (!imagePart?.inlineData?.data) throw new Error("Gemini returned no image");
      const mimeType = typeof imagePart.inlineData.mimeType === "string" ? imagePart.inlineData.mimeType : "image/jpeg";
      const costUsd = options.pricing ? geminiUsageUsd(payload, options.pricing) : null;
      return {
        bytes: Uint8Array.from(Buffer.from(imagePart.inlineData.data, "base64")),
        mimeType, costUsd, elapsedMs: Date.now() - started,
        providerRequestId: typeof payload.responseId === "string" ? payload.responseId : null,
      };
    },
  };
}
