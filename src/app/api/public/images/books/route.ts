import { BIBLE_BOOKS } from "@/data/bible-structure";
import { buildPublicBookChaptersUrl, imageRequest, queryPublicBooksWithImages } from "@/lib/public-image-api";
export { imageOptions as OPTIONS } from "@/lib/public-image-api";

export async function GET(request: Request) {
  const api = imageRequest(request, "/api/public/images/books", "public-images-discovery", "public_books");
  return api.read(async (convex, serverSecret, filter) => {
    const booksWithImages = new Set<string>(await queryPublicBooksWithImages(convex, serverSecret, filter));
    const books = BIBLE_BOOKS.filter((book) => booksWithImages.has(book.slug)).map((book) => ({
        book: book.slug, name: book.name, testament: book.testament, href: buildPublicBookChaptersUrl(request, book.slug),
      }));
    return { books };
  });
}
