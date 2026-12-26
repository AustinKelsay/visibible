"use client";
import { usePageSwipe } from "@/components/use-page-swipe";
export { SWIPE_DISTANCE_PX } from "@/components/use-page-swipe";
import { useReaderRouter } from "./reader-navigation";
import { useLayers } from "@/components/spread/layers";
import type { TrackPageTurn } from "@/components/spread/page-turn";

interface SwipeTurnOptions { prevUrl?: string; nextUrl?: string; onTurn: TrackPageTurn; }
// Turns the page with a one-finger horizontal swipe on the spread: leftward for the next verse, rightward for the previous
// one. A touch that first moves up or down is a scroll and never turns the page, so a long verse still scrolls.
export function useSwipeTurn({ prevUrl, nextUrl, onTurn }: SwipeTurnOptions) {
  const router = useReaderRouter();
  const { openLayer } = useLayers();
  return usePageSwipe(direction => {
    const targetUrl = direction === "next" ? nextUrl : prevUrl;
    if (!targetUrl) return;
    onTurn(direction, "swipe");
    router.push(targetUrl);
  }, openLayer !== null && openLayer !== "whole-picture");
}
