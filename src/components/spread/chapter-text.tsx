"use client";
import { ReaderLink as Link } from "./reader-navigation";
import { useLayoutEffect, useRef } from "react";
import { noteTurnAway, opensElsewhere } from "@/components/spread/page-turn";

export type ChapterContext = { path?: string; chapterText?: readonly { verse: number; text: string }[]; };

export function ChapterText({ path, chapterText }: ChapterContext) {
  const scroll = useRef<HTMLElement>(null);
  const current = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    const box = scroll.current;
    const line = current.current;
    if (!box || !line) return;
    const center = () => {
      box.scrollTop = line.offsetTop - Math.max(0, (box.clientHeight - line.offsetHeight) / 2);
    };
    center();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(center);
    observer.observe(box);
    observer.observe(box.firstElementChild!);
    return () => observer.disconnect();
  }, [path, chapterText]);
  if (!path || !chapterText?.length) return null;
  const prefix = path.slice(0, path.lastIndexOf("/") + 1);
  return (
    <nav aria-label="Chapter text" ref={scroll} className="chapter-text">
      <div>
        {chapterText.map(({ verse, text }) => {
          const href = prefix + verse;
          const active = href === path;
          return (
            <Link key={verse} href={href} prefetch={false} aria-current={active ? "page" : undefined}
              ref={active ? current : undefined} onClick={event => {
                if (!active && !opensElsewhere(event)) noteTurnAway();
              }}>
              <sup>{verse}</sup><span>{text}</span>
            </Link>);
        })}
      </div>
    </nav>);
}
