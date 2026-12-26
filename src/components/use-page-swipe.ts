"use client";
import { useRef, type TouchEvent } from "react";

/** How far a finger must travel sideways to turn the page. */
const SWIPE_DISTANCE_PX = 56;
/** Movement before a touch counts as a direction; the first direction past it decides scroll or swipe. */
const DECIDE_AFTER_PX = 10;
type Gesture = { x: number; y: number; axis: "undecided" | "horizontal" | "vertical" | "cancelled" };

export function usePageSwipe(onSwipe: (direction: "prev" | "next") => void, blocked = false) {
  const gesture = useRef<Gesture | null>(null);
  return {
    onTouchStart(event: TouchEvent) {
      const point = event.touches[0];
      if (blocked || event.touches.length !== 1 || !point || startsOwnGesture(event.target)) {
        gesture.current = null;
        return;
      }
      gesture.current = { x: point.clientX, y: point.clientY, axis: "undecided" };
    },
    onTouchMove(event: TouchEvent) {
      const current = gesture.current;
      const point = event.touches[0];
      if (!current || !point) return;
      if (event.touches.length !== 1) {
        current.axis = "cancelled";
        return;
      }
      if (current.axis !== "undecided") return;
      const dx = Math.abs(point.clientX - current.x);
      const dy = Math.abs(point.clientY - current.y);
      if (Math.max(dx, dy) < DECIDE_AFTER_PX) return;
      current.axis = dx > dy ? "horizontal" : "vertical";
    },
    onTouchEnd(event: TouchEvent) {
      const current = gesture.current;
      gesture.current = null;
      const point = event.changedTouches[0];
      if (blocked || !current || !point || current.axis !== "horizontal" || event.touches.length > 0) return;
      const dx = point.clientX - current.x;
      const dy = point.clientY - current.y;
      if (Math.abs(dx) < SWIPE_DISTANCE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      const direction = dx < 0 ? "next" : "prev";
      onSwipe(direction);
    },
    onTouchCancel() {
      gesture.current = null;
    },
  };
}

/** Whether a touch starts where the gesture is the element's own: a text field, or a row that scrolls sideways. */
function startsOwnGesture(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(`input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [data-scrolls-sideways]`));
}
