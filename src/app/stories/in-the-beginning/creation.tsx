"use client";
import { CREATION_PATH } from "@/lib/creation-story";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ArrowRight, BookOpen, ChevronLeft, ChevronRight, Share2, Sun } from "lucide-react";
import { usePageSwipe } from "@/components/use-page-swipe";
import { trackStory } from "@/lib/analytics";
import styles from "@/app/stories/in-the-beginning/creation.module.css";

const storageKey = "visibible:in-the-beginning";
function bookmark() {
  try { return Number(localStorage.getItem(storageKey)); } catch { return 0; }
}

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}

function ShareStory() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3500);
    return () => clearTimeout(timer);
  }, [message]);

  async function share() {
    const url = window.location.origin + CREATION_PATH;
    try {
      if (navigator.share) await navigator.share({ title: "In the Beginning · Visibible", url });
      else {
        await navigator.clipboard.writeText(url);
        setMessage("Link copied");
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) setMessage("Copy the address from your browser");
      return;
    }
    trackStory({ story: "in-the-beginning", action: "share" });
  }

  return (
    <button className={styles.share} onClick={share} aria-label="Share story">
      <Share2 size={16} /> Share
      {message && <span role="status">{message}</span>}
    </button>
  );
}

type StoryVerse = { reference: string; href: string; text: string; image: string };

// In portrait the sky needs both lights in frame. Later scenes put the birds,
// herds and people on opposite sides of the landscape.
function framing(verse: number) {
  if (verse >= 14 && verse <= 19) return styles.sky;
  if ([20, 22, 27, 28, 29].includes(verse)) return styles.right;
  if ([21, 24, 25, 26, 30].includes(verse)) return styles.left;
  return "";
}

export function Creation({ verses, translation, fallback }: { verses: StoryVerse[]; translation: string; fallback: boolean }) {
  const words = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLElement>(null);
  const moved = useRef(false);
  // The cover and closing page bookend the one-based verse positions.
  const [position, setPosition] = useState(0);
  const [loaded, setLoaded] = useState<number | null>(null);
  const saved = useSyncExternalStore(subscribe, bookmark, () => 0);
  const current = verses[position - 1];
  const done = position > verses.length;
  const resume = !done && Number.isInteger(saved) && saved > 0 && saved <= verses.length;
  const last = position === verses.length;
  const painting = done ? verses.length : position;
  const imageAt = (n: number) => verses[n - 1]?.image ?? "/paintings/genesis-2-1.webp";
  const image = imageAt(painting);

  useEffect(() => {
    if (moved.current && document.activeElement === document.body) {
      (words.current ?? cover.current)?.focus({ preventScroll: true });
    }
  }, [position]);

  function turn(to: number, resuming = false) {
    moved.current = true;
    setPosition(to);
    if (to === 0) return;
    const finish = to > verses.length;
    try { localStorage.setItem(storageKey, String(finish ? 0 : to)); } catch { /* Reading works without storage. */ }
    if (finish || !current) {
      trackStory({ story: "in-the-beginning", action: finish ? "finish" : resuming ? "resume" : "start" });
    }
  }

  const swipe = usePageSwipe(direction => turn(position + (direction === "next" ? 1 : -1)), !current);
  useEffect(() => {
    if (!current) return;
    function key(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      if (event.key === "Escape") turn(0);
      else if (event.key === "ArrowLeft") turn(position - 1);
      else if (event.key === "ArrowRight") turn(position + 1);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return (
    <main {...swipe} className={`reader-dark ${styles.story}`} data-reading={!!current}>
      {/* Keep the last decoded painting mounted underneath, even through several quick turns. */}
      <Image key={image} src={image} alt="" fill preload unoptimized className={`${styles.art} ${framing(painting)}`}
        onLoad={event => setLoaded(event.currentTarget.naturalWidth ? painting : null)}
        onErrorCapture={() => setLoaded(null)} />
      {loaded !== null && imageAt(loaded) !== image && (
        <Image key={imageAt(loaded)} src={imageAt(loaded)} alt="" fill unoptimized
          className={`${styles.art} ${styles.previous} ${framing(loaded)}`} />
      )}
      {current && !last && <link rel="prefetch" as="image" href={verses[position].image} />}
      <header className={styles.header}>
        {current ? <button onClick={() => turn(0)}><ArrowLeft size={18} /> In the Beginning</button>
          : <Link prefetch={false} href="/genesis/1/1"><BookOpen size={22} strokeWidth={1.5} /> Visibible</Link>}
        <ShareStory />
      </header>
      {current ? (
        <section className={styles.reading}>
          <div aria-live="polite" aria-atomic="true" className="min-h-0">
            <div key={current.reference} ref={words} className={styles.words} tabIndex={0}>
              <Link prefetch={false} className={styles.label} href={current.href}>{current.reference} · {translation} <BookOpen size={15} /></Link>
              <p>{current.text}</p>
            </div>
          </div>
          <nav className={styles.turns} aria-label="Story navigation">
            <button aria-label={position === 1 ? "Story cover" : "Previous verse"} onClick={() => turn(position - 1)}><ChevronLeft /></button>
            <span>{position} / {verses.length}</span>
            <button aria-label={last ? "Finish story" : "Next verse"} onClick={() => turn(position + 1)}>
              {last && "Finish story"}<ChevronRight />
            </button>
          </nav>
        </section>
      ) : (
        <section ref={cover} tabIndex={-1} aria-label={done ? "Story complete" : "In the Beginning"} className={styles.cover}>
          <div className={styles.label}><Sun size={22} strokeWidth={1.4} /> {done ? "Story complete" : "Illustrated Scripture"}</div>
          <h1>In the <br /><em>Beginning</em></h1>
          <p>{done ? "You’ve read the seven days of creation." : "From the first light over the waters to the stillness of the seventh day."}</p>
          <div className={styles.details}>Genesis 1:1–2:3 · {verses.length} paintings · 5 min{resume && ` · Verse ${saved}`}</div>
          {fallback && <small>Selected translation unavailable. This story uses the World English Bible. The full reader keeps your selection.</small>}
          <div className={styles.actions}>
            <button className={styles.primary} onClick={() => turn(resume ? saved : 1, resume)}>
              {done ? "Read again" : resume ? "Resume reading" : "Begin reading"} <ArrowRight size={18} /></button>
            {resume && <button onClick={() => turn(1)}>Start over</button>}
            {done && <Link prefetch={false} href="/genesis/2/4">Continue to Genesis 2:4</Link>}
          </div>
        </section>
      )}
    </main>
  );
}
