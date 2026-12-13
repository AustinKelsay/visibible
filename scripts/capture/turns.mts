import assert from "node:assert/strict";
import { launchCapture } from "./browser";

const { browser, close } = await launchCapture();
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const requests: string[] = [];
  const catalogs: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/image-models") catalogs.push(path);
    if (/\/john\/1\/\d+(?:\.json)?$/.test(path) && (request.resourceType() !== "document" || path !== "/john/1/5")) requests.push(path);
  });
  const check = async (verse: number) => {
    await page.waitForURL("**/john/1/" + verse);
    await page.locator("article h1").filter({ hasText: "John 1:" + verse }).waitFor();
    await page.waitForFunction(n => document.title.includes("John 1:" + n + " -"), verse);
    await page.locator('.chapter-text [aria-current="page"][href="/john/1/' + verse + '"]').waitFor();
  };
  await page.goto("http://127.0.0.1:3219/john/1/5", { timeout: 90000 });
  page.setDefaultTimeout(10000);
  await check(5);
  await page.keyboard.press("ArrowRight");
  await check(6);
  await page.locator("article").getByText(/There came a man sent from God/).waitFor();
  await page.locator('.chapter-text a[href="/john/1/28"]').click();
  await check(28);
  await page.getByRole("button", { name: "See where this happened" }).waitFor();
  await page.goBack();
  await check(6);
  await page.goForward();
  await check(28);
  await page.locator('[aria-label="Next verse"]:visible').click();
  await check(29);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, [], "same-chapter turns must not request another verse");
  assert.ok(catalogs.length <= 1, "Expected at most one image catalog per chapter, got " + catalogs.length);
  console.log("Keyboard, chapter links, Back, Forward, dock and map context passed without any verse request.");
} finally {
  await close();
}
