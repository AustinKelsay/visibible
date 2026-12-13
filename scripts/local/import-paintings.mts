import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import { BOOK_BY_SLUG } from "@/data/bible-structure";
import { illustratedChapters } from "@/lib/paintings";
import { getImportedChapter } from "@/lib/scripture";

const env = parseEnv(readFileSync(".env.local", "utf8"));
assert.equal(env.NEXT_PUBLIC_CONVEX_URL, "http://127.0.0.1:3390");
assert.match(env.CONVEX_DEPLOYMENT ?? "", /^anonymous:/);
assert.ok(env.CONVEX_SERVER_SECRET);
const convex = new ConvexHttpClient(env.NEXT_PUBLIC_CONVEX_URL);
const manifest = JSON.parse(readFileSync("docs/baseline/edition.json", "utf8"));
function verified(file: string, hash: string) {
  const bytes = readFileSync("public/paintings/" + file + ".webp");
  assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
  return "data:image/webp;base64," + bytes.toString("base64");
}

let imported = 0;
for (const { slug, chapter, verses } of illustratedChapters) {
  const text = await getImportedChapter(slug, chapter);
  assert.ok(text);
  for (const verse of verses) {
    const verseId = [slug, chapter, verse].join("-");
    const existing = await convex.query(api.verseImages.getImageHistory, { verseId, artStyle: "classical", limit: 1 });
    if (existing.length) continue;
    const [full, thumb] = manifest[verseId];
    await convex.action(api.verseImages.saveImage, {
      verseId, artStyleId: "classical", translationId: "web",
      reference: BOOK_BY_SLUG[slug].name + " " + chapter + ":" + verse,
      verseText: text.verses[verse - 1].text, provider: "archive", model: "Visibible archive",
      imageUrl: verified(verseId, full), thumbnailUrl: verified("thumbs/" + verseId, thumb),
      serverSecret: env.CONVEX_SERVER_SECRET,
    });
    imported++;
  }
}
console.log("Imported " + imported + " paintings into the local edition.");
