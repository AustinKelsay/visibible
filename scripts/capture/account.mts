import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { launchCapture } from "./browser";

const origin = "http://127.0.0.1:3219";
const env = parseEnv(readFileSync(".env.local", "utf8"));
assert.equal(env.NEXT_PUBLIC_APP_URL, origin);
assert.equal(env.NEXT_PUBLIC_CONVEX_URL, "http://127.0.0.1:3390");
assert.match(env.CONVEX_DEPLOYMENT ?? "", /^anonymous:/);
assert.ok(env.ADMIN_PASSWORD);
const { browser, close } = await launchCapture();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const intents: string[] = [];
  let paid = false;
  // These routes never leave the browser. Test the QR and polling UI without
  // creating a real invoice, modifying the balance or contacting a provider.
  await page.route("**/api/invoice**", route => {
    const request = route.request();
    if (request.method() === "POST" && request.url() === origin + "/api/invoice") {
      const { amountUsd, intentId } = request.postDataJSON();
      if (amountUsd !== 1) errors.push("Unexpected bundle");
      intents.push(intentId);
      return route.fulfill({ json: {
        invoiceId: "demo", bolt11: "LOCAL-TEST-ONLY", amountUsd, amountSats: 1000,
        expiresAt: Date.now() + 120000, credits: 100,
      } });
    }
    if (request.method() === "GET" && request.url() === origin + "/api/invoice/demo") {
      return route.fulfill({ json: { status: paid ? "paid" : "pending" } });
    }
    errors.push("Unexpected invoice request");
    return route.abort();
  });
  await page.route("**/api/generate-**", route => {
    if (route.request().method() === "GET") return route.continue();
    errors.push("Unexpected generation");
    return route.abort();
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(origin + "/genesis/1/3?admin", { timeout: 90000 });
  await page.getByRole("button", { name: /Show the whole picture/ }).waitFor();
  await button("Visibible menu").click();
  await button("Advanced").click();
  await page.getByRole("radio", { name: "Light", exact: true }).click();
  const light = page.locator('html[data-reader-appearance="light"] main.reader-appearance');
  await light.waitFor();
  assert.equal(await light.evaluate(el => getComputedStyle(el).colorScheme), "light");
  await page.reload();
  await page.getByRole("button", { name: /Show the whole picture/ }).waitFor();
  await light.waitFor();
  assert.equal(await light.evaluate(el => getComputedStyle(el).colorScheme), "light");
  await button("Visibible menu").click();
  await button("Get credits").click();
  const credits = page.getByRole("dialog", { name: "Credits" });
  await credits.waitFor();
  await credits.getByRole("button", { name: /100 credits/ }).click();
  const buy = credits.getByRole("button", { name: /Buy 100 Credits/ });
  const qr = credits.getByAltText("Lightning Invoice QR Code");
  await buy.click();
  await qr.evaluate(img => (img as HTMLImageElement).decode());
  await page.keyboard.press("Escape");
  await credits.waitFor({ state: "hidden" });
  await button("Visibible menu").click();
  await button("Get credits").click();
  await qr.waitFor();
  assert.equal(intents.length, 1);
  await button("Cancel and go back").click();
  await buy.click();
  await qr.waitFor();
  assert.equal(intents.length, 2);
  assert.ok(intents[0] && intents[1] && intents[0] !== intents[1]);
  paid = true;
  await credits.getByText("100 credits added to your account").waitFor();
  await page.keyboard.press("Escape");
  await credits.waitFor({ state: "hidden" });
  await button("Visibible menu").click();
  await button("Send feedback").click();
  await page.getByLabel("Feedback message").fill("Local reader test");
  await button("Submit feedback").waitFor();
  assert.ok(await button("Submit feedback").isEnabled());
  await page.keyboard.press("Escape");
  await button("Visibible menu").click();
  await button("Admin sign-in").click();
  await button("Admin Access").click();
  const field = page.getByPlaceholder("Enter admin password");
  await field.waitFor();
  assert.equal(new URL(page.url()).origin, origin);
  await field.fill(env.ADMIN_PASSWORD);
  const login = page.waitForResponse(r => r.url() === origin + "/api/admin-login");
  await button("Login as Admin").click();
  assert.equal((await login).status(), 200);
  await credits.waitFor({ state: "hidden" });
  await page.reload();
  await button("Visibible menu").click();
  await page.getByText("Admin · not charged", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Appearance after reload, guest balance, simulated invoice QR, resume, cancel, payment polling, feedback draft, local admin login and persisted admin status passed.");
} finally {
  await close();
}
