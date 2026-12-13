import type { Translation } from "./bible-api";
import type { ChapterLocation } from "./navigation";
import { readChapter } from "./scripture";
import { chapterPlaces } from "./verse-setting";

// Direct visits and turns share exactly the same text, notes and place data.
export async function readerChapter({ book, chapter }: ChapterLocation, translation: Translation) {
  const data = await readChapter(book.slug, chapter, translation);
  return data && {
    slug: book.slug, chapter, translation, named: chapterPlaces(book.id, chapter),
    verses: data.verses.map(({ verse, text, sourceNote }) => sourceNote ? { verse, text, sourceNote } : { verse, text }),
  };
}

export type ReaderChapter = NonNullable<Awaited<ReturnType<typeof readerChapter>>>;
