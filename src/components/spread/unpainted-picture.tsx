"use client";
import { useEffect, useRef, useState } from "react";
import { Brush, RefreshCw } from "lucide-react";
import { usePreferences } from "@/context/preferences-context";
import { useMomentWord } from "@/context/work-scope-context";
import { artStyleLabel } from "@/lib/art-styles";
import { drawGlow } from "@/lib/glow";
import { previewSource } from "@/lib/picture-source";
import { PaintButton, PaintProgress, PILL, PRIMARY, usePaintVerse } from "@/components/spread/paint-verse";
import { readableReference } from "@/lib/readable-reference";

interface UnpaintedPictureProps {
  verseId: string; reference: string;
  earlier?: Parameters<typeof previewSource>[0] | null; behindMap?: boolean; context?: React.ReactNode;
}

/** A verse with no picture in any style this reader may see. */
export function UnpaintedPicture({ verseId, reference, earlier, context, behindMap = false }: UnpaintedPictureProps) {
  const word = useMomentWord();
  const glowSource = earlier && previewSource(earlier);
  const { autoGenerate, setAutoGenerate } = usePreferences();
  // Turning the switch on here paints from the next page on, never the verse on screen by surprise.
  const [switchedHere, setSwitchedHere] = useState(false);
  const paint = usePaintVerse({ verseId, reference, autoGenerateBlocked: switchedHere || behindMap });
  const { generation, made } = paint;
  if (made && !made.saved) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={made.url} alt={`Picture of ${readableReference(reference)}`} className="absolute inset-0 h-full w-full object-cover object-center" />;
  }
  // When painting is disabled, give the entire facing page to the chapter.
  // Keep the switch available to readers who need to turn off a saved preference.
  if (context && !autoGenerate && !paint.painting && (generation.configured === false || generation.pricingPending)) {
    return <section aria-label="Picture" className="chapter-leaf">{context}</section>;
  }
  let body;
  if (paint.painting) {
    body = (
      <div className="w-full max-w-[280px] space-y-3 max-md:[main:has([data-ask-page][data-ask-conversation])_&]:space-y-1.5 phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:space-y-3">
        <p className="font-serif text-xl text-ink/90 max-md:[main:has([data-ask-page][data-ask-conversation])_&]:truncate max-md:[main:has([data-ask-page][data-ask-conversation])_&]:text-base max-md:[main:has([data-ask-page][data-ask-conversation])_&]:leading-tight phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:overflow-visible phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:whitespace-normal phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:text-xl">Painting {readableReference(reference)}</p>
        <PaintProgress paint={paint} reference={reference} />
        <p className="text-xs text-ink/(--quiet-60) max-md:[main:has([data-ask-page][data-ask-conversation])_&]:hidden phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:block">
          {generation.phase === "generating" ? "The picture is being painted." : "Getting the scene ready."} Keep reading; it appears here when it is done.
        </p>
      </div>);
  } else if (generation.error) {
    body = (
      <>
        <p role="alert" className="max-w-sm text-sm text-reader-alert">{generation.error}</p>
        <button type="button" className={PRIMARY} onClick={() => generation.generate("spread_retry")}>
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
          Try again
        </button>
      </>);
  } else if (generation.priceNotice) {
    body = (
      <>
        <p role="status" className="max-w-sm text-sm text-ink/85">{generation.priceNotice}</p>
        <button type="button" className={PRIMARY} onClick={() => generation.generate("spread_paint")}>
          Paint at this price
        </button>
      </>);
  } else {
    body = (
      <>
        {!context && (
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-ink/10 bg-paper/40 backdrop-blur-md md:h-14 md:w-14 max-md:[main:has([data-ask-page])_&]:hidden phone-land:[main:has([data-ask-page])_&]:flex">
            <Brush aria-hidden="true" className="h-5 w-5 text-ink/85" />
          </span>
        )}
        <p className={context ? "text-xs text-ink/70" : "font-serif text-xl text-ink/90 md:text-2xl max-md:[main:has([data-ask-page][data-ask-conversation])_&]:max-w-full max-md:[main:has([data-ask-page][data-ask-conversation])_&]:truncate max-md:[main:has([data-ask-page][data-ask-conversation])_&]:text-base max-md:[main:has([data-ask-page][data-ask-conversation])_&]:leading-tight phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:overflow-visible phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:whitespace-normal phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:text-xl"}>No picture for {readableReference(reference)} yet</p>
        <PaintButton paint={paint} label={`Paint this ${word}`} />
      </>);
  }
  return (
    <section aria-label="Picture" className="reader-dark absolute inset-0 overflow-hidden bg-[#050505]">
      {/* A soft, darkened memory of the last painting, so the book never goes blank. Decorative. */}
      {glowSource ? <Glow src={glowSource} /> : null}
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-paper/30 via-paper/20 to-paper/50" />
      <div className="relative flex h-full flex-col items-center justify-center gap-3 px-6 pt-16 pb-6 text-center md:gap-4 md:pr-[calc(var(--words-page-width)+1.5rem)] md:pb-28 short:gap-3 short:pb-16 max-md:[main:has([data-ask-page])_&]:pt-14 max-md:[main:has([data-ask-page])_&]:pb-3 max-md:[main:has([data-ask-page][data-ask-conversation])_&]:gap-1.5 max-md:[main:has([data-ask-page][data-ask-conversation])_&]:pt-[3.25rem] max-md:[main:has([data-ask-page][data-ask-conversation])_&]:pb-2 phone-land:[main:has([data-ask-page])_&]:gap-3 phone-land:[main:has([data-ask-page])_&]:pt-14 phone-land:[main:has([data-ask-page])_&]:pb-6 phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:gap-3 phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:pt-8 phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:pb-6">
        {context}
        {body}
        {/* In every state, painting included: a reader who turned it on can always turn it off. */}
        <button type="button" role="switch" aria-checked={autoGenerate}
          onClick={() => {
            setSwitchedHere(true);
            setAutoGenerate(!autoGenerate, "spread_paint_switch");
          }}
          // Under 390px the label is set smaller and closer to the switch, so it fits on one line at 320px.
          className="mt-1 inline-flex min-h-[44px] items-center gap-3 phone-short:[main:has([data-ask-page])_&]:hidden max-md:[main:has([data-ask-page][data-ask-conversation])_&]:hidden phone-land:[main:has([data-ask-page])_&]:inline-flex phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:inline-flex rounded-full px-2 text-sm text-ink/70 hover:text-ink focus-ring max-[389px]:gap-2 max-[389px]:px-1 max-[389px]:text-[13px]"
        >
          <span aria-hidden="true"
            className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${autoGenerate ? "bg-ink/85" : "bg-ink/20"}`}>
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full shadow motion-safe:transition-[left] ${autoGenerate ? "left-[18px] bg-paper" : "left-0.5 bg-ink"}`}
            />
          </span>
          Paint {word}s automatically as I read
        </button>
      </div>
    </section>);
}

/** The glow, blurred once into a canvas rather than by a live CSS blur, which Firefox redraws in visible patches (#531). */
function Glow({ src }: { src: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const picture = new Image();
    const draw = () => drawGlow(element, picture);
    picture.onload = draw;
    // A picture that cannot load leaves no glow, as the old <img> did, rather than the previous one.
    picture.onerror = () => {
      element.width = 0;
    };
    picture.src = src;
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(draw);
    resized?.observe(element);
    return () => {
      picture.onload = null;
      picture.onerror = null;
      resized?.disconnect();
    };
  }, [src]);
  return (
    <canvas ref={canvas} data-glow={src} aria-hidden="true"
      className="absolute inset-0 h-full w-full scale-125 object-cover object-center opacity-60 saturate-75" />);
}

const NOTE_BUTTON = `${PILL} min-h-[40px] px-4 bg-ink text-paper hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-60`;

// A verse painted only in another style: a note naming the style shown, and an offer to paint the verse in the chosen style,
// priced like the paint button.
export function OtherStyleNote({ verseId, reference, shownStyle, chosenStyle, covered = false, concealed = false, behindMap = false }: {
  verseId: string; reference: string; shownStyle: string; chosenStyle: string; covered?: boolean;
  concealed?: boolean; behindMap?: boolean;
}) {
  const paint = usePaintVerse({ verseId, reference, autoGenerateBlocked: behindMap });
  const { generation } = paint;
  const chosenLabel = artStyleLabel(chosenStyle);
  const word = useMomentWord();
  let body;
  if (paint.painting) {
    body = (
      <div className="w-full space-y-2">
        <p className="text-sm text-ink/90">Painting {readableReference(reference)} in {chosenLabel}…</p>
        <PaintProgress paint={paint} reference={reference} />
      </div>);
  } else if (generation.error) {
    body = (
      <>
        <p role="alert" className="text-sm text-reader-alert">{generation.error}</p>
        <button type="button" className={NOTE_BUTTON} onClick={() => generation.generate("spread_retry")}>
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
          Try again
        </button>
      </>);
  } else if (generation.priceNotice) {
    body = (
      <>
        <p role="status" className="text-sm text-ink/85">{generation.priceNotice}</p>
        <button type="button" className={NOTE_BUTTON} onClick={() => generation.generate("spread_paint")}>
          Paint at this price
        </button>
      </>);
  } else {
    body = (
      <>
        <p className="text-[13px] leading-snug text-ink/80 md:text-sm">
          <span className="font-medium text-ink">Shown in {artStyleLabel(shownStyle)}.</span>{" "}
          No {chosenLabel} picture of this {word} yet.
        </p>
        <PaintButton paint={paint} label={`Paint in ${chosenLabel}`} className={NOTE_BUTTON} />
      </>);
  }
  // The offer fades with the other controls while the reader is idle; progress, a failure or a price to confirm stays.
  const idleOffer = !paint.painting && !generation.error && !generation.priceNotice;
  // While a video is pressed, on a phone the idle offer gives way to Play's controls; progress, a failure or a price to
  // confirm stays in sight, above them.
  const coverClass = covered ? (idleOffer ? "max-md:hidden" : "max-md:bottom-[6.5rem]") : "";
  return (
    <section aria-label="Other art style" data-fades={idleOffer ? "" : undefined}
      // Above the picture menu's chip on a phone; under the corner name on a computer.
      className={`absolute inset-x-3 bottom-14 z-10 ${concealed ? "hidden" : `${coverClass} flex`} max-w-sm flex-col items-start gap-2 rounded-2xl border border-ink/10 bg-reader-page-glass p-3 text-left shadow-[0_10px_40px_rgba(0,0,0,0.35)] backdrop-blur-xl md:inset-x-auto md:bottom-auto md:left-5 md:top-20 md:gap-2.5 md:p-3.5`}
    >
      {body}
    </section>);
}
