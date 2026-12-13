"use client";
import { useEffect, useRef, useState } from "react";
import { X, Send, Loader2, CheckCircle, ImageIcon } from "lucide-react";
import { useChosenPicture } from "./spread/chosen-picture";
import { LayerPanel, useLayers } from "./spread/layers";
import type { CornerMenuProps } from "./spread/corner-menu";
import { useSession } from "@/context/session-context";
import { trackFeedbackSubmitted } from "@/lib/analytics";

export type PageContext = { book?: string; chapter?: number; verseRange?: string; };

export type ImageContext = {
  imageId?: string; artStyle?: string; model?: string; provider?: string; aspectRatio?: string;
  dimensions?: string; creditsCost?: number; costUsd?: number; durationMs?: number; createdAt?: number;
};

export interface SavedImageSummary {
  id: string; model: string; artStyle?: string; provider?: string; aspectRatio?: string;
  imageWidth?: number; imageHeight?: number; creditsCost?: number; costUsd?: number; durationMs?: number;
  createdAt: number;
}

export function imageContextOf(image: SavedImageSummary | null | undefined): ImageContext | undefined {
  if (!image) return undefined;
  return {
    imageId: image.id, artStyle: image.artStyle, model: image.model, provider: image.provider, aspectRatio: image.aspectRatio,
    dimensions: image.imageWidth && image.imageHeight ? `${image.imageWidth} × ${image.imageHeight}` : undefined,
    creditsCost: image.creditsCost, costUsd: image.costUsd, durationMs: image.durationMs, createdAt: image.createdAt,
  };
}

type FeedbackProps = { context?: PageContext; imageContext?: ImageContext; defaultKind?: "general" | "image"; };

export function Feedback({ context, imageContext, defaultKind = "general" }: FeedbackProps) {
  const { tier, credits } = useSession();
  const [message, setMessage] = useState("");
  // "This picture" reports the saved image on screen; the server resolves its style and source itself.
  const [kind, setKind] = useState<"general" | "image">(defaultKind);
  const canReportImage = Boolean(imageContext?.imageId);
  const effectiveKind = canReportImage ? kind : "general";
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const successTimeoutRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (successTimeoutRef.current !== null) {
        window.clearTimeout(successTimeoutRef.current);
        successTimeoutRef.current = null;
      }
    };
  }, []);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedMessage = message.trim();
    if (trimmedMessage.length === 0 || isSubmitting) return;
    if (trimmedMessage.length > 5000) {
      setError("Feedback must be 5000 characters or fewer.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: effectiveKind, message: trimmedMessage,
          verseContext: context ? { book: context.book, chapter: context.chapter, verseRange: context.verseRange } : undefined,
          imageContext: effectiveKind === "image" ? { imageId: imageContext!.imageId } : imageContext?.imageId ? imageContext : undefined,
        }),
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to submit feedback");
      }
      trackFeedbackSubmitted({
        hasContext: Boolean(context), hasImageContext: Boolean(imageContext?.imageId), kind: effectiveKind,
        ...(effectiveKind === "image" && imageContext?.artStyle ? { artStyle: imageContext.artStyle } : {}),
        tier, hasCredits: credits > 0,
      });
      setMessage("");
      setIsSuccess(true);
      // Reset success state after 3 seconds
      if (successTimeoutRef.current !== null) window.clearTimeout(successTimeoutRef.current);
      successTimeoutRef.current = window.setTimeout(() => {
        setIsSuccess(false);
        successTimeoutRef.current = null;
      }, 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setIsSubmitting(false);
    }
  };
  return (
    <div className="flex flex-col h-full bg-[var(--background)]">
      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="text-center mb-6">
          <h3 className="text-lg font-medium text-[var(--foreground)] mb-2">
            Share Your Thoughts
          </h3>
          <p className="text-sm text-[var(--muted)]">
            We&apos;d love to hear your feedback, suggestions, or report any
            issues.
          </p>
        </div>
        {context?.book && (
          <div className="mb-4 p-3 bg-[var(--surface)] rounded-[var(--radius-md)] text-sm">
            <span className="text-[var(--muted)]">Context: </span>
            <span className="text-[var(--foreground)]">
              {context.book} {context.chapter}
              {context.verseRange && `:${context.verseRange}`}
            </span>
          </div>
        )}
        {canReportImage && (
          <div role="radiogroup" aria-label="What is this feedback about?" className="mb-4 grid grid-cols-2 gap-2">
            {([["general", "General feedback"], ["image", "This picture"]] as const).map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setKind(value)}
                disabled={isSubmitting}
                className={`min-h-[44px] px-3 rounded-[var(--radius-md)] border text-sm transition-colors duration-[var(--motion-fast)] ${
                  kind === value
                    ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-text)]"
                    : "border-[var(--divider)] bg-[var(--surface)] text-[var(--foreground)] hover:border-[var(--accent)]"
                } disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {imageContext?.imageId && (
          <div className="mb-4 p-3 bg-[var(--surface)] rounded-[var(--radius-md)] text-sm flex items-start gap-2">
            <ImageIcon size={16} className="text-[var(--muted)] mt-0.5 shrink-0" />
            <div className="flex flex-col gap-0.5">
              <span className="text-[var(--foreground)]">
                {imageContext.model?.split("/").pop()?.replace(/-image$/i, "") || "Image"}
                {imageContext.artStyle ? ` · ${imageContext.artStyle}` : ""}
              </span>
              {imageContext.dimensions && (
                <span className="text-xs text-[var(--muted)]">
                  {imageContext.dimensions} • {imageContext.aspectRatio || "unknown ratio"}
                </span>
              )}
            </div>
          </div>
        )}
        {isSuccess && (
          <div className="mb-4 p-3 bg-[var(--success)]/10 border border-[var(--success)]/30 rounded-[var(--radius-md)] flex items-center gap-2">
            <CheckCircle size={16} className="text-[var(--success)] shrink-0" />
            <span role="status" className="text-sm text-[var(--foreground)]">
              Thank you! Your feedback has been submitted.
            </span>
          </div>
        )}
        {error && (
          <div className="mb-4 p-3 bg-[var(--error)]/10 border border-[var(--error)]/30 rounded-[var(--radius-md)]">
            <p role="alert" className="text-sm text-[var(--foreground)]">
              {error}
            </p>
          </div>
        )}
      </div>
      <form onSubmit={handleSubmit} className="shrink-0 p-4 border-t border-[var(--divider)]" >
        <div className="flex gap-3">
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} disabled={isSubmitting}
            placeholder={effectiveKind === "image" ? "What is wrong with this picture?" : "Your feedback..."}
            aria-label="Feedback message" data-autofocus rows={3} maxLength={5000}
            className="flex-1 min-h-[88px] px-4 py-3 bg-[var(--surface)] border border-[var(--divider)] rounded-[var(--radius-md)] text-[var(--foreground)] placeholder:text-[var(--muted)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:border-transparent transition-shadow duration-[var(--motion-fast)] resize-none disabled:opacity-50 disabled:cursor-not-allowed"
          />
          <button type="submit" disabled={isSubmitting || !message.trim()}
            className="self-end min-h-[44px] min-w-[44px] px-5 bg-[var(--accent)] text-[var(--accent-text)] rounded-[var(--radius-full)] hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-[var(--motion-fast)] active:scale-[0.98]"
            aria-label="Submit feedback">
            {isSubmitting ? (<Loader2 size={20} strokeWidth={2} className="animate-spin mx-auto" />) : (<Send size={20} strokeWidth={2} className="mx-auto" />)}
          </button>
        </div>
        <p className="mt-2 text-xs text-[var(--muted)]">
          {message.length}/5000 characters
        </p>
      </form>
    </div>);
}

const FEEDBACK_PANEL =
  "fixed inset-x-0 bottom-0 z-40 flex max-h-[85svh] flex-col overflow-hidden rounded-t-2xl border border-ink/10 bg-reader-sheet shadow-2xl outline-none md:absolute md:inset-x-auto md:left-5 md:w-[26rem] md:rounded-2xl";
const FEEDBACK_PLACE = "md:bottom-auto md:top-[4.75rem] md:max-h-[calc(100svh-6rem)]";
const REPORT_PLACE = "md:bottom-[9.25rem] md:top-auto md:max-h-[calc(100svh-11rem)] xl:bottom-[5.5rem] xl:max-h-[calc(100svh-9rem)] short:bottom-[8.25rem] short:max-h-[calc(100svh-9rem)] xl:short:bottom-[4.75rem] xl:short:max-h-[calc(100svh-6rem)]";

// The feedback form with the verse and the picture on screen attached: the version chosen in the picture menu, or the newest.
export default function FeedbackDialog({ bookName, chapter, verseNumber, reportPicture }: Pick<CornerMenuProps, "bookName" | "chapter" | "verseNumber"> & { reportPicture: boolean }) {
  const { closeLayer } = useLayers();
  const { shown } = useChosenPicture();
  const title = reportPicture ? "Report this picture" : "Send feedback";
  return (
    <LayerPanel id={reportPicture ? "report-picture" : "feedback"} label={title}
      className={`${FEEDBACK_PANEL} ${reportPicture ? REPORT_PLACE : FEEDBACK_PLACE}`}>
      <div className="flex shrink-0 items-center justify-between border-b border-ink/10 py-1.5 pr-1.5 pl-4">
        <h2 className="text-sm font-medium text-ink/90">{title}</h2>
        <button type="button" aria-label="Close feedback" onClick={() => closeLayer()}
          className="flex h-11 w-11 items-center justify-center rounded-full text-ink/70 hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-ink"
        >
          <X size={18} strokeWidth={1.75} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Feedback context={{ book: bookName, chapter, verseRange: String(verseNumber) }}
          imageContext={imageContextOf(shown)} defaultKind={reportPicture ? "image" : "general"} />
      </div>
    </LayerPanel>);
}
