import { SiteHeader } from "@/components/site-header";
import { PassageUnavailable } from "@/components/passage-unavailable";
import { ChapterReader, VerseHead, verseMetadata } from "@/components/spread/chapter-reader";
import { BibleApiLookupError, DEFAULT_TRANSLATION, TRANSLATIONS, type Translation } from "@/lib/bible-api";
import { readerChapter, type ReaderChapter } from "@/lib/reader-chapter";
import { TRANSLATION_COOKIE } from "@/lib/reader-cookies";
import { parseVerseUrl, formatReference, getPreviousChapter, getNextChapter } from "@/lib/navigation";
import { readableReference } from "@/lib/readable-reference";

type Address = { book: string; chapter: string; verse: string };
type Props = {
  reference: string; translation: Translation; title: string; description: string;
  chapterData: ReaderChapter | null; adjacent: ReaderChapter | null;
  initial: number; retryable: boolean; analytics: boolean;
};

export async function getServerSideProps({ params, req }: { params?: Address; req: { cookies: Partial<Record<string, string>> } }) {
  const location = params && parseVerseUrl(params.book, params.chapter, params.verse);
  if (!location) return { notFound: true as const };
  const { verse, book, chapter } = location;
  const code = req.cookies[TRANSLATION_COOKIE];
  const translation = code && Object.hasOwn(TRANSLATIONS, code) ? code as Translation : DEFAULT_TRANSLATION;
  const reference = readableReference(formatReference(location));
  let data;
  let retryable = false;
  try {
    data = await readerChapter(location, translation);
  } catch (error) {
    if (!(error instanceof BibleApiLookupError)) throw error;
    retryable = error.retryable;
  }
  const row = data?.verses.find(v => v.verse === verse);
  // A direct arrival at a chapter edge can turn immediately, even before a
  // preload finishes. Only the imported edition is already on this server.
  let adjacent = null;
  if (row && translation === "web") {
    const neighbor = verse === 1 ? getPreviousChapter(book, chapter)
      : verse === book.chapters[chapter - 1] ? getNextChapter(book, chapter) : null;
    if (neighbor) adjacent = await readerChapter(neighbor, translation);
  }
  return { props: {
    reference, translation, initial: verse, adjacent, chapterData: row && data ? data : null, retryable, ...verseMetadata(reference, row?.text),
    analytics: process.env.VERCEL_ENV === "preview" || process.env.VERCEL_ENV === "production",
  } satisfies Props };
}

export default function VersePage({ title, description, chapterData, adjacent, initial, reference, translation, retryable }: Props) {
  if (chapterData) return <ChapterReader key={translation + "/" + chapterData.slug + "/" + chapterData.chapter} seed={chapterData} adjacent={adjacent} initial={initial} />;
  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)]">
      <VerseHead title={title} description={description} />
      <SiteHeader />
      <PassageUnavailable reference={reference} translation={translation} retryable={retryable} />
    </div>
  );
}
