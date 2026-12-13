"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useEffect, useMemo, useRef } from "react";
import type { ChatMessage, MessageMetadata } from "./use-paid-chat";

export type ChatRequest = { text?: string; body: Record<string, unknown> };
export type Conversation = { messages: ChatMessage[]; status: "submitted" | "streaming" | "ready" | "error"; error?: Error; };
/** Keep the SDK's conversation alive after the first send, even with the Ask panel closed. */
export default function ChatStream({ id, local, request, update }: {
  id: string; local: boolean; request: ChatRequest; update: (value: Conversation) => void;
}) {
  const transport = useMemo(() => local ? new DefaultChatTransport<UIMessage<MessageMetadata>>({ api: "/api/local-ask" }) : undefined, [local]);
  const { messages, status, error, sendMessage, regenerate } = useChat<UIMessage<MessageMetadata>>({ id, transport });
  const sent = useRef<ChatRequest | null>(null);
  useEffect(() => {
    if (sent.current !== request) {
      sent.current = request;
      const { text, body } = request;
      if (text === undefined) void regenerate({ body });
      else void sendMessage({ text }, { body });
    } else {
      update({ messages, status, error });
    }
  }, [request, messages, status, error, sendMessage, regenerate, update]);
  return null;
}
