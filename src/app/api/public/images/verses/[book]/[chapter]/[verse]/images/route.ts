import {
  buildPublicImageRecord, buildPublicVersePayload, getPublicVerseLocation, imageRequest, publicImageHistoryQuerySchema,
  queryPublicVerseImagesPaginated,
} from "@/lib/public-image-api";
export { imageOptions as OPTIONS } from "@/lib/public-image-api";
interface VerseImagesRouteProps { params: Promise<{ book: string; chapter: string; verse: string }>; }

export async function GET(request: Request, { params }: VerseImagesRouteProps) {
  const api = imageRequest(request, "/api/public/images/verses/[book]/[chapter]/[verse]/images", "public-images-history", "public_verse_history");
  const { book, chapter, verse } = await params;
  const location = getPublicVerseLocation(book, chapter, verse);
  if (!location) return api.notFound("Unknown verse.");
  const search = new URL(request.url).searchParams;
  const query = publicImageHistoryQuerySchema.safeParse({
    limit: search.get("limit") ?? undefined, cursor: search.get("cursor") ?? undefined,
  });
  if (!query.success) return api.badRequest(query.error.issues[0]?.message || "Invalid query parameters.");
  return api.read(async (convex, serverSecret, filter) => {
    const verseId = `${location.book.slug}-${location.chapter}-${location.verse}`;
    const result = await queryPublicVerseImagesPaginated(
      convex, serverSecret, verseId, query.data.cursor ?? null, query.data.limit,
      filter);
    const versePayload = buildPublicVersePayload(request, location);
    return {
      verse: versePayload,
      images: result.page.map((image) => buildPublicImageRecord(image, versePayload.pageUrl)),
      pageInfo: { nextCursor: result.isDone ? null : result.continueCursor, hasMore: !result.isDone },
    };
  });
}
