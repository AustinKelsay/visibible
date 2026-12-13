import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { BIBLE_BOOKS } from "@/data/bible-structure";
import { getPreviousVerse, getNextVerse, parseVerseUrl, type VerseLocation } from "@/lib/navigation";
import { readChapter } from "@/lib/scripture";
import { bundledPicture } from "@/lib/paintings";
import checksums from "../../../docs/baseline/checksums.json";
import images from "../../../docs/baseline/edition.json";

it("walks the whole WEB edition both ways, preserving notes and each public painting", async () => {
  const text: string[] = [];
  const notes: string[] = [];
  const pictures: string[] = [];
  let previous: VerseLocation | null = null;
  const address = (v: VerseLocation | null) => v && [v.book.slug, v.chapter, v.verse].join("-");
  for (const book of BIBLE_BOOKS) {
    for (let chapter = 1; chapter <= book.chapters.length; chapter++) {
      const data = await readChapter(book.slug, chapter, "web");
      expect(data?.verses).toHaveLength(book.chapters[chapter - 1]);
      for (const verse of data!.verses) {
        const current = parseVerseUrl(book.slug, String(chapter), String(verse.verse))!;
        const id = address(current)!;
        if (address(getPreviousVerse(current)) !== address(previous) ||
            (previous && address(getNextVerse(previous)) !== id)) throw Error("Broken turn at " + id);
        previous = current;
        text.push(verse.text);
        if (verse.sourceNote) notes.push(id);
        const picture = bundledPicture(id);
        if (!picture) continue;
        pictures.push(book.name + " " + chapter + ":" + verse.verse);
        const digest = (url: string) => createHash("sha256").update(readFileSync("public" + url)).digest("hex");
        expect(images[id as keyof typeof images]).toEqual([digest(picture.imageUrl), digest(picture.thumbnailUrl)]);
      }
    }
  }
  expect(getNextVerse(previous!)).toBeNull();
  expect(text).toHaveLength(31102);
  expect(createHash("sha256").update(JSON.stringify(text)).digest("hex")).toBe("8290aa8ad74075edce675cb4461927323aef70c770feb429dd519e7ac6b0e747");
  expect(notes).toHaveLength(4);
  expect(pictures).toEqual(checksums.map(([reference]) => reference));
  expect(pictures).toHaveLength(88);
});
