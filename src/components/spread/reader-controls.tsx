"use client";
import { BookOpen, ChevronDown } from "lucide-react";
import { useSession } from "@/context/session-context";
import { trackLookOpened } from "@/lib/analytics";
import { readableReference } from "@/lib/readable-reference";
import { useLayer } from "./layers";

export const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

function useOpenLook(source: "dock" | "translation_name") {
  const { isOpen, toggle } = useLayer("look");
  const { tier, credits } = useSession();
  return {
    isOpen,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      if (!isOpen) trackLookOpened({ source, tier, hasCredits: credits > 0 });
      toggle(event.currentTarget);
    },
  };
}

export function LookButton({ variant }: { variant: "dock" | "phone" }) {
  const { isOpen, onClick } = useOpenLook("dock");
  const shared = { type: "button" as const, "aria-label": "Look", "aria-haspopup": "dialog" as const, "aria-expanded": isOpen, onClick };
  if (variant === "phone") {
    return (
      <button {...shared} className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-serif text-lg text-ink/85 hover:bg-ink/10 ${FOCUS_RING}`}>
        <span aria-hidden="true">Aa</span>
      </button>);
  }
  return (
    <button
      {...shared}
      className={`ml-1 inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors duration-[var(--motion-fast)] ${
        isOpen ? "bg-ink text-paper" : "bg-ink/10 text-ink/90 hover:bg-ink/15 hover:text-ink"
      } ${FOCUS_RING}`}
    >
      <span aria-hidden="true" className="font-serif text-base">Aa</span>
      <span aria-hidden="true">Look</span>
    </button>);
}

export function LookTranslationButton({ translationName, className = "" }: { translationName: string; className?: string }) {
  const { isOpen, onClick } = useOpenLook("translation_name");
  return (
    <button type="button" aria-label={`${translationName}, Look`} aria-haspopup="dialog" aria-expanded={isOpen} onClick={onClick}
      className={`truncate rounded uppercase tracking-[0.18em] hover:text-ink/80 ${FOCUS_RING} ${className}`}>
      {translationName}
    </button>);
}

/** The passage name in the dock, or the phone dock's Contents button: opens Contents, and focus returns here when it closes. */
export function ContentsButton({ reference, variant }: { reference: string; variant: "dock" | "phone" }) {
  const { isOpen, toggle } = useLayer("contents");
  const shared = {
    type: "button" as const, "aria-haspopup": "dialog" as const, "aria-expanded": isOpen,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => toggle(event.currentTarget),
  };
  if (variant === "phone") {
    return (
      <button {...shared} aria-label="Contents" className={`inline-flex h-11 w-11 items-center justify-center rounded-full text-ink/85 hover:bg-ink/10 ${FOCUS_RING}`}>
        <BookOpen size={20} strokeWidth={1.5} />
      </button>);
  }
  return (
    <button
      {...shared} aria-label={`${readableReference(reference)}, Contents`}
      className={`inline-flex h-11 items-center gap-2 rounded-full px-3 text-sm font-medium text-ink/90 transition-colors duration-[var(--motion-fast)] hover:bg-ink/10 hover:text-ink ${FOCUS_RING}`}
    >
      <BookOpen size={16} strokeWidth={1.5} aria-hidden="true" />
      {readableReference(reference)}
      <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" className="text-ink/(--quiet-60)" />
    </button>);
}
