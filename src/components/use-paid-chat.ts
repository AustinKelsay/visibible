"use client";
import { localAskEnabled } from "@/lib/local-ask";
import type { ChatRequest, Conversation } from "./chat-stream";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/context/session-context";
import { parseQuote, parseStaleQuote, sameQuoteNumbers, type DisplayQuote } from "@/lib/quote-display";
import { parseFreeAnswerStanding, type FreeAnswerStanding } from "@/lib/free-answer-display";

/** What the chat route attaches to an answer; Ask shows the notices for an answer cut short or earlier turns left out. */
export interface MessageMetadata {
  model?: string; promptTokens?: number; completionTokens?: number; totalTokens?: number; finishReason?: string;
  incomplete?: boolean;
  /** Older turns left out because the conversation outgrew the history budget. */
  earlierMessagesOmitted?: number; stored?: boolean; storedAt?: number; latencyMs?: number;
}

export interface ChatMessage {
  id: string; role: "user" | "assistant" | "system"; parts: Array<{ type: string; text?: string }>; metadata?: MessageMetadata;
}

export interface ChatPassage { book: string; chapter: number; verseRange: string; }

/** The fresh quote in a "quote stale" answer, which the chat transport surfaces as an error holding the response text. */
function staleQuoteOf(error: Error | undefined): DisplayQuote | null {
  if (!error) return null;
  try {
    return parseStaleQuote(409, JSON.parse(error.message));
  } catch {
    return null;
  }
}

export function chatErrorMessage(error: Error | null | undefined): string {
  if (!error) return "";
  const msg = error.message?.toLowerCase() ?? "";
  if (msg.includes("rate limit") || msg.includes("429") || msg.includes("rate-limited")) {
    return "We're experiencing high demand right now. Please wait a moment and try again.";
  }
  if (msg.includes("no endpoints") || msg.includes("temporarily unavailable") || msg.includes("503")) {
    return "This model is temporarily unavailable. Please try a different model or wait a few minutes.";
  }
  if (msg.includes("retry") || msg.includes("busy") || msg.includes("traffic")) {
    return "The AI service is busy. Please try again in a moment.";
  }
  // A refused request's body is the error's message; show its own words rather than the JSON.
  try {
    const body = JSON.parse(error.message) as { message?: unknown };
    if (typeof body?.message === "string" && body.message) return body.message;
  } catch {
  }
  return error.message || "Something went wrong. Please try again.";
}

// A paid conversation with the chat route (#60): the server's quote for the next message, whether the balance covers it,
// sending with the quote's id, and the "quote stale" answer. A fresh quote at the price just accepted (the old one had only
// expired) is accepted for the guest once; any other price waits for `confirmPrice`. While the guest's next answer is free
// (#493) the quote route says so instead of quoting, and the turn is sent without a quote; free answers are used before
// credits.
export function usePaidChat({ id, model, passage, translation, quoteActive = true }: {
  id: string; model: string; passage: ChatPassage | null; translation: string; quoteActive?: boolean;
}) {
  const { sid, tier, credits, isLoading: sessionLoading } = useSession();
  const local = localAskEnabled();
  const [stream, update] = useState<Conversation>({ messages: [], status: "ready" });
  const [request, setRequest] = useState<ChatRequest & { quote: DisplayQuote | null; resent: boolean; refreshFree: boolean }>();
  const { messages, status, error: chatError } = stream;
  // A stale quote is not a failure to show: the composer asks the guest to confirm the fresh price instead.
  const staleQuote = useMemo(() => staleQuoteOf(chatError), [chatError]);
  const error = staleQuote ? undefined : chatError;
  const isAdmin = tier === "admin";
  // The server's quote for one message with this model about this passage (priced from the context the server will
  // send): the estimate and maximum shown, and the id a send accepts. Read again when the model, passage, translation
  // or balance changes and after each send, since a quote is accepted once.
  const [quoteEpoch, setQuoteEpoch] = useState(0);
  const [quoteState, setQuoteState] = useState<{ key: string; quote: DisplayQuote | null; required?: number; free?: FreeAnswerStanding | null; stored?: string[]; failed?: boolean } | null>(null);
  const quoteKey = JSON.stringify([sid, model, passage, translation, credits, quoteEpoch]);
  const currentQuote = quoteState && quoteState.key === quoteKey ? quoteState : null;
  const quote = staleQuote ?? currentQuote?.quote ?? null;
  const quoteWanted = quoteActive && !local && !isAdmin;
  const hasCurrentQuote = currentQuote !== null;
  useEffect(() => {
    if (!quoteWanted || sessionLoading || hasCurrentQuote) return;
    const controller = new AbortController();
    fetch("/api/chat/quote", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, ...(passage ? { context: passage } : {}), translation }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = response.ok || response.status === 402 ? await response.json() : null;
        if (controller.signal.aborted) return;
        if (!body) {
          setQuoteState({ key: quoteKey, quote: null, failed: true });
          return;
        }
        // A 402 names the maximum this model needs, which the balance does not cover.
        setQuoteState({
          key: quoteKey, quote: response.ok ? parseQuote(body?.quote) : null, free: parseFreeAnswerStanding(body?.free),
          stored: Array.isArray(body?.stored) ? body.stored.filter((item: unknown): item is string => typeof item === "string") : [],
          ...(typeof body?.required === "number" ? { required: body.required } : {}),
        });
      })
      .catch(() => {
        // No price is shown; sending still asks the server, which answers with the quote to accept.
        if (!controller.signal.aborted) setQuoteState({ key: quoteKey, quote: null, failed: true });
      });
    return () => controller.abort();
    // The passage is read through `quoteKey`, so a new object for the same verse asks no new quote.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteWanted, sessionLoading, hasCurrentQuote, model, translation, quoteKey]);
  const free = staleQuote ? null : currentQuote?.free ?? null;
  const standingPending = quoteWanted && !staleQuote && !currentQuote;
  /** Admins bypass and a free answer needs no credits; otherwise the message's maximum must be affordable. */
  const canSend = local || isAdmin || free?.available === true || currentQuote?.failed === true ||
    credits >= (quote?.maximumCredits ?? currentQuote?.required ?? 1);
  // A refused allowance or budget can return at midnight UTC: read the standing again then, a little after, spread
  // over a minute so open tabs do not all ask at once.
  const refusal = free?.available === false ? free.reason : null;
  useEffect(() => {
    if (!refusal) return;
    const now = Date.now();
    const midnight = new Date(now);
    midnight.setUTCHours(24, 0, 0, 0);
    const timer = setTimeout(() => setQuoteEpoch((epoch) => epoch + 1), midnight.getTime() - now + 1000 + Math.random() * 60_000);
    return () => clearTimeout(timer);
  }, [refusal, quoteKey]);
  const requestBody = { ...(passage ? { context: passage } : {}), translation, model };
  const isLoading = status === "streaming" || status === "submitted";
  const storedSuggestions = currentQuote?.stored ?? [];
  // A free answer uses up the standing without changing the balance, and the read after sending can land before the
  // server counts the turn; read it again once a free answer is over.
  const wasLoading = useRef(false);
  useEffect(() => {
    if (wasLoading.current && !isLoading && request?.refreshFree) setQuoteEpoch((epoch) => epoch + 1);
    wasLoading.current = isLoading;
  }, [isLoading, request]);
  // Keep the accepted price and retry policy on the turn they belong to.
  // The SDK regenerates the last question on a price retry, without appending it again.
  const submit = (text?: string, renewed?: DisplayQuote) => {
    const accepted = renewed ?? quote;
    const fresh = renewed ? request?.body.fresh === true : text === undefined;
    const refreshFree = renewed ? !!request?.refreshFree : free?.available === true || currentQuote?.failed === true;
    const body = { ...requestBody, ...(accepted && { quoteId: accepted.quoteId }), ...(fresh && { fresh: true }) };
    update({ messages, status: "submitted" });
    setRequest({ text, body, quote: accepted, resent: !!renewed, refreshFree });
    setQuoteEpoch(epoch => epoch + 1);
  };
  const resendsItself = !request?.resent && sameQuoteNumbers(staleQuote, request?.quote);
  const priceToConfirm = staleQuote && !isLoading && !resendsItself
    ? (request?.quote ? "The price changed." : "Please confirm the price.")
    : null;
  const confirmPrice = () => staleQuote && submit(undefined, staleQuote);
  useEffect(() => {
    if (resendsItself) confirmPrice();
    // Only a new stale answer starts a resend.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleQuote]);
  return {
    messages, stream: request && { id, local, request, update }, status, isLoading, error,
    isAdmin, local, tier, credits, quote,
    free, standingPending, storedSuggestions, askFresh: () => submit(), staleQuote,
    priceToConfirm, canSend, send: (text: string) => submit(text), confirmPrice,
  };
}
