// Run against warmed production servers. Each visit gets a fresh Ardia context and HTTP cache.
import assert from "node:assert/strict";
import { launchCapture } from "./browser";

const { browser, close } = await launchCapture();
try {
  for (const port of [3221, 3220, 3220, 3221]) {
    const origin = "http://127.0.0.1:" + port;
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce",
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 100, downloadThroughput: 200000, uploadThroughput: 93750,
    });
    const errors: string[] = [];
    const requests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      const url = new URL(response.url());
      if (url.origin === origin && response.status() >= 400) errors.push(response.status() + " " + url.pathname);
    });
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    // Same quote fixture as benchmark.mts. No interceptions of page, script, style, or picture requests.
    await page.addInitScript(() => {
      const vitals = { largestPaintMs: 0, layoutShift: 0 };
      Object.assign(window, { vitals });
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) vitals.largestPaintMs = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver(list => {
        for (const entry of list.getEntries() as (PerformanceEntry & { hadRecentInput: boolean; value: number })[]) {
          if (!entry.hadRecentInput) vitals.layoutShift += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
      const fetchResource = window.fetch.bind(window);
      window.fetch = (input, init) => input === "/api/chat/quote"
        ? Promise.resolve(Response.json({ quote: null, free: { available: true, remaining: 1 } }))
        : fetchResource(input, init);
    });
    await page.goto(origin + "/john/1/5", { waitUntil: "networkidle" });
    const initial = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
      const [js, css] = ["js", "css"].map(ext => resources
        .filter(r => (ext === "js" && r.initiatorType === "script") || new URL(r.name).pathname.endsWith("." + ext))
        .reduce((bytes, r) => bytes + r.encodedBodySize, 0));
      return {
        ...(window as Window & { vitals?: { largestPaintMs: number; layoutShift: number } }).vitals,
        firstPaintMs: performance.getEntriesByName("first-contentful-paint")[0]?.startTime,
        loadMs: nav.loadEventEnd, js, css, html: nav.encodedBodySize,
        total: nav.encodedBodySize + resources.reduce((b, r) => b + r.encodedBodySize, 0),
      };
    });
    assert.ok(initial.js > 0 && initial.html > 0 && initial.css > 0 && initial.firstPaintMs > 0);
    const time = async (selector: string, target: string) => page.evaluate(async ({ selector, target }) => {
      const button = [...document.querySelectorAll<HTMLElement>(selector)].find(el => el.getClientRects().length)!;
      const start = performance.now();
      button.click();
      do {
        await new Promise(requestAnimationFrame);
        if (performance.now() - start > 15000) throw new Error("Missing " + target);
      } while (!document.querySelector(target));
      return performance.now() - start;
    }, { selector, target });
    const lookMs = await time('button[aria-label="Look"]', '[role=dialog] select');
    assert.equal(await page.getByLabel("Translation", { exact: true }).inputValue(), "web");
    await page.getByRole("radio", { name: "Large" }).evaluate(el => (el as HTMLElement).click());
    await page.locator('input[value="large"]:checked').waitFor({ state: "attached" });
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.keyboard.press("ArrowRight");
    await page.waitForURL("**/john/1/6");
    await page.waitForFunction(() => document.title.includes("John 1:6"));
    assert.equal(requests.filter(p => p.includes("/john/1/")).length, 1);
    await page.goto(origin + "/john/1/51", { waitUntil: "networkidle" });
    const chapterMs = await time('[aria-label="Next verse"]', 'a[aria-current="page"][href="/john/2/1"]');
    await page.waitForURL("**/john/2/1");
    await page.waitForFunction(() => document.querySelector("article h1")?.textContent === "John 2:1");
    await page.goto(origin + "/recover", { waitUntil: "networkidle" });
    await page.getByLabel("Recovery code").fill("test");
    await page.goto(origin + "/about", { waitUntil: "networkidle" });
    await page.locator("main h1").first().waitFor();
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ port, ...initial, lookMs, chapterMs }));
    await page.close();
    if (port === 3220) assert.ok(initial.js < 150000, "All initial JavaScript must be below 150,000 encoded bytes");
  }
} finally {
  await close();
}
