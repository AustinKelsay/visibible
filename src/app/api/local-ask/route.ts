import { localAskEnabled } from "@/lib/local-ask";
import { createOpenAI } from "@ai-sdk/openai";
import { streamText } from "ai";
import { boundHistory, buildSystemPrompt, chatRequestSchema, resolveTranslation } from "@/lib/chat-request";
import { readChapter } from "@/lib/scripture";
import { DEFAULT_MAX_BODY_SIZE, PayloadTooLargeError, readJsonBodyWithLimit } from "@/lib/request-body";

export async function POST(request: Request) {
  if (!localAskEnabled()) return new Response(null, { status: 404 });
  const host = request.headers.get("host");
  if (!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || request.headers.get("origin") !== "http://" + host) {
    return new Response(null, { status: 403 });
  }
  let body;
  try {
    body = await readJsonBodyWithLimit(request, DEFAULT_MAX_BODY_SIZE);
  } catch (error) {
    return new Response(null, { status: error instanceof PayloadTooLargeError ? 413 : 400 });
  }
  const input = chatRequestSchema.safeParse(body);
  if (!input.success || !input.data.context) return new Response(null, { status: 400 });
  const { context, messages } = input.data;
  const translation = resolveTranslation(input.data.translation, request.headers.get("cookie"));
  if (!translation) return new Response(null, { status: 400 });
  const prompt = await buildSystemPrompt(context, translation, readChapter);
  if (!prompt.ok) return Response.json(prompt, { status: prompt.status });
  if (prompt.scripture !== "included") return new Response("Chapter unavailable", { status: 503 });
  const history = boundHistory(messages, prompt);
  if (!history.ok) return Response.json(history, { status: history.status });
  const ollama = createOpenAI({ baseURL: "http://127.0.0.1:11434/v1", apiKey: "ollama" });
  return streamText({
    model: ollama.chat("gemma3:4b"), system: prompt.systemPrompt, messages: history.messages,
    maxOutputTokens: history.maxOutputTokens, abortSignal: request.signal, maxRetries: 0,
  }).toUIMessageStreamResponse({ onError: () => "Start Ollama with gemma3:4b to ask questions locally." });
}
