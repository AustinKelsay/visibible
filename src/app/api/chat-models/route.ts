import { NextResponse } from "next/server";
import { checkIpRateLimit, rateLimitedResponse } from "@/lib/route-rate-limit";
import { DEFAULT_CHAT_MODEL, EMERGENCY_CHAT_MODEL_PRICING, fetchChatModels } from "@/lib/chat-models";
import { DIRECT_GEMINI_CHAT_MODELS, getDirectGeminiApiKey } from "@/lib/gemini-provider";

export async function GET(request: Request) {
  const limit = await checkIpRateLimit(request, "chat-models");
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfter);
  const openRouterApiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!openRouterApiKey) {
    if (getDirectGeminiApiKey()) {
      return NextResponse.json({ models: DIRECT_GEMINI_CHAT_MODELS }, { headers: { "Cache-Control": "private, no-store" } });
    }
    return NextResponse.json({
      models: [
        {
          id: DEFAULT_CHAT_MODEL, name: "GPT-6 Luna (Default)", provider: "Openai", contextLength: 1050000,
          pricing: EMERGENCY_CHAT_MODEL_PRICING[DEFAULT_CHAT_MODEL], isFree: false,
        },
      ],
      error: "OpenRouter API key not configured",
    });
  }
  const result = await fetchChatModels(openRouterApiKey);
  return NextResponse.json({ models: result.models,...(result.error ? { error: result.error } : {}) }, { headers: { "Cache-Control": result.error ? "private, no-store" : "private, max-age=3600" } });
}
