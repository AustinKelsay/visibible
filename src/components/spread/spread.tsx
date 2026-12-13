"use client";
import type { ChapterContext } from "@/components/spread/chapter-text";
import type { VerseData } from "@/lib/bible-api";
import { ContentsButton, LookButton } from "./reader-controls";
import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { LazyBoundary, resettableLazy } from "@/components/lazy-boundary";
import { useReaderRouter } from "./reader-navigation";
import { AskProvider } from "@/components/spread/ask";
import { ChosenPictureProvider } from "@/components/spread/chosen-picture";
import { CornerMenu } from "@/components/spread/corner-menu";
import { LayerProvider, useLayer, useLayers } from "@/components/spread/layers";
import { markPlayOnTurn, PageTurnLink, useArrival, useArrivesInWholePicture, useArrivesPlaying, usePageTurn, useTurnedAway } from "@/components/spread/page-turn";
import { bibleChapterPlaces, useChapterPictures, VerseMarks } from "@/components/spread/verse-marks";
import { bundledPicture } from "@/lib/paintings";
import { useIdle } from "@/components/spread/idle-fade";
import { useSwipeTurn } from "@/components/spread/swipe-turn";
import { ReaderAppearance } from "@/components/spread/reader-appearance";
import { SpreadPicture } from "@/components/spread/spread-picture";
import { WORDS_PAGE_WIDTH_CSS } from "@/components/spread/words-page-width";
import { WordsPage } from "@/components/spread/words-page";
import { WholePictureCaption } from "@/components/spread/whole-picture";
import { PlaceMapStage, useMapShows } from "@/components/spread/place-map";
import { useSession } from "@/context/session-context";
import { useMomentWord, useWorkScope } from "@/context/work-scope-context";
import { useAdvancedSettings } from "@/lib/advanced-settings";
import { trackWholePictureOpened } from "@/lib/analytics";
import type { VerseSetting } from "@/lib/verse-setting";
import { readableReference } from "@/lib/readable-reference";

const FeedbackPrompt = resettableLazy(() => import("../feedback-prompt").then(m => ({ default: m.FeedbackPrompt })));
const ContentsLayer = resettableLazy(() => import("./contents").then(m => ({ default: m.ContentsLayer })));
const LookLayer = resettableLazy(() => import("./look").then(m => ({ default: m.LookLayer })));
export interface SpreadProps {
  chapterText?: ChapterContext["chapterText"]; sourceNote?: VerseData["sourceNote"]; verseId: string; path: string;
  bookSlug?: string; bookName: string; chapter: number; chapterLabel?: string; verseNumber: number;
  reference: string; verseText: string; paragraphs?: readonly string[]; totalVerses: number; translationName?: string;
  prevUrl?: string; nextUrl?: string; nextVerseId?: string; setting?: VerseSetting | null;
}

// The reader's one screen for one verse, or for one moment of a prose work: render it inside a `WorkScopeProvider` for the
// work, and the same spread offers that work's styles, Contents of its divisions, Look without translation, and no Ask.
export function Spread(props: SpreadProps) {
  // Keep the chapter subscription alive while each new verse resets its own layers and controls.
  const { bookSlug, chapter, totalVerses, verseId, nextVerseId } = props;
  const scope = useWorkScope();
  const places = useMemo(
    () => scope
      ? scope.divisions[chapter - 1]?.moments.map((moment) => ({ verseId: moment.id, href: moment.href })) ?? []
      : bibleChapterPlaces(bookSlug ?? "", chapter, totalVerses),
    [scope, bookSlug, chapter, totalVerses],
  );
  const pictures = useChapterPictures(places, verseId, nextVerseId);
  return <VerseSpread key={props.path} {...props} places={places} pictures={pictures} />;
}

type VerseProps = SpreadProps & { places: ReturnType<typeof bibleChapterPlaces>; pictures: ReturnType<typeof useChapterPictures> };

// Even a low-priority preload shares bandwidth with the first painting on a cold visit.
function onPageLoad(loaded: () => void) {
  window.addEventListener("load", loaded);
  return () => window.removeEventListener("load", loaded);
}

function NextPainting({ url }: { url: string }) {
  const ready = useSyncExternalStore(onPageLoad, () => document.readyState === "complete", () => false);
  return ready ? <link rel="preload" as="image" fetchPriority="low" href={url} /> : null;
}

function VerseSpread(props: VerseProps) {
  // A page turned from the whole-picture view opens in it, so a reader can stay there for a chapter.
  const arrivesWhole = useArrivesInWholePicture(props.path);
  return (
    <LayerProvider initialLayer={arrivesWhole ? "whole-picture" : null}>
      <ChosenPictureProvider key={props.verseId} verseId={props.verseId} current={props.pictures.current}>
        <SpreadScreen {...props} />
      </ChosenPictureProvider>
    </LayerProvider>);
}

function SpreadScreen({
  verseId, path, bookSlug, bookName, chapter, chapterLabel, verseNumber, reference, verseText, paragraphs, totalVerses,
  translationName, prevUrl, nextUrl, nextVerseId, setting, chapterText, sourceNote, places, pictures,
}: VerseProps) {
  const scope = useWorkScope();
  const word = useMomentWord();
  const offersAsk = scope === null;
  const nextPainting = !pictures.connected && nextVerseId ? bundledPicture(nextVerseId) : pictures.next;
  const onTurn = usePageTurn({ bookName, chapter, verseNumber, prevUrl, nextUrl });
  const swipe = useSwipeTurn({ prevUrl, nextUrl, onTurn });
  const idle = useIdle();
  const arrival = useArrival(path);
  const whole = useLayer("whole-picture").isOpen;
  // Continuous play turned to this spread at the end of the previous verse's video, so its own starts at once.
  const arrivesPlaying = useArrivesPlaying(path);
  const router = useReaderRouter();
  useEffect(() => {
    if (nextUrl) router.prefetch(nextUrl);
  }, [nextUrl, router]);
  const turnedAway = useTurnedAway();
  // Turns the page for Continuous play, unless the reader already turned it by hand (that turn stands); says whether it did.
  const onPlayOn = nextUrl
    ? () => {
        if (turnedAway()) return false;
        onTurn("next", "play_on");
        markPlayOnTurn();
        router.push(nextUrl);
        return true;
      }
    : undefined;
  const { tier, credits, guestSid } = useSession();
  // Preserve a draft through initial sign-in. A subsequent guest gets a new
  // composer, conversation, pending request and quote, even on the same verse.
  const [firstGuest, setFirstGuest] = useState(guestSid);
  if (guestSid && !firstGuest) setFirstGuest(guestSid);
  const askKey = !firstGuest || guestSid === firstGuest ? verseId : `${verseId}/${guestSid}`;
  const words = {
    bookName, chapter, chapterLabel, reference, verseNumber, verseText, paragraphs, totalVerses, translationName,
    prevUrl, nextUrl, onTurn, setting, sourceNote,
  };
  // The map experiment (#532): while it shows, it takes the picture's place. The picture stays mounted (its painting
  // state carries on) but is hidden with its controls, and its video stops.
  const mapShows = useMapShows(setting, whole);
  const { openLayer, openLayerById, closeLayer } = useLayers();
  // The occasional feedback prompt, only when the reader turned it on in Advanced.
  const { feedbackPrompts } = useAdvancedSettings();
  const onShowWhole = (imageId: string) =>
    trackWholePictureOpened({ book: bookName, chapter, verse: verseNumber, imageId, tier, hasCredits: credits > 0 });
  return (
    <main
      className={`${whole ? "reader-dark" : "reader-appearance"} fixed inset-0 flex flex-col overflow-hidden bg-[#050505] text-ink phone-land:flex-row md:block`}
      style={{ "--words-page-width": WORDS_PAGE_WIDTH_CSS } as CSSProperties}
      data-idle={idle} data-arrival={arrival ?? undefined} data-whole-picture={whole || undefined} {...swipe}>
      <ReaderAppearance />
      {/* In the whole-picture view the frame takes the whole window; on a phone the picture and its caption
          sit centred above the page-turn row. On a phone the picture gives the turned-over words page (Ask)
          more room, and more again once a conversation has begun. On a short phone the picture takes less of the
          height so more of the verse shows; the map keeps its full height, as its controls and note need it. A small phone held sideways puts the
          picture beside the words page instead. */}
      <figure data-turn-in="fade"
        className={`relative w-full overflow-hidden md:absolute md:inset-0 md:aspect-auto md:max-h-none ${
          whole
            ? "flex min-h-0 flex-1 flex-col pt-8 md:block md:pt-0"
            : `md:block aspect-square max-h-[52svh] ${mapShows ? "" : "phone-short:max-h-[46svh]"} shrink-0 transition-[max-height] duration-300 motion-reduce:transition-none max-md:[main:has([data-ask-page])_&]:max-h-[30svh] max-md:[main:has([data-ask-page][data-ask-conversation])_&]:max-h-[24svh] phone-land:aspect-auto phone-land:h-full phone-land:w-[44%] phone-land:max-h-none phone-land:[main:has([data-ask-page])_&]:max-h-none phone-land:[main:has([data-ask-page][data-ask-conversation])_&]:max-h-none`
        }`}
      >
        <div className={mapShows ? "hidden" : "contents"}>
          <SpreadPicture key={verseId} pictures={pictures} verseId={verseId} reference={reference} onShowWhole={onShowWhole} nextVerseId={nextVerseId}
            onPlayOn={onPlayOn} arrivesPlaying={arrivesPlaying} covered={mapShows} chapterText={chapterText} path={path} />
        </div>
        <PlaceMapStage setting={setting} verseId={verseId} reference={readableReference(reference)} here={{ slug: bookSlug ?? "", chapter, verse: verseNumber }} hidden={whole} />
        {/* A soft shade along the top keeps the white corner name and verse marks legible on a bright sky. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/45 to-transparent" />
        <WholePictureCaption
          reference={reference} verseText={verseText} verseNumber={verseNumber} totalVerses={totalVerses} prevUrl={prevUrl}
          nextUrl={nextUrl} onTurn={onTurn} />
      </figure>
      {nextPainting?.imageUrl && <NextPainting url={nextPainting.imageUrl} />}
      <VerseMarks
        label={`${word === "verse" ? "Verses" : "Passages"} of ${chapterLabel ?? readableReference(`${bookName} ${chapter}`)}`}
        places={places} pictures={pictures} current={verseNumber} onTurn={onTurn} />
      <CornerMenu verseId={verseId} bookName={bookName} chapter={chapter} verseNumber={verseNumber} verseText={verseText}
        totalVerses={totalVerses} />
      {offersAsk ? (
        <AskProvider key={askKey} verse={{ bookName, chapter, verseNumber, verseText }}>
          <WordsPage {...words} offersAsk />
        </AskProvider>
      ) : (
        <WordsPage key={verseId} {...words} offersAsk={false} />
      )}
      <div className={`pointer-events-none absolute inset-x-0 bottom-8 short:bottom-3 hidden justify-center md:flex ${whole ? "md:right-0" : "md:right-[var(--words-page-width)]"}`}>
        <nav aria-label="Turn the page" data-fades
          className="liquid-glass spread-dock pointer-events-auto flex items-center gap-1 rounded-full p-1.5">
          <PageTurnLink direction="prev" href={prevUrl} onTurn={onTurn} />
          <ContentsButton reference={reference} variant="dock" />
          <PageTurnLink direction="next" href={nextUrl} onTurn={onTurn} />
          <LookButton variant="dock" />
        </nav>
      </div>
      {openLayer === "contents" && (
        <LazyBoundary label="Contents" onRetry={ContentsLayer.reset} onClose={() => closeLayer("contents")}>
          <ContentsLayer bookSlug={bookSlug ?? ""} chapter={chapter} verse={verseNumber} />
        </LazyBoundary>
      )}
      {openLayer === "look" && (
        <LazyBoundary label="Look" onRetry={LookLayer.reset} onClose={() => closeLayer("look")}>
          <LookLayer verseId={verseId} />
        </LazyBoundary>
      )}
      {feedbackPrompts && (
        <LazyBoundary label="Feedback prompt" silent onRetry={FeedbackPrompt.reset}>
          <FeedbackPrompt visitKey={verseId}
            suppressed={openLayer !== null || mapShows} onOpen={() => openLayerById("feedback")}
            className="absolute left-3 top-[4.25rem] md:left-5 md:top-[4.75rem]" />
        </LazyBoundary>
      )}
    </main>);
}
