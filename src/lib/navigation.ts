import { BibleBook, BIBLE_BOOKS, BOOK_BY_SLUG, isValidLocation } from "@/data/bible-structure";

export interface VerseLocation { book: BibleBook; chapter: number; verse: number; }
export interface ChapterLocation { book: BibleBook; chapter: number; }

function adjacentChapter({ book, chapter }: ChapterLocation, step: -1 | 1): ChapterLocation | null {
  const number = chapter + step;
  if (number > 0 && number <= book.chapters.length) return { book, chapter: number };
  const adjacent = BIBLE_BOOKS[BIBLE_BOOKS.findIndex(b => b.id === book.id) + step];
  return adjacent ? { book: adjacent, chapter: step === 1 ? 1 : adjacent.chapters.length } : null;
}

function adjacentVerse(current: VerseLocation, step: -1 | 1): VerseLocation | null {
  const verse = current.verse + step;
  if (verse > 0 && verse <= current.book.chapters[current.chapter - 1]) return { ...current, verse };
  const next = adjacentChapter(current, step);
  if (!next) return null;
  return { ...next, verse: step === 1 ? 1 : next.book.chapters[next.chapter - 1] };
}

export const getNextVerse = (current: VerseLocation) => adjacentVerse(current, 1);
export const getPreviousVerse = (current: VerseLocation) => adjacentVerse(current, -1);
export const getNextChapter = (book: BibleBook, chapter: number) => adjacentChapter({ book, chapter }, 1);
export const getPreviousChapter = (book: BibleBook, chapter: number) => adjacentChapter({ book, chapter }, -1);

export function verseToUrl(location: VerseLocation): string { return `/${location.book.slug}/${location.chapter}/${location.verse}`; }

export function parseVerseUrl(bookSlug: string, chapter: string, verse: string): VerseLocation | null {
  const normalizedBookSlug = bookSlug.toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(BOOK_BY_SLUG, normalizedBookSlug)) return null;
  const book = BOOK_BY_SLUG[normalizedBookSlug];
  if (!/^\d+$/.test(chapter) || !/^\d+$/.test(verse)) return null;
  const chapterNum = Number(chapter);
  const verseNum = Number(verse);
  if (!isValidLocation(book, chapterNum, verseNum)) return null;
  return { book, chapter: chapterNum, verse: verseNum };
}

export function resolveBookSlug(bookInput: string): string | null {
  const normalized = bookInput.trim().toLowerCase();
  if (!normalized) return null;
  const bySlug = Object.prototype.hasOwnProperty.call(BOOK_BY_SLUG, normalized) ? BOOK_BY_SLUG[normalized] : undefined;
  if (bySlug) return bySlug.slug;
  const byName = BIBLE_BOOKS.find((book) => book.name.toLowerCase() === normalized);
  return byName?.slug ?? null;
}

export function parseVerseLocation(bookInput: string, chapter: string | number, verse: string | number): VerseLocation | null {
  const bookSlug = resolveBookSlug(bookInput);
  if (!bookSlug) return null;
  return parseVerseUrl(bookSlug, String(chapter), String(verse));
}

export function getNavigationUrls(location: VerseLocation): { prevUrl: string | null; nextUrl: string | null; } {
  const prev = getPreviousVerse(location);
  const next = getNextVerse(location);
  return { prevUrl: prev ? verseToUrl(prev) : null, nextUrl: next ? verseToUrl(next) : null };
}

export function formatReference(location: VerseLocation): string {
  return `${location.book.name} ${location.chapter}:${location.verse}`;
}

export function getNextNVerses(current: VerseLocation, count: number): VerseLocation[] {
  const verses: VerseLocation[] = [];
  let cursor: VerseLocation | null = current;
  for (let i = 0; i < count; i++) {
    if (!cursor) break;
    cursor = getNextVerse(cursor);
    if (!cursor) break;
    verses.push(cursor);
  }
  return verses;
}

export function getVersesInChapterRange(bookSlug: string, startChapter: number, endChapter: number, startVerse?: number
): VerseLocation[] {
  const normalizedBookSlug = bookSlug.toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(BOOK_BY_SLUG, normalizedBookSlug)) return [];
  const book = BOOK_BY_SLUG[normalizedBookSlug];
  const verses: VerseLocation[] = [];
  const clampedStartChapter = Math.max(1, startChapter);
  for (let ch = clampedStartChapter; ch <= Math.min(endChapter, book.chapters.length); ch++) {
    const versesInChapter = book.chapters[ch - 1];
    const firstVerse = ch === clampedStartChapter && startVerse != null ? Math.max(1, startVerse + 1) : 1;
    for (let v = firstVerse; v <= versesInChapter; v++) {
      verses.push({ book, chapter: ch, verse: v });
    }
  }
  return verses;
}

export function getAllVersesInBook(bookSlug: string): VerseLocation[] { return getVersesInChapterRange(bookSlug, 1, Infinity); }

/** Build a verse ID string from a location (e.g., "genesis-1-1"). */
export function verseLocationToId(location: VerseLocation): string {
  return `${location.book.slug}-${location.chapter}-${location.verse}`;
}
