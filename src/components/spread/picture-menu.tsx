"use client";
import { useRef, useState, type SyntheticEvent } from "react";
import { LazyBoundary, resettableLazy } from "@/components/lazy-boundary";
import { useQuery } from "convex/react";
import { Images, Loader2 } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useLayer } from "./layers";
import type { ChosenPicture } from "./chosen-picture";
import { useSession } from "@/context/session-context";
import { artStyleLabel } from "@/lib/art-styles";
import { trackPictureMenuOpened } from "@/lib/analytics";
import { activeVideoJob } from "@/lib/video-generation";

const PictureMenuLayer = resettableLazy(() => import("./picture-menu-layer"));
export interface PictureMenuProps {
  verseId: string; reference: string; pictures: readonly ChosenPicture[]; shown: ChosenPicture; chipHidden?: boolean;
  besidePlay?: boolean;
}

/** A tap on the chip or inside its menu is not a tap on the picture (which opens the whole-picture view). */
const keepOffPicture = (event: SyntheticEvent) => event.stopPropagation();

/** The picture menu (#441): a small chip on a painted verse's picture, and the layer it opens. */
export function PictureMenu({ verseId, reference, pictures, shown, chipHidden = false, besidePlay = false }: PictureMenuProps) {
  const layer = useLayer("picture");
  const { sid, tier, credits } = useSession();
  // The reader's video jobs, so a video still being made of this verse shows on the chip, after a reload too.
  const myJobs = useQuery(api.verseVideos.getMyJobs, sid ? {} : "skip");
  const [makingFromMenu, setMakingFromMenu] = useState(false);
  const makingVideo = makingFromMenu || activeVideoJob(myJobs)?.verseId === verseId;
  // Painting and its price are read only once the reader has opened the menu on this verse, then kept, so a painting
  // carries on after the menu is closed.
  const [engaged, setEngaged] = useState(false);
  const [painting, setPainting] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  if (layer.isOpen && !engaged) setEngaged(true);
  const index = pictures.findIndex((picture) => picture.id === shown.id);
  const label = index >= 0 && pictures.length > 1
    ? `${artStyleLabel(shown.artStyle)} · ${index + 1} of ${pictures.length}`
    : artStyleLabel(shown.artStyle);
  return (
    <div className="contents" onClick={keepOffPicture}>
      <button ref={chip} type="button"
        aria-label={`Picture menu, ${label}${painting ? ", painting another" : ""}${makingVideo ? ", making a video" : ""}`}
        aria-haspopup="dialog" aria-expanded={layer.isOpen} data-fades
        onClick={(event) => {
          if (!layer.isOpen) trackPictureMenuOpened({ pictureCount: pictures.length, tier, hasCredits: credits > 0 });
          layer.toggle(event.currentTarget);
        }}
        className={`liquid-glass spread-dock absolute bottom-3 left-3 z-20 ${chipHidden ? "hidden" : "flex"} min-h-9 min-w-0 ${besidePlay ? "max-md:max-w-[calc(100%-9.5rem)]" : ""} items-center gap-2 rounded-full px-3 text-[13px] font-medium text-ink/90 transition-colors duration-[var(--motion-fast)] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink md:bottom-24 md:left-5 md:min-h-11 md:px-4 md:text-sm xl:bottom-8 short:bottom-[4.75rem] xl:short:bottom-3`}
      >
        {painting || makingVideo ? (<Loader2 aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" />) : (<Images aria-hidden="true" className="h-3.5 w-3.5 text-ink/70" />)}
        {/* On a phone a long label gives way to Play at the other corner; the button's name keeps it whole. */}
        <span className="truncate">{label}</span>
      </button>
      {engaged ? (
        <LazyBoundary label="Picture menu" visible={layer.isOpen} onRetry={PictureMenuLayer.reset} onClose={layer.close}>
          <PictureMenuLayer verseId={verseId} reference={reference} pictures={pictures} shown={shown} chip={chip} myJobs={myJobs} onPaintingChange={setPainting} onMakingVideoChange={setMakingFromMenu} />
        </LazyBoundary>
      ) : null}
    </div>);
}
