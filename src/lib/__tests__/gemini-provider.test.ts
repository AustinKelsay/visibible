import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildGeminiImageRequest, DEFAULT_GEMINI_CHAT_MODEL, DIRECT_GEMINI_CHAT_MODELS, directGeminiChatPricing,
  directGeminiImageModels, getDirectGeminiApiKey, getGeminiImageApiKey, getGeminiMonthlyBudgetUsd,
  parseGeminiImageResponse, resolveDirectGeminiChatModel, supportsDirectGeminiImageModel,
} from "@/lib/gemini-provider";
import { DEFAULT_IMAGE_MODEL } from "@/lib/image-models";

describe("direct Google Gemini provider helpers", () => {
  it("yields to OpenRouter when OPENROUTER_API_KEY is configured, otherwise reads env or key file", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "gemini-key-test-"));
    const keyFile = path.join(dir, "key");
    writeFileSync(keyFile, "  test-ultra-key \n", "utf8");
    try {
      expect(getDirectGeminiApiKey({ OPENROUTER_API_KEY: "or-key", GEMINI_API_KEY: "g-key" })).toBeNull();
      expect(getDirectGeminiApiKey({ GEMINI_API_KEY: "g-key" })).toBe("g-key");
      expect(getDirectGeminiApiKey({ GEMINI_API_KEY_FILE: keyFile })).toBe("test-ultra-key");
      expect(getDirectGeminiApiKey({ GEMINI_API_KEY_FILE: path.join(dir, "missing") })).toBeNull();

      // Image routing key stays available alongside OpenRouter for Gemini-first -> OpenRouter fallback.
      expect(getGeminiImageApiKey({ OPENROUTER_API_KEY: "or-key", GEMINI_API_KEY: "g-key" })).toBe("g-key");
      expect(getGeminiImageApiKey({ OPENROUTER_API_KEY: "or-key", GEMINI_API_KEY_FILE: keyFile })).toBe("test-ultra-key");
      expect(getGeminiImageApiKey({ OPENROUTER_API_KEY: "or-key" })).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("parses monthly Gemini image budget and checks supported image models", () => {
    expect(getGeminiMonthlyBudgetUsd({})).toBeNull();
    expect(getGeminiMonthlyBudgetUsd({ GEMINI_MONTHLY_BUDGET_USD: "" })).toBeNull();
    expect(getGeminiMonthlyBudgetUsd({ GEMINI_MONTHLY_BUDGET_USD: "0" })).toBeNull();
    expect(getGeminiMonthlyBudgetUsd({ GEMINI_MONTHLY_BUDGET_USD: "-10" })).toBeNull();
    expect(getGeminiMonthlyBudgetUsd({ GEMINI_MONTHLY_BUDGET_USD: "abc" })).toBeNull();
    expect(getGeminiMonthlyBudgetUsd({ GEMINI_MONTHLY_BUDGET_USD: "90" })).toBe(90);
    expect(getGeminiMonthlyBudgetUsd({ GEMINI_MONTHLY_BUDGET_USD: " 36.5 " })).toBe(36.5);

    expect(supportsDirectGeminiImageModel(DEFAULT_IMAGE_MODEL)).toBe(true);
    expect(supportsDirectGeminiImageModel("openai/gpt-image-1")).toBe(false);
  });

  it("exposes Nano Banana 2.1 with Google pricing and valid credit quotes", () => {
    const models = directGeminiImageModels();
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      id: DEFAULT_IMAGE_MODEL,
      provider: "Google",
      availability: "available",
    });
    expect(models[0].creditsCost).toBeGreaterThan(0);
    expect(models[0].reservationCreditsCost).toBeGreaterThan(models[0].creditsCost!);
  });

  it("builds native Gemini generateContent payloads and parses image + usage metadata", () => {
    const req = buildGeminiImageRequest({
      modelId: DEFAULT_IMAGE_MODEL,
      prompt: "Paint light breaking over dark waters.",
      references: [{ bytes: Uint8Array.from([1, 2, 3]) }],
      aspectRatio: "16:9",
      resolution: "1K",
    });
    expect(req.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-2.1:generateContent");
    expect(req.body.contents[0].parts).toHaveLength(2);

    const parsed = parseGeminiImageResponse({
      responseId: "resp-123",
      candidates: [{
        content: { parts: [{ inlineData: { mimeType: "image/jpeg", data: Buffer.from("jpeg-bytes").toString("base64") } }] },
      }],
      usageMetadata: {
        promptTokenCount: 1000,
        candidatesTokenCount: 1120,
        candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1120 }],
      },
    }, DEFAULT_IMAGE_MODEL);

    expect("noImage" in parsed).toBe(false);
    if (!("noImage" in parsed)) {
      expect(parsed.imageUrl).toBe(`data:image/jpeg;base64,${Buffer.from("jpeg-bytes").toString("base64")}`);
      expect(parsed.providerRequestId).toBe("resp-123");
      expect(parsed.usageUsd).toBeCloseTo(1000 * 1.5e-6 + 1120 * 30e-6, 9);
    }
  });

  it("maps default OpenRouter chat models to Gemini 2.5 Flash and prices every curated Gemini chat model", () => {
    expect(resolveDirectGeminiChatModel(undefined).id).toBe(DEFAULT_GEMINI_CHAT_MODEL);
    expect(resolveDirectGeminiChatModel("openai/gpt-6-luna").id).toBe(DEFAULT_GEMINI_CHAT_MODEL);
    expect(resolveDirectGeminiChatModel("google/gemini-2.5-pro").id).toBe("google/gemini-2.5-pro");
    for (const model of DIRECT_GEMINI_CHAT_MODELS) {
      const pricing = directGeminiChatPricing(model.id);
      expect(pricing).not.toBeNull();
      expect(Number(pricing!.prompt)).toBeGreaterThan(0);
      expect(Number(pricing!.completion)).toBeGreaterThan(0);
    }
  });
});
