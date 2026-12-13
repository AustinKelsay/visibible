"use client";
import { useEffect, useState, type RefObject } from "react";
import { useQuery } from "convex/react";
import { ChevronDown, Flag, RefreshCw, X } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { LayerPanel, useLayer, useLayers } from "@/components/spread/layers";
import { useChosenPicture, type ChosenPicture } from "@/components/spread/chosen-picture";
import { MakeVideo } from "@/components/spread/make-video";
import { PRICE_SEPARATOR } from "@/components/spread/paint-verse";
import { PlayMark } from "@/components/spread/play-mark";
import { useSession } from "@/context/session-context";
import { useEffectiveArtStyle, useVisibleArtStyles, useWorkScope } from "@/context/work-scope-context";
import { artStyleLabel } from "@/lib/art-styles";
import type { PictureMenuProps } from "./picture-menu";
import { imageModelDisplayName } from "@/lib/image-models";
import { pictureStyleOrder } from "@/lib/picture-rule";
import { previewSource } from "@/lib/picture-source";
import { quotePhrase } from "@/lib/quote-display";
import { useVerseGeneration } from "@/lib/use-verse-generation";
import type { VideoJobResponse } from "@/lib/video-generation";
import { readableReference } from "@/lib/readable-reference";

const ROW =
  "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] text-ink/90 transition-colors duration-[var(--motion-fast)] hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink disabled:cursor-not-allowed disabled:opacity-60";
const formatDate = (timestamp: number) =>
  new Date(timestamp).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

export default function PictureMenuLayer({ verseId, reference, pictures, shown, chip, myJobs, onPaintingChange, onMakingVideoChange }: PictureMenuProps & {
  chip: RefObject<HTMLButtonElement | null>; myJobs: VideoJobResponse[] | undefined; onPaintingChange: (painting: boolean) => void;
  onMakingVideoChange: (making: boolean) => void;
}) {
  const layer = useLayer("picture");
  const { openLayerById } = useLayers();
  const { choose } = useChosenPicture();
  const { buyCredits, sid } = useSession();
  const getCredits = () => { layer.close(); buyCredits(); };
  const { artStyle } = useEffectiveArtStyle();
  // Videos are made of Bible verses only; a prose moment's menu has no Make a video.
  const offersVideo = useWorkScope() === null;
  // The styles the reader may see (public, plus owner-only for an admin), as Look offers them.
  const visibleStyles = useVisibleArtStyles();
  const otherStylePictures = useQuery(
    api.verseImages.getImageHistory,
    layer.isOpen ? { verseId, artStyle, otherStyles: true } : "skip",
  );
  // Whether the shown picture already has a video comes from its own read, so the menu never offers to make (and
  // charge for) a second one.
  const shownVideo = useQuery(api.verseVideos.getPictureVideo, offersVideo ? { imageId: shown.id } : "skip");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const generation = useVerseGeneration({
    verseId, reference, styleImageCount: pictures.length,
    // Painting another is always the reader's own click.
    autoGenerateBlocked: true, quoteVisible: layer.isOpen,
    onImage: ({ savedImageId }) => {
      if (savedImageId) choose(null);
    },
  });
  useEffect(() => onPaintingChange(generation.isGenerating), [generation.isGenerating, onPaintingChange]);
  const groups = [
    { style: artStyle, pictures },
    ...pictureStyleOrder(artStyle, visibleStyles).slice(1).map((style) => ({
      style,
      pictures: (otherStylePictures ?? []).filter((picture) => picture.artStyle === style),
    })),
  ].filter((group) => group.pictures.length > 0);
  // The listed pictures with a finished video carry the play badge: one read per picture, however many videos the
  // verse has.
  const listedIds = groups.flatMap((group) => group.pictures.map((picture) => picture.id));
  const videoIds = useQuery(api.verseVideos.getPicturesWithVideo, offersVideo && listedIds.length > 0 ? { imageIds: listedIds } : "skip");
  const picturesWithVideo = videoIds ? new Set(videoIds) : undefined;
  const showVersion = (picture: ChosenPicture) => {
    // The newest picture in the chosen style is what the spread shows without a choice.
    choose(picture.id === pictures[0]?.id ? null : picture);
  };
  return (
    <>
      {layer.isOpen ? <div aria-hidden="true" className="fixed inset-0 z-30" onClick={layer.close} /> : null}
      <LayerPanel id="picture" label="Picture menu"
        className="fixed inset-x-0 bottom-0 z-40 flex max-h-[80svh] flex-col overflow-y-auto rounded-t-2xl border border-ink/10 bg-reader-glass p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-ink shadow-2xl outline-none backdrop-blur-2xl backdrop-saturate-150 md:absolute md:inset-x-auto md:bottom-[9.25rem] md:left-5 md:max-h-[calc(100svh-11rem)] md:w-[22rem] md:rounded-2xl xl:bottom-[5.5rem] xl:max-h-[calc(100svh-9rem)] short:bottom-[8.25rem] short:max-h-[calc(100svh-9rem)] xl:short:bottom-[4.75rem] xl:short:max-h-[calc(100svh-6rem)]"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="px-3 pt-2 pb-1 text-xs font-medium tracking-[0.12em] text-ink/(--quiet-55) uppercase">Pictures of {readableReference(reference)}</h2>
          <button type="button" aria-label="Close picture menu" onClick={layer.close}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink/70 hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-ink md:hidden"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        {groups.map((group) => (
          <section key={group.style} aria-label={artStyleLabel(group.style)} className="px-3 py-1.5">
            <h3 className="pb-1.5 text-[13px] text-ink/70">
              {artStyleLabel(group.style)}
              {group.style !== artStyle ? <span className="text-ink/(--quiet-45)"> · other style</span> : null}
            </h3>
            <ul className="grid grid-cols-4 gap-1.5">
              {group.pictures.map((picture) => {
                const isShown = picture.id === shown.id;
                const hasVideo = picturesWithVideo?.has(picture.id) ?? false;
                return (
                  <li key={picture.id}>
                    <button type="button"
                      aria-label={`${artStyleLabel(picture.artStyle)} picture, ${formatDate(picture.createdAt)}${hasVideo ? ", has a video" : ""}`}
                      aria-pressed={isShown} data-autofocus={isShown ? true : undefined} onClick={() => showVersion(picture)}
                      className={`relative block aspect-square w-full overflow-hidden rounded-lg bg-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${isShown ? "ring-2 ring-ink" : "opacity-80 hover:opacity-100"}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={previewSource(picture) ?? undefined} alt="" className="h-full w-full object-cover object-center" />
                      {hasVideo ? <span className="absolute right-1 bottom-1"><PlayMark size="badge" /></span> : null}
                    </button>
                  </li>);
              })}
            </ul>
          </section>
        ))}
        {otherStylePictures === undefined ? <p className="px-3 py-1 text-xs text-ink/(--quiet-45)">Looking for other styles…</p> : null}
        <hr className="mx-3 my-1.5 border-ink/10" />
        <PaintAnother generation={generation} onGetCredits={getCredits} />
        {offersVideo ? (
          <MakeVideo key={JSON.stringify([sid, verseId, reference])} verseId={verseId} reference={reference}
            picture={shown} pictureHasVideo={shownVideo === undefined ? undefined : shownVideo !== null}
            myJobs={myJobs} className={ROW} onGetCredits={getCredits} onMakingChange={onMakingVideoChange} />
        ) : null}
        <button type="button" className={ROW} aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}>
          <span className="flex-1">Details</span>
          <ChevronDown aria-hidden="true" className={`h-4 w-4 text-ink/(--quiet-60) transition-transform ${detailsOpen ? "rotate-180" : ""}`} />
        </button>
        {detailsOpen ? <Details picture={shown} /> : null}
        <button type="button" className={ROW}
          // The feedback form takes the place of this menu; focus returns to the chip when it closes.
          onClick={() => openLayerById("report-picture", chip.current)}>
          <Flag aria-hidden="true" className="h-4 w-4 text-ink/(--quiet-60)" />
          Report this picture
        </button>
      </LayerPanel>
    </>);
}

type Generation = ReturnType<typeof useVerseGeneration>;

/** Paint another version in the chosen style, priced and gated exactly like the unpainted verse's paint button. */
function PaintAnother({ generation, onGetCredits }: { generation: Generation; onGetCredits: () => void }) {
  if (generation.isGenerating) {
    const percent = Math.round(generation.progress * 100);
    return (
      <div className="space-y-2 px-3 py-2.5">
        <p className="text-sm text-ink/85">Painting another picture…</p>
        <div role="progressbar" aria-label="Painting another picture" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1 overflow-hidden rounded-full bg-ink/15">
          <div className="h-full rounded-full bg-ink/80 motion-safe:transition-[width] motion-safe:duration-300" style={{ width: `${percent}%` }} />
        </div>
      </div>);
  }
  if (generation.error) {
    return (
      <div className="px-3 py-1.5">
        <p role="alert" className="pb-1 text-sm text-reader-alert">{generation.error}</p>
        <button type="button" className={`${ROW} -mx-3 w-[calc(100%+1.5rem)]`} onClick={() => generation.generate("picture_menu_retry")}>
          <RefreshCw aria-hidden="true" className="h-4 w-4 text-ink/(--quiet-60)" />
          Try again
        </button>
      </div>);
  }
  if (generation.priceNotice) {
    return (
      <div className="px-3 py-1.5">
        <p role="status" className="pb-1 text-sm text-ink/85">{generation.priceNotice}</p>
        <button type="button" className={`${ROW} -mx-3 w-[calc(100%+1.5rem)]`} onClick={() => generation.generate("picture_menu_paint")}>
          Paint at this price
        </button>
      </div>);
  }
  if (generation.pricingUnavailable) {
    return <p className="px-3 py-2.5 text-sm text-ink/(--quiet-55)">{generation.pricingUnavailable}</p>;
  }
  if (generation.canGenerate || generation.pricingPending) {
    const quote = generation.showCreditsCost ? generation.quote : null;
    return (
      <button type="button" className={ROW} disabled={generation.pricingPending} onClick={() => generation.generate("picture_menu_paint")}>
        <span className="max-[389px]:flex max-[389px]:flex-col">
          Paint another
          {quote ? (
            <span className="text-ink/(--quiet-55)">
              <span className={PRICE_SEPARATOR}>{" · "}</span>
              <span>{quotePhrase(quote)}</span>
            </span>
          ) : null}
        </span>
      </button>);
  }
  return (
    <button type="button" className={ROW} onClick={onGetCredits}>
      Get credits to paint another
    </button>);
}

function Details({ picture }: { picture: ChosenPicture }) {
  const size = picture.imageWidth && picture.imageHeight ? `${picture.imageWidth} × ${picture.imageHeight}` : null;
  const rows: Array<[string, string]> = [
    ["Style", artStyleLabel(picture.artStyle)], ["Date", formatDate(picture.createdAt)],
    ["Size", [size, picture.aspectRatio].filter(Boolean).join(" · ") || "Not recorded"],
    ["Model", imageModelDisplayName(picture.model)],
    ["Cost", typeof picture.creditsCost === "number" ? `${picture.creditsCost} ${picture.creditsCost === 1 ? "credit" : "credits"}` : "Not recorded"],
  ];
  return (
    <dl aria-label="Picture details" className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-3 pt-0.5 pb-2.5 text-sm">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-ink/(--quiet-50)">{term}</dt>
          <dd className="text-ink/85">{value}</dd>
        </div>
      ))}
    </dl>);
}
