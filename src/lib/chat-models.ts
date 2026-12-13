import { DEFAULT_CHAT_MODEL } from "./model-settings";
export { DEFAULT_CHAT_MODEL } from "./model-settings";
import { quoteTokenUsage } from "./token-pricing";

export interface ChatModel {
  id: string; name: string; provider: string; contextLength: number; pricing?: { prompt?: string; completion?: string; };
  isFree: boolean;
}

export const CREDIT_USD = 0.01; // 1 credit = $0.01
export const DEFAULT_ESTIMATED_TOKENS = 2000; // Conservative estimate for chat (1000 prompt + 1000 completion)
export const MIN_CHAT_CREDITS = 1; // Minimum credits to charge per chat
const MODEL_CACHE_MAX_STALE_MS = 6 * 60 * 60 * 1000; // 6 hours

/** Determine if a model is free based on: 1. */
export function isModelFree(model: { id: string; pricing?: { prompt?: string; completion?: string }; }): boolean {
  if (model.id.endsWith(":free")) return true;
  // Check if both prices are "0" (string zero from OpenRouter)
  const promptPrice = model.pricing?.prompt;
  const completionPrice = model.pricing?.completion;
  if (promptPrice && completionPrice) return promptPrice === "0" && completionPrice === "0";
  return false;
}

const PREVIOUS_DEFAULT_CHAT_MODEL = "mistralai/mistral-small-2603";

// Curated value picks for the selector: strong enough for everyday chat,
// broadly useful, and relatively cost-efficient in the live OpenRouter catalog.
export const SUGGESTED_CHAT_MODEL_IDS = [
  "openai/gpt-6-luna", "mistralai/mistral-small-2603", "openai/gpt-oss-120b", "openai/gpt-5.4-mini", "anthropic/claude-haiku-4.5",
  "deepseek/deepseek-v3.2", "qwen/qwen3.5-plus-02-15", "google/gemini-2.5-flash",
] as const;

// The reasoning effort the chat sends for a model, where it must be set: several current models reason by default, which on 17
// November 2026 multiplied their answers' cost and time (#493).
const CHAT_MODEL_REASONING_EFFORT: Record<string, string> = {
  // It reasons by default; the gate measured it with reasoning off (0 reasoning tokens in 99 answers).
  "openai/gpt-6-luna": "none",
};

export function chatModelReasoningEffort(modelId: string): string | undefined { return CHAT_MODEL_REASONING_EFFORT[modelId]; }
type ChatModelPricing = { prompt: string; completion: string; };

// Conservative prices used only when the OpenRouter catalog is unavailable (GPT-6 Luna lists at $0.10 / $0.50 per
// million, Mistral Small 4 at $0.15 / $0.60).
// The previous default stays priced so guests who saved it keep working during an outage.
const CONSERVATIVE_PRICING: ChatModelPricing = { prompt: "0.0000025", completion: "0.00001" };
export const EMERGENCY_CHAT_MODEL_PRICING: Record<string, ChatModelPricing> = {
  [DEFAULT_CHAT_MODEL]: CONSERVATIVE_PRICING, [PREVIOUS_DEFAULT_CHAT_MODEL]: CONSERVATIVE_PRICING,
};

interface OpenRouterModel {
  id: string; name: string; context_length?: number;
  architecture?: { input_modalities?: string[]; output_modalities?: string[]; };
  pricing?: { prompt?: string; completion?: string; };
}

export interface ChatModelsResult { models: ChatModel[]; error?: string; }
let lastKnownGoodChatModels: ChatModel[] | null = null;
let lastKnownGoodChatModelsAt = 0;

function cloneChatModels(models: ChatModel[]): ChatModel[] {
  return models.map((model) => ({
    ...model,
    pricing: model.pricing ? { prompt: model.pricing.prompt, completion: model.pricing.completion } : undefined,
  }));
}

function getDefaultChatModels(): ChatModel[] {
  const fallbackPricing = EMERGENCY_CHAT_MODEL_PRICING[DEFAULT_CHAT_MODEL];
  return [
    {
      id: DEFAULT_CHAT_MODEL, name: "GPT-6 Luna (Default)", provider: "Openai", contextLength: 1050000, pricing: fallbackPricing,
      isFree: false,
    },
  ];
}

function applyEmergencyPricing(models: ChatModel[]): ChatModel[] {
  return models.map((model) => {
    const emergencyPricing = EMERGENCY_CHAT_MODEL_PRICING[model.id];
    if (!emergencyPricing) return model;
    return {
      ...model,
      pricing: {
        prompt: model.pricing?.prompt ?? emergencyPricing.prompt,
        completion: model.pricing?.completion ?? emergencyPricing.completion,
      },
    };
  });
}

function getStaleCachedModels(nowMs = Date.now()): ChatModel[] | null {
  if (!lastKnownGoodChatModels) return null;
  const ageMs = nowMs - lastKnownGoodChatModelsAt;
  if (ageMs > MODEL_CACHE_MAX_STALE_MS) return null;
  return cloneChatModels(lastKnownGoodChatModels);
}

export async function fetchChatModels(openRouterApiKey: string): Promise<ChatModelsResult> {
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models", {
      headers: {
        Authorization: `Bearer ${openRouterApiKey}`,
        "HTTP-Referer": process.env.OPENROUTER_REFERRER || process.env.NEXT_PUBLIC_APP_URL || "https://visibible.com",
        "X-Title": process.env.OPENROUTER_TITLE || "visibible",
      },
      next: { revalidate: 3600 },
    });
    if (!response.ok) {
      console.error("OpenRouter models API error:", response.status);
      const staleModels = getStaleCachedModels();
      if (staleModels) return { models: staleModels, error: "Using cached chat models after OpenRouter models API failure" };
      return { models: getDefaultChatModels(), error: "Failed to fetch models from OpenRouter" };
    }
    const data = await response.json();
    const chatModels: ChatModel[] = (data.data || []).filter((model: OpenRouterModel) => {
        const inputMods = model.architecture?.input_modalities || [];
        const outputMods = model.architecture?.output_modalities || [];
        // Must support text input and text output (chat models)
        return inputMods.includes("text") && outputMods.includes("text");
      })
      .map((model: OpenRouterModel) => ({
        id: model.id, name: model.name || model.id, provider: getProviderName(model.id),
        contextLength: model.context_length || 4096,
        pricing: { prompt: model.pricing?.prompt, completion: model.pricing?.completion },
        isFree: isModelFree({ id: model.id, pricing: model.pricing }),
      }))
      .sort((a: ChatModel, b: ChatModel) => {
        const providerCompare = a.provider.localeCompare(b.provider);
        if (providerCompare !== 0) return providerCompare;
        return a.name.localeCompare(b.name);
      });
    let normalizedModels = applyEmergencyPricing(chatModels);
    if (!normalizedModels.find((model) => model.id === DEFAULT_CHAT_MODEL)) {
      normalizedModels = [...getDefaultChatModels(), ...normalizedModels];
    }
    lastKnownGoodChatModels = cloneChatModels(normalizedModels);
    lastKnownGoodChatModelsAt = Date.now();
    return { models: normalizedModels };
  } catch (error) {
    console.error("Error fetching chat models:", error);
    const staleModels = getStaleCachedModels();
    if (staleModels) return { models: staleModels, error: "Using cached chat models after OpenRouter models API network error" };
    return { models: getDefaultChatModels(), error: "Network error fetching models" };
  }
}

// Extract provider name from model ID (e.g., "anthropic/claude-3-haiku" -> "Anthropic")
export function getProviderName(modelId: string): string {
  const provider = modelId.split("/")[0];
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

// Format context length for display (e.g., 131072 -> "128K")
export function formatContextLength(length: number): string {
  if (length >= 1000000) return `${Math.round(length / 1000000)}M`;
  if (length >= 1000) return `${Math.round(length / 1000)}K`;
  return String(length);
}

export function getSuggestedChatModels(models: ChatModel[]): ChatModel[] {
  const modelsById = new Map(models.map((model) => [model.id, model]));
  return SUGGESTED_CHAT_MODEL_IDS.map((modelId) => modelsById.get(modelId)).filter((model): model is ChatModel => Boolean(model));
}

// Compute the credit cost for a chat message based on OpenRouter pricing. Uses estimated token count since we don't know
// actual usage until after streaming.
export function computeChatCreditsCost(
  pricing: { prompt?: string; completion?: string } | undefined,
  estimatedTokens: number = DEFAULT_ESTIMATED_TOKENS): number | null {
  if (!Number.isSafeInteger(estimatedTokens) || estimatedTokens < 0) return null;
  const promptTokens = Math.floor(estimatedTokens / 2);
  return quoteTokenUsage(pricing, promptTokens, estimatedTokens - promptTokens)?.credits ?? null;
}

export function computeActualChatCreditsCost(
  pricing: { prompt?: string; completion?: string } | undefined,
  promptTokens: number, completionTokens: number): number | null {
  return quoteTokenUsage(pricing, promptTokens, completionTokens)?.credits ?? null;
}

export async function getChatModelPricing(modelId: string, apiKey: string
): Promise<{ prompt: string; completion: string; contextLength?: number } | null> {
  const result = await fetchChatModels(apiKey);
  const model = result.models.find((m) => m.id === modelId);
  if (!model) {
    const emergencyPricing = EMERGENCY_CHAT_MODEL_PRICING[modelId];
    return emergencyPricing ?? null;
  }
  // Model must have valid pricing
  if (!model.pricing?.prompt || !model.pricing?.completion) {
    const emergencyPricing = EMERGENCY_CHAT_MODEL_PRICING[modelId];
    return emergencyPricing ?? null;
  }
  if (!quoteTokenUsage(model.pricing, 0, 0)) return null;
  return { prompt: model.pricing.prompt, completion: model.pricing.completion, contextLength: model.contextLength };
}
