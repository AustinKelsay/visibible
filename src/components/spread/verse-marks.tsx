"use client";
import { useMemo } from "react";
import { bundledPicture } from "@/lib/paintings";
import { ReaderLink as Link } from "./reader-navigation";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useConvexEnabled } from "@/components/convex-client-provider";
import { useMomentWord, usePictureStyles } from "@/context/work-scope-context";
import { opensElsewhere, type TrackPageTurn } from "@/components/spread/page-turn";

export type ChapterPlace = { verseId: string; href: string };

export function bibleChapterPlaces(bookSlug: string, chapter: number, totalVerses: number): ChapterPlace[] {
  return Array.from({ length: totalVerses }, (_, index) => ({
    verseId: `${bookSlug}-${chapter}-${index + 1}`, href: `/${bookSlug}/${chapter}/${index + 1}`,
  }));
}

export interface VerseMarksProps { label: string; places: readonly ChapterPlace[]; current: number; onTurn: TrackPageTurn; }

// Keep direct reads for fast first paint and for turns across chapter boundaries.
// The chapter may already be here on a local turn. A definitive null always wins.
export function useChapterPictures(places: readonly ChapterPlace[], verseId: string, nextVerseId?: string) {
  const connected = useConvexEnabled();
  const { chosen, order: styles } = usePictureStyles();
  const verseIds = useMemo(() => places.map(place => place.verseId), [places]);
  const tiles = useQuery(api.verseImages.getChapterContents, connected ? { verseIds, styles } : "skip");
  const current = useQuery(api.verseImages.getSpreadPicture, connected ? { verseId, styles } : "skip");
  const next = useQuery(api.verseImages.getSpreadPicture, connected && nextVerseId ? { verseId: nextVerseId, styles } : "skip");
  const index = verseIds.indexOf(verseId);
  return {
    chosen,
    current: current === undefined ? tiles?.[index]?.picture ?? undefined : current,
    next: next === undefined && nextVerseId ? tiles?.find(tile => tile.verseId === nextVerseId)?.picture : next,
    earlier: tiles?.findLast((tile, i) => i < index && tile.picture)?.picture,
    marks: connected ? tiles : undefined,
    connected,
  };
}
export type ChapterPictures = ReturnType<typeof useChapterPictures>;

/** A thin row of marks along the top of the spread, one per verse of the chapter (or moment of a prose division). */
export function VerseMarks({ label, places, current, onTurn, pictures }: VerseMarksProps & { pictures: ChapterPictures }) {
  const noun = useMomentWord() === "verse" ? "Verse" : "Passage";
  // Dense chapters (such as Psalm 119's 176 verses) tighten the gap so fixed gaps never consume the row's width.
  const gap = places.length > 90 ? "gap-0 lg:gap-px" : places.length > 60 ? "gap-px md:gap-[2px]" : "gap-[2px] md:gap-[3px]";
  return (
    <nav aria-label={label} data-fades
      className="spread-marks pointer-events-none absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/45 to-transparent px-4 pt-[max(0.25rem,var(--safe-area-inset-top))] pb-3 md:right-[var(--words-page-width)] md:px-8 md:pt-3"
    >
      <ol className={`pointer-events-auto flex ${gap}`}>
        {places.map(({ href, verseId }, index) => {
          const painted = pictures.connected ? pictures.marks?.[index]?.picture : bundledPicture(verseId);
          const number = index + 1;
          const isCurrent = number === current;
          const tone = isCurrent ? "bg-white" : painted ? "bg-[#eaca94]/85" : "bg-white/20";
          return (
            <li key={href} className="flex min-w-0 flex-1">
              <Link href={href}
                // Every mark is on screen, so prefetching them all would fetch the whole chapter.
                prefetch={false}
                aria-label={`${noun} ${number}, ${painted ? "painted" : "unpainted"}`}
                aria-current={isCurrent ? "page" : undefined}
                onClick={(event) => {
                  if (!isCurrent && !opensElsewhere(event)) onTurn(number < current ? "prev" : "next", "mark", href);
                }}
                className="group flex w-full py-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
              >
                <span
                  className={`block w-full rounded-full shadow-[0_0_2px_rgba(0,0,0,0.6)] transition-colors duration-[var(--motion-fast)] group-hover:bg-white ${isCurrent ? "h-[3px]" : "h-[2px]"} ${tone}`}
                />
              </Link>
            </li>);
        })}
      </ol>
    </nav>);
}
