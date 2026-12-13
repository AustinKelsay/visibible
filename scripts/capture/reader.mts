import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { launchCapture } from "./browser";

const { browser, close } = await launchCapture();
try {
  await mkdir("output", { recursive: true });
  for (const [width, height] of [[1440, 900], [390, 844], [667, 375], [768, 1024]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    const errors: string[] = [];
    page.on("console", message => {
      if (message.type() === "error") console.warn(message.text().slice(0, 250));
    });
    page.on("response", response => {
      if (response.status() >= 400 && response.url().includes("/api/")) errors.push(response.status() + " " + response.url());
    });
    page.on("pageerror", error => errors.push(error.message));
    const open = async (path: string) => {
      await page.goto("http://127.0.0.1:3219" + path, { timeout: 30000 });
      await page.locator("article h1").waitFor();
      await page.evaluate(async () => { await document.fonts.ready; });
    };
    const picture = page.getByRole("button", { name: /Show the whole picture/ });
    const shoot = async (name: string) => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: "output/" + name + "-" + width + ".png" });
    };
    await open("/genesis/1/31");
    await picture.waitFor();
    await picture.locator("img").last().evaluate(img => (img as HTMLImageElement).decode());
    await shoot("painted");
    if (width === 390) {
      const touch = await page.context().newCDPSession(page);
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 300, y: 256 }] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 120, y: 256 }] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForURL("**/genesis/2/1");
      await page.goBack();
      await picture.waitFor();
      await touch.detach();
    }
    await picture.click();
    await page.getByRole("button", { name: "Back to the words" }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator('[aria-label="Next verse"]:visible').click();
    await page.waitForURL("**/genesis/2/1");
    await picture.waitFor();
    await page.keyboard.press("ArrowRight");
    await page.waitForURL("**/genesis/2/2");
    await page.getByRole("navigation", { name: "Chapter text" }).waitFor();
    const chapter = page.getByRole("navigation", { name: "Chapter text" });
    await chapter.getByRole("link").nth(1).waitFor();
    assert.equal(await chapter.locator('[aria-current="page"]').getAttribute("href"), "/genesis/2/2");
    await page.locator(".chapter-leaf").waitFor();
    await shoot("context");
    await page.goBack();
    await picture.waitFor();
    await open("/john/1/5");
    await page.locator('button[aria-label$="Contents"]:visible').click();
    await page.getByRole("link", { name: /Acts 13, 28 pictures/ }).click();
    await page.waitForURL("**/acts/13/1");
    await picture.waitFor();
    if (width === 1440) {
      await page.getByRole("button", { name: /Picture menu/ }).first().click();
      await page.getByRole("dialog", { name: /Picture menu/ }).waitFor();
      await page.keyboard.press("Escape");
      const media = "http://127.0.0.1:3390/api/storage/**";
      await page.route(media, route => route.abort("failed"));
      await open("/acts/14/3");
      await page.getByRole("navigation", { name: "Chapter text" }).waitFor();
      await page.unroute(media);
      await page.getByRole("button", { name: "Retry picture" }).click();
      await picture.locator("img").last().evaluate(img => (img as HTMLImageElement).decode());
      await open("/john/1/28");
      await page.getByRole("button", { name: "See where this happened" }).click();
      await page.getByRole("group", { name: /Map of/ }).waitFor();
      await shoot("map");
      await page.getByRole("button", { name: "Back to the picture", exact: true }).click();
      await page.getByRole("button", { name: "See where this happened" }).waitFor();
      await open("/genesis/1/3");
      const field = page.getByPlaceholder("Ask your own question…").first();
      await field.fill("What did God call for in this verse? Use one sentence.");
      const answer = page.waitForResponse(r => r.url().endsWith("/api/local-ask"), { timeout: 45000 });
      await field.press("Enter");
      assert.equal((await answer).status(), 200);
      await page.locator('[data-turn="assistant"]').filter({ hasText: /light/i }).waitFor({ timeout: 45000 });
      await shoot("ask");
      const followUp = page.getByPlaceholder("Ask a follow-up…");
      await followUp.fill("What verse comes next? Answer briefly.");
      await page.locator("[data-ask-page] button[aria-label^='Send question']:visible:enabled").click({ timeout: 45000 });
      await page.locator('[data-turn="assistant"]').nth(1).waitFor({ timeout: 45000 });
      await page.keyboard.press("Escape");
      await page.locator("article h1").waitFor();
      await page.goto("http://127.0.0.1:3219/john/1/999");
      await page.getByRole("heading", { name: "Page not found" }).waitFor();
    }
    await open("/psalms/119/176");
    await page.getByText(/I have gone astray like a lost sheep/).first().waitFor();
    await page.keyboard.press("ArrowRight");
    await page.waitForURL("**/psalms/120/1");
    await open("/luke/17/36");
    await page.getByText("Manuscript note").click();
    await page.getByRole("link", { name: "Source" }).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Passed " + width + " × " + height);
  }
} finally {
  await close();
}
