import { PUBLIC_ART_STYLE_IDS, imageRequest, queryPublicApiIndex } from "@/lib/public-image-api";
export { imageOptions as OPTIONS } from "@/lib/public-image-api";

export async function GET(request: Request) {
  const api = imageRequest(request, "/api/public/images", "public-images-discovery", "public_api_index");
  return api.read(async (convex, serverSecret) => {
    const index = await queryPublicApiIndex(convex, serverSecret);
    return {
      version: "v1", name: "Visibible Public Image API",
      description: "Read-only public access to already-generated verse images.",
      booksWithImagesCount: index.booksWithImagesCount,
      capabilities: {
        books: true, chapters: true, verseLatest: true, verseHistory: true, chapterLatestPerVerse: true,
        styleFilter: true,
      },
      artStyles: PUBLIC_ART_STYLE_IDS,
      links: {
        books: `${new URL(request.url).origin}/api/public/images/books`,
        verseTemplate:
          `${new URL(request.url).origin}/api/public/images/verses/{book}/{chapter}/{verse}`,
        verseHistoryTemplate:
          `${new URL(request.url).origin}/api/public/images/verses/{book}/{chapter}/{verse}/images`,
        chapterTemplate:
          `${new URL(request.url).origin}/api/public/images/chapters/{book}/{chapter}`,
      },
    };
  });
}
