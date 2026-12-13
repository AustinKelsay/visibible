import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import renderVerse, { loadVerse } from "./verse-fixture";
import { clearBibleApiCache, type Translation } from "@/lib/bible-api";
import { Spread } from "@/components/spread/spread";

let translation: Translation = "web";
const VersePage = (request: Parameters<typeof renderVerse>[0]) => renderVerse(request, translation);
const generateMetadata = (request: Parameters<typeof loadVerse>[0]) => loadVerse(request, translation);

vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  usePathname: () => "/",
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/components/verse-analytics", () => ({ VerseAnalytics: () => null }));
vi.mock("@/components/spread/spread", () => ({ Spread: vi.fn(() => <p>Passage loaded</p>) }));
vi.mock("@/components/translation-selector", () => ({ TranslationSelector: () => <button>Choose translation</button> }));
const params = (book = "genesis", chapter = "1", verse = "1") => ({ params: Promise.resolve({ book, chapter, verse }) });
beforeEach(() => { clearBibleApiCache(); vi.clearAllMocks(); translation = "web"; });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("canonical reader failures", () => {
  it("shows the imported World English Bible when the service fails for the default translation", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("Timed out", "TimeoutError"); }));
    const html = renderToStaticMarkup(await VersePage(params("acts", "24", "7")));
    expect(html).toContain("Passage loaded");
    expect(vi.mocked(Spread).mock.calls[0][0]).toMatchObject({
      verseId: "acts-24-7", verseNumber: 7, totalVerses: 27, verseText: expect.stringMatching(/Lysias/),
    });
    expect((await generateMetadata(params("acts", "24", "7"))).description).toMatch(/Lysias/);
  });
  it("renders a retryable outage at the requested reference and preserves metadata", async () => {
    translation = "kjv";
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("Timed out", "TimeoutError"); }));
    const html = renderToStaticMarkup(await VersePage(params("exodus", "2", "3")));
    expect(html).toContain("Exodus 2:3");
    expect(html).toContain("Scripture is temporarily unavailable");
    expect(html).toContain("Try again");
    expect(html).toContain("Choose translation");
    expect(html).toContain("Back to reading");
    expect((await generateMetadata(params("exodus", "2", "3"))).title).toBe("Exodus 2:3 - Visibible");
  });
  it("distinguishes missing translation coverage from an outage", async () => {
    translation = "cherokee";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Not found", { status: 404 })));
    const html = renderToStaticMarkup(await VersePage(params()));
    expect(html).toContain("Genesis 1:1");
    expect(html).toContain("Cherokee New Testament");
    expect(html).toContain("This passage is unavailable in this translation");
    expect(html).not.toContain("temporarily unavailable");
  });
  it("invalid locations return not-found without redirecting or querying Scripture", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const location of [params("bogus"), params("genesis", "1junk"), params("genesis", "1", "999")]) {
      await expect(VersePage(location)).rejects.toThrow("NEXT_NOT_FOUND");
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps cross-book navigation without fetching the neighbouring book for a network translation", async () => {
    translation = "kjv";
    const fetch = vi.fn(async () => Response.json({
      translation: { identifier: "kjv", name: "King James Version" },
      verses: [{ book_id: "EXO", book: "Exodus", chapter: 1, verse: 1, text: "These are the names." }],
    }));
    vi.stubGlobal("fetch", fetch);
    renderToStaticMarkup(await VersePage(params("exodus")));
    expect(vi.mocked(Spread).mock.calls[0][0]).toMatchObject({ prevUrl: "/genesis/50/26", nextUrl: "/exodus/1/2" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it("reads the WEB chapter and its manuscript notes without contacting a service", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  renderToStaticMarkup(await VersePage(params("luke", "17", "36")));
  await generateMetadata(params("luke", "17", "36"));
  expect(fetch).not.toHaveBeenCalled();
  expect(vi.mocked(Spread).mock.calls[0][0]).toMatchObject({
    chapterText: expect.arrayContaining([expect.objectContaining({ verse: 35, text: expect.stringMatching(/grinding/i) })]),
    sourceNote: expect.objectContaining({ source: "https://ebible.org/eng-web/LUK17.htm#FN1" }),
  });
});
