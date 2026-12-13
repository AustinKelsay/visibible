import assert from "node:assert/strict";
import { launchCapture } from "./browser";

const base = "http://127.0.0.1:3220";
const { browser, close } = await launchCapture();
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const fetchResource = window.fetch.bind(window);
    window.fetch = (input, init) => input === "/api/chat/quote"
      ? Promise.resolve(Response.json({ quote: null, free: { available: true, remaining: 1 } }))
      : fetchResource(input, init);
  });
  const check = async (path: string, heading: string, words: RegExp) => {
    await page.waitForURL(base + path);
    await page.waitForFunction(h => document.querySelector("article h1")?.textContent === h && document.title.startsWith(h + " -"), heading);
    await page.locator("article").getByText(words).first().waitFor();
  };
  await page.goto(base + "/john/1/51", { waitUntil: "networkidle", timeout: 20000 });
  await page.context().setOffline(true);
  await page.locator('[aria-label="Next verse"]:visible').click();
  await check("/john/2/1", "John 2:1", /wedding in Cana/i);
  await page.keyboard.press("ArrowLeft");
  await check("/john/1/51", "John 1:51", /angels of God/i);
  await page.goBack();
  await check("/john/2/1", "John 2:1", /wedding in Cana/i);
  await page.goForward();
  await check("/john/1/51", "John 1:51", /angels of God/i);
  await page.context().setOffline(false);
  await page.goto(base + "/genesis/50/26", { waitUntil: "networkidle" });
  await page.context().setOffline(true);
  await page.keyboard.press("ArrowRight");
  await check("/exodus/1/1", "Exodus 1:1", /names of the sons of Israel/i);
  await page.goBack();
  await check("/genesis/50/26", "Genesis 50:26", /coffin in Egypt/i);
  await page.goForward();
  await check("/exodus/1/1", "Exodus 1:1", /names of the sons of Israel/i);
  await page.locator('[aria-label="Previous verse"]:visible').click();
  await check("/genesis/50/26", "Genesis 50:26", /coffin in Egypt/i);
  await page.context().setOffline(false);
  await page.goto(base + "/john/1/5", { waitUntil: "networkidle" });
  await page.locator('button[aria-label$="Contents"]:visible').click();
  const ready = page.waitForResponse(r => r.url().includes("/api/reader?book=john&chapter=3&") && r.ok());
  await page.getByRole("button", { name: /^Chapter 3(,|$)/ }).click();
  const tile = page.getByRole("dialog").locator('a[href="/john/3/16"]');
  await tile.waitFor();
  await (await ready).finished();
  await page.context().setOffline(true);
  await tile.click();
  await check("/john/3/16", "John 3:16", /God so loved the world/i);
  await page.context().setOffline(false);
  await page.route("**/api/reader?**", route => route.abort("failed"));
  // From the middle of a chapter, even failed preloads must leave a working server turn.
  await page.goto(base + "/john/2/2", { waitUntil: "networkidle" });
  await page.keyboard.press("ArrowLeft");
  await check("/john/2/1", "John 2:1", /wedding in Cana/i);
  const fallback = page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/john/1/51.json") && r.ok());
  await page.keyboard.press("ArrowLeft");
  await fallback;
  await check("/john/1/51", "John 1:51", /angels of God/i);
  // A direct visit to a boundary must even work when no preload could finish.
  await page.goto(base + "/john/2/1", { waitUntil: "networkidle" });
  await page.context().setOffline(true);
  await page.keyboard.press("ArrowLeft");
  await check("/john/1/51", "John 1:51", /angels of God/i);
  assert.deepEqual(errors, []);
  console.log("Offline chapters, book boundary, reverse, history, Contents and failed-preload fallback passed.");
} finally {
  await close();
}
