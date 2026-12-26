import type { Metadata } from "next";
import { cookies } from "next/headers";
import { TRANSLATIONS, type Translation } from "@/lib/bible-api";
import { TRANSLATION_COOKIE } from "@/lib/reader-cookies";
import { readChapter } from "@/lib/scripture";
import { BOOK_BY_SLUG } from "@/data/bible-structure";
import { formatReference, verseToUrl } from "@/lib/navigation";
import { Creation } from "@/app/stories/in-the-beginning/creation";

const title = "In the Beginning · Visibible";
const description = "Read the seven days of creation in 34 paintings, from the first light to the seventh day of rest. Genesis 1:1–2:3.";
const image = "https://visibible.com/stories/creation.jpg";
export const metadata: Metadata = {
  title, description,
  openGraph: { title, description, images: [{ url: image, width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

async function creationVerses(translation: Translation) {
  const chapters = await Promise.all([1, 2].map(chapter => readChapter("genesis", chapter, translation)));
  return chapters.flatMap((chapter, index) => Array.from({ length: index === 0 ? 31 : 3 }, (_, i) => {
    const verse = i + 1;
    const text = chapter?.verses.find(row => row.verse === verse)?.text;
    if (!text?.trim()) throw new Error("Incomplete Genesis reading");
    const folder = index === 1 && verse > 1 ? "stories" : "paintings";
    const location = { book: BOOK_BY_SLUG.genesis, chapter: index + 1, verse };
    return {
      reference: formatReference(location), href: verseToUrl(location), text,
      image: `/${folder}/genesis-${location.chapter}-${verse}.webp`,
    };
  }));
}

export default async function CreationPage() {
  const code = (await cookies()).get(TRANSLATION_COOKIE)?.value;
  const translation = code && Object.hasOwn(TRANSLATIONS, code) ? code as Translation : "web";
  const selected = translation === "web" ? null : await creationVerses(translation).catch(() => null);
  return <Creation verses={selected ?? await creationVerses("web")}
    translation={TRANSLATIONS[selected ? translation : "web"].code} fallback={!selected && translation !== "web"} />;
}
