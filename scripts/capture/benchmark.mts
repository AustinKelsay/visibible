// Compare two warmed local production builds. No model requests, account setup or provider credentials.
import assert from "node:assert/strict";
import { launchCapture } from "./browser";

const { browser, close } = await launchCapture();
try {
  const results = new Map<string, number[]>();
  for (const port of [3221, 3220, 3220, 3221]) {
    const origin = "http://127.0.0.1:" + port;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    // Use the same free guest quote in both builds. No live billing backend is configured.
    // Avoid Playwright routing here so the browser keeps its normal HTTP cache.
    await page.addInitScript(() => {
      const fetchResource = window.fetch.bind(window);
      window.fetch = (input, init) => input === "/api/chat/quote"
        ? Promise.resolve(Response.json({ quote: null, free: { available: true, remaining: 1 } }))
        : fetchResource(input, init);
    });
    const errors: string[] = [];
    const paths: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      const url = new URL(response.url());
      if (url.origin === origin && response.status() >= 400) errors.push(response.status() + " " + url.pathname);
    });
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (path.includes("/john/1/")) paths.push(path);
    });
    await page.goto(origin + "/john/1/5", { waitUntil: "networkidle" });
    await page.locator("article h1").waitFor();
    const js = await page.evaluate(() => performance.getEntriesByType("resource")
      .map(entry => entry as PerformanceResourceTiming)
      .filter(entry => new URL(entry.name).pathname.endsWith(".js"))
      .reduce((sum, entry) => sum + entry.encodedBodySize, 0));
    const durations = [];
    for (let verse = 6; verse <= 25; verse++) {
      const time = await page.evaluate(n => new Promise<number>((resolve, reject) => {
        const started = performance.now();
        const timer = setTimeout(() => reject(new Error("Turn timed out at " + n)), 8000);
        const observer = new MutationObserver(() => {
          if (document.querySelector("article h1")?.textContent !== "John 1:" + n) return;
          observer.disconnect();
          requestAnimationFrame(() => {
            clearTimeout(timer);
            resolve(performance.now() - started);
          });
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      }), verse);
      assert.equal(new URL(page.url()).pathname, "/john/1/" + verse);
      durations.push(time);
    }
    await page.waitForLoadState("networkidle");
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ port, js, paths, durations }));
    results.set(origin, [...(results.get(origin) ?? []), ...durations]);
    await page.close();
  }
  for (const [origin, times] of results) {
    times.sort((a,b) => a - b);
    const middle = times.length / 2;
    console.log(origin, { n: times.length, median: (times[middle - 1] + times[middle]) / 2, p90: times[Math.ceil(times.length * 0.9) - 1] });
  }
} finally {
  await close();
}
