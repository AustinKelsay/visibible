"use client";
import { usePathname } from "next/navigation";
import Head from "next/head";
import { useRouter } from "next/compat/router";
import { useEffect, useState, type ReactNode } from "react";
import { VerseAnalytics } from "@/components/verse-analytics";
import { BOOK_BY_SLUG } from "@/data/bible-structure";
import { TRANSLATIONS } from "@/lib/bible-api";
import { getPreviousChapter, getNextChapter, formatReference, getNavigationUrls, getNextVerse, verseLocationToId, verseToUrl } from "@/lib/navigation";
import { readableReference } from "@/lib/readable-reference";
import type { ReaderChapter } from "@/lib/reader-chapter";
import { ChapterCatalog } from "@/lib/chapter-catalog";
import { LocalVerses } from "./reader-navigation";
import { Spread } from "./spread";

function chapterCache(seed: ReaderChapter, adjacent: ReaderChapter | null) {
  const chapters = new Map([[`/${seed.slug}/${seed.chapter}`, seed]]);
  if (adjacent) chapters.set(`/${adjacent.slug}/${adjacent.chapter}`, adjacent);
  const pending = new Set<string>();
  return {
    lookup(path: string) {
      const split = path.lastIndexOf("/");
      const data = chapters.get(path.slice(0, split));
      const verse = Number(path.slice(split + 1));
      const row = data?.verses.find(item => item.verse === verse);
      return data && row ? { data, row } : null;
    },
    async preload(slug: string, chapter: number) {
      const key = `/${slug}/${chapter}`;
      if (chapters.has(key) || pending.has(key)) return;
      pending.add(key);
      try {
        const response = await fetch(`/api/reader?book=${slug}&chapter=${chapter}&translation=${seed.translation}`);
        if (!response.ok) return;
        const data: ReaderChapter | null = await response.json();
        if (data?.slug === slug && data.chapter === chapter && data.translation === seed.translation &&
            Array.isArray(data.verses) && data.named) chapters.set(key, data);
      } catch {
        // A missed preload leaves the normal server navigation in place.
      } finally {
        pending.delete(key);
      }
    },
  };
}

export function verseMetadata(reference: string, text?: string) {
  const title = readableReference(reference) + " - Visibible";
  const description = text ? text.slice(0, 155) + (text.length > 155 ? "..." : "") : `Read ${reference} with AI-powered insights and imagery`;
  return { title, description };
}

export function VerseHead({ title, description }: ReturnType<typeof verseMetadata>) {
  return <Head>
    <title>{title}</title>
    <meta name="description" content={description} />
    <meta property="og:title" content={title} /><meta property="og:description" content={description} />
    <meta property="og:type" content="article" /><meta property="og:site_name" content="Visibible" />
    <meta name="twitter:card" content="summary" /><meta name="twitter:title" content={title} />
    <meta name="twitter:description" content={description} />
    <link rel="icon" href="/icon.png" /><link rel="apple-touch-icon" href="/apple-icon.png" />
  </Head>;
}

function ChapterPricing({ children }: { children: ReactNode }) {
  const [catalog] = useState(() => new Map());
  return <ChapterCatalog.Provider value={catalog}>{children}</ChapterCatalog.Provider>;
}

export function ChapterReader({ seed, adjacent, initial }: {
  seed: ReaderChapter; adjacent: ReaderChapter | null; initial: number;
}) {
  const pathname = usePathname() ?? "";
  const [cache] = useState(() => chapterCache(seed, adjacent));
  const pages = useRouter();
  useEffect(() => {
    // The original server-rendered entry has no shallow flag. Older history
    // entries may also belong to a previous cache. Check the actual destination.
    pages?.beforePopState(({ as, options }) => {
      options.shallow = !!cache.lookup(new URL(as, window.location.href).pathname);
      return true;
    });
    return () => pages?.beforePopState(() => true);
  }, [pages, cache]);
  const local = cache.lookup(pathname);
  const data = local?.data ?? seed;
  const { slug, chapter, translation, verses, named } = data;
  const row = local?.row ?? seed.verses.find(item => item.verse === initial)!;
  const verse = row.verse;
  const book = BOOK_BY_SLUG[slug];
  // Imported Scripture is local. Only request external translations at a boundary or on explicit chapter selection.
  const ahead = translation === "web" || verse === book.chapters[chapter - 1];
  const behind = translation === "web" || verse === 1;
  const active = !!local;
  useEffect(() => {
    if (!active) return;
    for (const neighbor of [ahead && getNextChapter(book, chapter), behind && getPreviousChapter(book, chapter)]) {
      if (neighbor) void cache.preload(neighbor.book.slug, neighbor.chapter);
    }
  }, [cache, active, book, chapter, ahead, behind]);
  const location = { book, chapter, verse };
  const next = getNextVerse(location);
  const { prevUrl, nextUrl } = getNavigationUrls(location);
  const reference = formatReference(location);
  const path = verseToUrl(location);
  let from = verse;
  while (from > 0 && !named[from]) from--;
  return (
    <ChapterPricing key={slug + "/" + chapter}>
      <LocalVerses.Provider value={local ? cache : null}>
        <VerseHead {...verseMetadata(reference, row.text)} />
        <VerseAnalytics book={book.name} chapter={chapter} verse={verse} testament={book.testament} translation={translation} />
        <Spread verseId={verseLocationToId(location)} path={path} bookSlug={slug} bookName={book.name}
          chapter={chapter} verseNumber={verse} reference={reference} verseText={row.text} sourceNote={row.sourceNote}
          chapterText={verses} totalVerses={verses.length} translationName={TRANSLATIONS[translation].name}
          prevUrl={prevUrl ?? undefined} nextUrl={nextUrl ?? undefined} nextVerseId={next ? verseLocationToId(next) : undefined}
          setting={from ? { places: named[from], fromVerse: from === verse ? null : from } : null} />
      </LocalVerses.Provider>
    </ChapterPricing>
  );
}
