import { buildPublicChapterUrlTemplate, getPublicBook, imageRequest, queryPublicChaptersWithImages } from "@/lib/public-image-api";
export { imageOptions as OPTIONS } from "@/lib/public-image-api";
interface ChaptersRouteProps { params: Promise<{ book: string }>; }

export async function GET(request: Request, { params }: ChaptersRouteProps) {
  const api = imageRequest(request, "/api/public/images/books/[book]/chapters", "public-images-discovery", "public_book_chapters");
  const { book: bookSlug } = await params;
  const book = getPublicBook(bookSlug);
  if (!book) return api.notFound("Unknown book.");
  return api.read(async (convex, serverSecret, filter) => {
    const chapters = await queryPublicChaptersWithImages(convex, serverSecret, book.slug, book.chapters.length, filter);
    return { book: book.slug, name: book.name, chapters, hrefTemplate: buildPublicChapterUrlTemplate(request, book.slug) };
  });
}
