import {
  getPublicVerseLocation, buildPublicVersePayload, buildPublicImageRecord, imageRequest, queryPublicVerseLatestImage,
} from "@/lib/public-image-api";
export { imageOptions as OPTIONS } from "@/lib/public-image-api";
interface VerseRouteProps { params: Promise<{ book: string; chapter: string; verse: string }>; }

export async function GET(request: Request, { params }: VerseRouteProps) {
  const api = imageRequest(request, "/api/public/images/verses/[book]/[chapter]/[verse]", "public-images-verse", "public_verse_latest_image");
  const { book, chapter, verse } = await params;
  const location = getPublicVerseLocation(book, chapter, verse);
  if (!location) return api.read("Unknown verse.");
  return api.read(async (convex, serverSecret, filter) => {
    const verseId = `${location.book.slug}-${location.chapter}-${location.verse}`;
    const latestImage = await queryPublicVerseLatestImage(convex, serverSecret, verseId, filter);
    if (!latestImage) {
      const style = filter.artStyle ? filter.artStyle + " " : "";
      return api.notFound(`No saved ${style}image exists for that verse yet.`);
    }
    const versePayload = buildPublicVersePayload(request, location);
    return { verse: versePayload, image: buildPublicImageRecord(latestImage, versePayload.pageUrl) };
  });
}
