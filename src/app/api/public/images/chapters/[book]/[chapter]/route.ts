import {
  buildPublicImageRecord, buildPublicVersePayload, getPublicChapterLocation, imageRequest, queryPublicChapterLatestImages,
} from "@/lib/public-image-api";
export { imageOptions as OPTIONS } from "@/lib/public-image-api";
interface ChapterRouteProps { params: Promise<{ book: string; chapter: string }>; }

export async function GET(request: Request, { params }: ChapterRouteProps) {
  const api = imageRequest(request, "/api/public/images/chapters/[book]/[chapter]", "public-images-chapter", "public_chapter_latest_images");
  const { book: bookSlug, chapter: chapterValue } = await params;
  const location = getPublicChapterLocation(bookSlug, chapterValue);
  if (!location) return api.notFound("Unknown chapter.");
  return api.read(async (convex, serverSecret, filter) => {
    const verseIds = Array.from({ length: location.book.chapters[location.chapter - 1] }, (_, index) =>
      `${location.book.slug}-${location.chapter}-${index + 1}`);
    const chapterImages = await queryPublicChapterLatestImages(convex, serverSecret, verseIds, filter);
    const byVerseId = new Map(chapterImages.map((entry) => [entry.verseId, entry.image]));
    const verses = verseIds.flatMap((verseId, index) => {
      const image = byVerseId.get(verseId);
      if (!image) return [];
      const verse = index + 1;
      const { reference, pageUrl, historyUrl } = buildPublicVersePayload(request, { ...location, verse });
      return [{ verse, reference, pageUrl, historyUrl, image: buildPublicImageRecord(image, pageUrl) }];
    });
    return {
      book: location.book.slug, bookName: location.book.name, chapter: location.chapter,
      referencePrefix: `${location.book.name} ${location.chapter}`, verses,
    };
  });
}
