"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { getMessages } from "../actions";
import { readChatStream } from "../lib/read-chat-stream";

type Messages = Awaited<ReturnType<typeof getMessages>>;
type SendMessageInput = { conversationId: string; content: string };

export function useChatStream(onMessagesChange: () => Promise<unknown>) {
  const queryClient = useQueryClient();
  const controllerRef = useRef<AbortController | null>(null);
  const [streamingContent, setStreamingContent] = useState("");
  const [streamingAgentName, setStreamingAgentName] = useState<string | null>(
    null,
  );
  const [streamingTools, setStreamingTools] = useState<string[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [lockedNotice, setLockedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  async function sendMessage({ conversationId, content }: SendMessageInput) {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    const queryKey = ["messages", conversationId];
    const optimisticId = `pending-${crypto.randomUUID()}`;
    let frame: number | null = null;
    let latestText = "";
    const removeOptimisticMessage = () =>
      queryClient.setQueryData<Messages>(queryKey, (current) =>
        current?.filter((message) => message.id !== optimisticId),
      );

    setIsStreaming(true);
    setStreamingContent("");
    setStreamingAgentName(null);
    setStreamingTools([]);
    setLockedNotice(null);
    setError(null);

    try {
      await queryClient.cancelQueries({ queryKey });
      controller.signal.throwIfAborted();
      queryClient.setQueryData<Messages>(queryKey, (current = []) => [
        ...current,
        {
          id: optimisticId,
          conversationId,
          content,
          role: "USER",
          createdAt: new Date(),
          updatedAt: new Date(),
          agentName: null,
          toolsUsed: [],
        },
      ]);
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, content }),
        signal: controller.signal,
      });
      if (!response.ok)
        throw new Error("Could not send your message. Please try again.");
      const wasLocked =
        response.headers.get("X-Conversation-Locked") === "true";
      if (wasLocked) removeOptimisticMessage();

      // Consume immediately; historical data refresh must never block the stream.
      const fullText = await readChatStream(response, {
        onAgent: setStreamingAgentName,
        onTool: (name) =>
          setStreamingTools((current) =>
            current.includes(name) ? current : [...current, name],
          ),
        onText: (text) => {
          latestText = text;
          if (frame === null)
            frame = requestAnimationFrame(() => {
              frame = null;
              setStreamingContent(latestText);
            });
        },
      });
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      controller.signal.throwIfAborted();
      setStreamingContent(fullText);
      if (wasLocked) setLockedNotice(fullText);
      // Keep the final text visible until persisted messages have been fetched.
      await onMessagesChange();
      controller.signal.throwIfAborted();
      setStreamingContent("");
      setStreamingAgentName(null);
      setStreamingTools([]);
      void queryClient.invalidateQueries({
        queryKey: ["open-ticket", conversationId],
      });
    } catch {
      removeOptimisticMessage();
      if (!controller.signal.aborted) {
        setError(
          "The reply was interrupted or could not be sent. Check the conversation before sending again.",
        );
        void queryClient.invalidateQueries({ queryKey });
      }
    } finally {
      if (frame !== null) cancelAnimationFrame(frame);
      controllerRef.current = null;
      if (!controller.signal.aborted) setIsStreaming(false);
      else void queryClient.invalidateQueries({ queryKey });
    }
  }

  return {
    sendMessage,
    isStreaming,
    streamingContent,
    streamingAgentName,
    streamingTools,
    lockedNotice,
    error,
  };
}
