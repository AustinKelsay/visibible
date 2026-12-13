import { BibleApiLookupError, TRANSLATIONS, type Translation } from "@/lib/bible-api";
import { parseVerseUrl } from "@/lib/navigation";
import { readerChapter } from "@/lib/reader-chapter";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const location = parseVerseUrl(params.get("book") ?? "", params.get("chapter") ?? "", "1");
  const translation = params.get("translation") ?? "";
  if (!location || !Object.hasOwn(TRANSLATIONS, translation)) return new Response(null, { status: 400 });
  try {
    const data = await readerChapter(location, translation as Translation);
    return Response.json(data, data ? { headers: { "Cache-Control": "private, max-age=86400" } } : {});
  } catch (error) {
    if (!(error instanceof BibleApiLookupError)) throw error;
    return new Response(null, { status: 503 });
  }
}
