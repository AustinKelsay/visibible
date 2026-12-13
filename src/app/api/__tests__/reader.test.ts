import { afterEach, expect, it, vi } from "vitest";
import { GET } from "../reader/route";

const read = (book: string, chapter: number, translation: string) =>
  GET(new Request("http://localhost/api/reader?" + new URLSearchParams({ book, chapter: String(chapter), translation })));
afterEach(() => vi.unstubAllGlobals());

it("includes WEB manuscript notes and named places without a remote lookup", async () => {
  const lookup = vi.fn();
  vi.stubGlobal("fetch", lookup);
  const luke = await (await read("luke", 17, "web")).json();
  expect(luke.verses[35]).toMatchObject({ verse: 36, sourceNote: { source: "https://ebible.org/eng-web/LUK17.htm#FN1" } });
  const john = await (await read("john", 2, "web")).json();
  expect(john.named[1]).toContainEqual(expect.objectContaining({ name: "Cana" }));
  expect(lookup).not.toHaveBeenCalled();
});

it("rejects invalid paths and translations before contacting a provider", async () => {
  const lookup = vi.fn();
  vi.stubGlobal("fetch", lookup);
  expect((await read("john", 999, "kjv")).status).toBe(400);
  expect((await read("john", 1, "constructor")).status).toBe(400);
  expect(lookup).not.toHaveBeenCalled();
});

it("keeps missing and failed translations out of the chapter cache", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ translation: { identifier: "web", name: "Wrong edition" },
      verses: [{ book_id: "JHN", chapter: 2, verse: 1, text: "Wrong translation" }] })));
  expect(await (await read("john", 2, "cherokee")).json()).toBeNull();
  expect((await read("john", 2, "kjv")).status).toBe(503);
});
