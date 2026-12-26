"use client";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ArrowRight, BookOpen, ChevronLeft, ChevronRight, Share2, Sun } from "lucide-react";
import { usePageSwipe } from "@/components/use-page-swipe";
import { trackStory } from "@/lib/analytics";
import styles from "./creation.module.css";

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
    const url = window.location.origin + "/stories/in-the-beginning";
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

type Page = { chapter: number; verse: number; text: string; image: string };

export function Creation({ verses, translation, fallback }: { verses: Page[]; translation: string; fallback: boolean }) {
  const [position, setPosition] = useState(0);
  const saved = useSyncExternalStore(subscribe, bookmark, () => 0);
  const current = verses[position - 1];
  const done = position > verses.length;
  const resume = !done && Number.isInteger(saved) && saved > 1 && saved <= verses.length;
  const last = position === verses.length;
  const image = current?.image ?? (done ? verses.at(-1)!.image : "/paintings/genesis-2-1.webp");
  const reference = current && `Genesis ${current.chapter}:${current.verse}`;
  function turn(to: number) {
    setPosition(to);
    if (to === 0) return;
    const finish = to > verses.length;
    try { localStorage.setItem(storageKey, String(finish ? 0 : to)); } catch { /* Reading works without storage. */ }
    if (finish || !current) {
      trackStory({ story: "in-the-beginning", action: finish ? "finish" : to === 1 ? "start" : "resume" });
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
    <main {...swipe} className={styles.story} data-reading={!!current}>
      <Image key={image} src={image} alt="" fill priority unoptimized className={styles.art} />
      {current && !last && <link rel="prefetch" as="image" href={verses[position].image} />}
      <header className={styles.header}>
        {current ? <button onClick={() => turn(0)}><ArrowLeft size={18} /> In the Beginning</button>
          : <Link prefetch={false} href="/genesis/1/1"><BookOpen size={22} strokeWidth={1.5} /> Visibible</Link>}
        <ShareStory />
      </header>
      {current ? (
        <section className={styles.reading}>
          <div aria-live="polite" aria-atomic="true" className="min-h-0">
            <div key={reference} className={styles.words} tabIndex={0}>
              <Link prefetch={false} className={styles.label} href={`/genesis/${current.chapter}/${current.verse}`}>{reference} · {translation} <BookOpen size={15} /></Link>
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
        <section className={styles.cover}>
          <div className={styles.label}><Sun size={22} strokeWidth={1.4} /> {done ? "Story complete" : "Illustrated Scripture"}</div>
          <h1>In the <br /><em>Beginning</em></h1>
          <p>{done ? "You’ve read the seven days of creation." : "From the first light over the waters to the stillness of the seventh day."}</p>
          <div className={styles.details}>Genesis 1:1–2:3 · {resume ? `Verse ${saved} of 34` : "34 paintings · 5 min"}</div>
          {fallback && <small>Selected translation unavailable. Reading the World English Bible.</small>}
          <div className={styles.actions}>
            <button className={styles.primary} onClick={() => turn(resume ? saved : 1)}>
              {done ? "Read again" : resume ? "Resume reading" : "Begin reading"} <ArrowRight size={18} /></button>
            {resume && <button onClick={() => turn(1)}>Start over</button>}
            {done && <Link prefetch={false} href="/genesis/2/4">Continue to Genesis 2:4</Link>}
          </div>
        </section>
      )}
    </main>
  );
}
