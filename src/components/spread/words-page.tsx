"use client";
import { CREATION_PATH } from "@/lib/creation-story";
import Link from "next/link";
import type { VerseData } from "@/lib/bible-api";
import { ContentsButton, LookButton, LookTranslationButton } from "./reader-controls";
import { AskDockButton, AskFoot, AskPage } from "@/components/spread/ask";
import { useLayer } from "@/components/spread/layers";
import { usePreferences, type TextSize } from "@/context/preferences-context";
import { PageTurnLink, type TrackPageTurn } from "@/components/spread/page-turn";
import { withItalics } from "@/components/spread/prose-text";
import { MapLink } from "@/components/spread/place-map";
import type { VerseSetting } from "@/lib/verse-setting";
import { readableReference } from "@/lib/readable-reference";

const VERSE_SIZE: Record<TextSize, string> = {
  small: "text-[22px] leading-[1.4] md:text-[28px] md:leading-[1.35] short:text-[24px]",
  medium: "text-[26px] leading-[1.35] md:text-[34px] md:leading-[1.3] short:text-[28px]",
  large: "text-[31px] leading-[1.3] md:text-[42px] md:leading-[1.25] short:text-[34px]",
};

const PROSE_SIZE: Record<TextSize, string> = {
  small: "text-[17px] leading-[1.55] md:text-[19px] md:leading-[1.6]",
  medium: "text-[19px] leading-[1.55] md:text-[22px] md:leading-[1.55]",
  large: "text-[22px] leading-[1.5] md:text-[26px] md:leading-[1.5]",
};

const FADE_INTO_FOOT = "linear-gradient(to bottom, #000 calc(100% - 2rem), transparent)";
export interface WordsPageProps {
  sourceNote?: VerseData["sourceNote"]; bookName: string; chapter: number;
  /** A prose division's name; the words page then heads the moment with it instead of a verse number. */
  chapterLabel?: string; reference: string; verseNumber: number; verseText: string; paragraphs?: readonly string[];
  totalVerses: number; translationName?: string; prevUrl?: string; nextUrl?: string; onTurn: TrackPageTurn;
  offersAsk: boolean; setting?: VerseSetting | null;
}

// The words page: the book and chapter, the verse number, the verse, the place to ask about it, and a foot line with the
// translation and position.
export function WordsPage({
  bookName, chapter, chapterLabel, reference, verseNumber,
  verseText, sourceNote, paragraphs, totalVerses, translationName,
  prevUrl, nextUrl, onTurn, offersAsk, setting,
}: WordsPageProps) {
  const aside = useLayer("whole-picture").isOpen;
  const { textSize } = usePreferences();
  return (
    <article inert={aside} data-text-size={textSize}
      className={`spread-words relative flex min-h-0 flex-1 flex-col bg-reader-page phone-land:min-w-0 phone-land:border-l phone-land:border-ink/10 md:absolute md:inset-y-0 md:right-0 md:w-[var(--words-page-width)] md:border-l md:border-ink/10 md:bg-reader-page-glass md:backdrop-blur-2xl md:backdrop-saturate-150 ${aside ? "max-md:hidden" : ""}`}
    >
      {/* A long verse fades into the foot line rather than stopping at a hard edge; the bottom padding
          lets its last line scroll clear of the fade. */}
      <div data-turn-in="slide"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-8 phone-short:pt-5 md:px-9 md:pt-16 lg:px-14 short:pt-7"
        style={{ maskImage: FADE_INTO_FOOT, WebkitMaskImage: FADE_INTO_FOOT }}>
        {paragraphs ? (
          <>
            <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-ink/(--quiet-55)">{bookName}</p>
            <h1 className="mt-3 font-serif text-4xl leading-tight text-balance text-ink/70 md:mt-8 md:text-5xl short:mt-3 short:text-4xl">{chapterLabel}</h1>
            <div className={`mt-5 max-w-[36ch] space-y-[0.8em] font-serif text-ink/95 md:mt-8 short:mt-4 ${PROSE_SIZE[textSize]}`}>
              {paragraphs.map((paragraph, index) => (
                <p key={index} className="text-pretty">{withItalics(paragraph)}</p>
              ))}
            </div>
          </>
        ) : (
          <>
            <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-ink/(--quiet-55)">
              {bookName} · Chapter {chapter}
            </p>
            <h1 className="mt-3 flex items-center gap-4 font-serif text-5xl leading-none lining-nums text-(--reader-accent) after:h-px after:w-12 after:bg-current after:opacity-50 phone-short:mt-2 phone-short:text-4xl md:mt-6 md:text-7xl short:mt-3 short:text-5xl">
              <span className="sr-only">{readableReference(`${bookName} ${chapter}`)}:</span>{verseNumber}
            </h1>
            <p className={`mt-4 max-w-[30ch] font-serif text-pretty text-ink/95 phone-short:mt-3 md:mt-8 short:mt-4 ${VERSE_SIZE[textSize]}`}>
              {verseText}
            </p>
            {bookName === "Genesis" && chapter === 1 && verseNumber === 1 && (
              <Link href={CREATION_PATH} prefetch={false}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-ink/20 px-4 text-sm text-ink/90 hover:bg-ink/10 focus-visible:outline-2">
                Read the illustrated story <span aria-hidden="true">→</span>
              </Link>
            )}
            {sourceNote && (
              <details className="mt-4 text-sm leading-relaxed text-ink/70">
                <summary className="cursor-pointer">Manuscript note</summary>
                {sourceNote.note} <a className="underline" href={sourceNote.source} target="_blank" rel="noreferrer">Source</a>
              </details>
            )}
            {setting ? <MapLink setting={setting} bookName={bookName} chapter={chapter} verseNumber={verseNumber} /> : null}
          </>
        )}
      </div>
      {offersAsk ? <AskFoot /> : null}
      <div className="flex justify-center px-3 pb-2 md:hidden">
        <nav aria-label="Reader" className={`liquid-glass spread-dock flex items-center gap-1 rounded-full p-1.5 ${offersAsk ? "w-full max-w-sm" : ""}`}>
          <ContentsButton reference={reference} variant="phone" />
          {offersAsk ? <AskDockButton /> : null}
          <LookButton variant="phone" />
        </nav>
      </div>
      <footer className="flex items-center gap-2 border-t border-ink/10 md:border-t-0 px-3 pt-1 pb-[max(0.25rem,var(--safe-area-inset-bottom))] text-[11px] font-medium uppercase tracking-[0.18em] text-ink/(--quiet-50) md:mx-9 md:gap-4 md:px-0 md:py-5 lg:mx-14 short:py-3">
        <PageTurnLink direction="prev" href={prevUrl} onTurn={onTurn} className="md:hidden" />
        {/* On a phone the translation and the position sit together in the middle, between the arrows; on a computer
            they take the two ends of the line. With no translation (a prose moment), the position stands alone. */}
        <span className={`flex min-w-0 flex-1 items-center justify-center gap-4 ${translationName ? "md:justify-between" : "md:justify-end"}`}>
          {translationName ? <LookTranslationButton translationName={translationName} className="min-w-0" /> : null}
          <span aria-label={`${paragraphs ? "Passage" : "Verse"} ${verseNumber} of ${totalVerses}`} className="shrink-0 tabular-nums">
            {verseNumber} / {totalVerses}
          </span>
        </span>
        <PageTurnLink direction="next" href={nextUrl} onTurn={onTurn} className="md:hidden" />
      </footer>
      {offersAsk ? <AskPage /> : null}
    </article>);
}
