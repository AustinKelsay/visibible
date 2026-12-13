"use client";
import { useEffect, useRef, useState } from "react";
import { CSRF_HEADER_NAME, readCsrfToken } from "./csrf-constants";
import { VIDEO_DURATIONS, VIDEO_RESOLUTIONS, type VideoConfiguration, type VideoGenerationRequest, type VideoJobResponse } from "./video-generation";

type VideoInput = Omit< VideoGenerationRequest, "requestId" | "reference" | "translation" >;

/** Only an unacknowledged request ID is local. */
export function useVideoGenerations({ sid, verseId, reference, translation }: { sid: string | null; verseId: string; reference: string; translation: string; }) {
  const storageKey = `visibible:video-intent:v2:${sid}:${verseId}`;
  const [config, setConfig] = useState<VideoConfiguration | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The menu mounts on interaction, keyed to this guest and passage.
  const [request, setRequest] = useState<VideoGenerationRequest | null>(() => {
    try {
      const saved: VideoGenerationRequest | null = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (saved && typeof saved.requestId === "string" && typeof saved.imageId === "string" &&
          saved.reference === reference && typeof saved.translation === "string" &&
          VIDEO_DURATIONS.includes(saved.duration) && VIDEO_RESOLUTIONS.includes(saved.resolution) &&
          Number.isFinite(saved.maxCredits)) return saved;
    } catch {
      // Storage may be unavailable. Keep retries in memory.
    }
    return null;
  });
  const [accepted, setAccepted] = useState<VideoJobResponse | null>(null);
  const inFlight = useRef(false);
  const requestRef = useRef(request);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Video pricing timed out. Please reload pricing.")), 20_000);
    fetch("/api/generate-video", { cache: "no-store", signal: controller.signal }).then(async (response) => {
        const data: VideoConfiguration = await response.json();
        if (!response.ok)
          throw new Error(data.error || "Video pricing is temporarily unavailable.");
        if (!Array.isArray(data.quotes))
          throw new Error("Video pricing is temporarily unavailable.");
        if (active) {
          setConfig(data);
          setConfigError(null);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setConfig(null);
          setConfigError(cause instanceof Error && !(cause instanceof TypeError || cause instanceof SyntaxError)
            ? cause.message : "Video pricing is unavailable right now.");
        }
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [revision]);
  function persist(value: VideoGenerationRequest | null) {
    requestRef.current = value;
    setRequest(value);
    try {
      if (value) localStorage.setItem(storageKey, JSON.stringify(value));
      else localStorage.removeItem(storageKey);
    } catch {
      // The in-memory request still has the original ID.
    }
  }
  const submit = async (intent: VideoGenerationRequest) => {
    if (inFlight.current || !sid) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    persist(intent);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Connection timed out. Check your previous request below.")), 60_000);
    try {
      const response = await fetch("/api/generate-video", {
        method: "POST",
        headers: { "Content-Type": "application/json", [CSRF_HEADER_NAME]: decodeURIComponent(readCsrfToken() ?? "") },
        body: JSON.stringify(intent), signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // A definite rejection cannot have created a new job. Unknown failures retain the ID,
        // and so does "generation disabled": an earlier attempt may still have created a job.
        if (
          [400, 401, 402, 403, 409, 413, 422, 429].includes(response.status) && data.code !== "generation_disabled"
        )
          persist(null);
        // 409 (changed price) and "generation disabled" both mean the loaded configuration is stale.
        if (response.status === 409 || data.code === "generation_disabled")
          setRevision((value) => value + 1);
        throw new Error(data.error || "Video could not be started.");
      }
      if (typeof data.id !== "string" || typeof data.status !== "string") {
        throw new Error("The service did not confirm your request. Check it again safely below.");
      }
      setAccepted(data);
      persist(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Connection interrupted. Check your request again.");
    } finally {
      clearTimeout(timer);
      inFlight.current = false;
      setSubmitting(false);
    }
  };
  const generate = (input: VideoInput) =>
    submit(requestRef.current ?? {...input, reference, translation, requestId: crypto.randomUUID() });
  const retrySubmission = () => requestRef.current ? submit(requestRef.current) : Promise.resolve();
  const refreshConfiguration = () => setRevision((value) => value + 1);
  return { config, configError, ready: !!sid, submitting, error, request, accepted, generate, retrySubmission, refreshConfiguration };
}
