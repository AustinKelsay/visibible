// Build the standalone reader from the current commit. One cold passage per viewport, with each painting held until its turn.
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { launchCapture } from "../scripts/capture/browser";

const screens = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const holdMs = 250;
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(release => { resolve = release; });
  return { promise, resolve };
}

type Sample = { frames: number; blank: number; hidden: number; matched: boolean };
function grade(turns: Sample[]) {
  assert.equal(turns.length, 34);
  assert(turns.every(t => t.frames > 0 && t.matched === true), "Missing frames or incorrect verse, text or painting");
  return {
    clean: turns.filter(t => t.blank === 0 && t.hidden === 0).length,
    blank: turns.reduce((n, t) => n + t.blank, 0),
    hidden: turns.reduce((n, t) => n + t.hidden, 0),
  };
}

const good = Array.from({ length: 34 }, () => ({ frames: 16, blank: 0, hidden: 0, matched: true }));
assert.equal(grade(good).clean, 34);
assert.throws(() => grade([]));
assert.throws(() => grade([{ ...good[0], matched: false }, ...good.slice(1)]));
assert.throws(() => grade([{ ...good[0], frames: 0 }, ...good.slice(1)]));
assert.deepEqual(grade([{ ...good[0], blank: 1 }, { ...good[1], hidden: 1 }, ...good.slice(2)]),
  { clean: 32, blank: 1, hidden: 1 });
const digest = createHash("sha256");
for (const file of ["evals/creation.mts", "evals/env/creation.mjs", "scripts/capture/browser.ts", "package-lock.json"]) {
  digest.update(readFileSync(file));
}
const suite = digest.digest("hex");
const [mode, ...args] = process.argv.slice(2);
if (mode === "validate") {
  console.log("Creation grader calibrated", suite);
  process.exit(0);
}
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));
if (mode === "compare") {
  assert.equal(args.length, 2);
  const [a, b] = args.map(json);
  assert.equal(a.suite, suite);
  assert.equal(b.suite, suite);
  assert.deepEqual(a.environment, b.environment);
  assert.deepEqual(a.environment.screens, screens);
  for (const record of [a, b]) {
    console.log(record.commit, Object.keys(screens).map(name => grade(record.turns[name])));
  }
  process.exit(0);
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const commit = git("rev-parse", "HEAD");
assert(!mode || mode === "resume", "Expected validate, compare, resume or no arguments");
assert.equal(git("status", "--porcelain", "--", "src", "public", "evals/env", "evals/creation.mts", "next.config.ts", "scripts", "package*.json"), "",
  "Commit reader and benchmark changes before scoring");
const offline = { ...process.env, NEXT_PUBLIC_CONVEX_URL: "", NEXT_PUBLIC_CONVEX_SITE_URL: "", NEXT_PUBLIC_LOCAL_ASK: "",
  OPENROUTER_API_KEY: "", GEMINI_API_KEY: "", GEMINI_API_KEY_FILE: "", VERCEL_ENV: "", NEXT_TELEMETRY_DISABLED: "1" };
execFileSync("npm", ["run", "build"], { env: offline, stdio: "inherit" });
const chapters = json("works/bible-web/work.json").divisions[0].divisions;
const text = [...chapters[0].units, ...chapters[1].units.slice(0, 3)].map(unit => unit.text.trim());
assert.equal(text.length, 34);
const server = fork("evals/env/creation.mjs", [], {
  execArgv: [], env: { ...offline, NODE_ENV: "production" },
});
try {
  const port = await Promise.race([once(server, "message").then(([p]) => p),
    once(server, "exit").then(() => { throw new Error("Could not start the local production build"); })]);
  const origin = "http://127.0.0.1:" + port;
  const { browser, close } = await launchCapture();
  try {
    const environment = { browser: browser.version(), node: process.version, platform: process.platform, screens,
      scripture: createHash("sha256").update(JSON.stringify(text)).digest("hex") };
    const dir = "evals/results/creation/" + commit;
    mkdirSync(dir, { recursive: true });
    const turns: Record<string, Sample[]> = {};
    for (const [name, viewport] of Object.entries(screens)) {
      const checkpoint = dir + "/" + name + ".json";
      if (mode === "resume" && existsSync(checkpoint)) {
        const previous = json(checkpoint);
        assert.equal(previous.commit, commit);
        assert.equal(previous.suite, suite);
        assert.deepEqual(previous.environment, environment);
        turns[name] = previous.samples;
        continue;
      }
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      page.setDefaultTimeout(6000);
      const errors: string[] = [];
      page.on("pageerror", e => errors.push(e.message));
      page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
      const images = text.map((_, i) => "/" + (i < 32 ? "paintings" : "stories") + "/genesis-" +
        (i < 31 ? "1-" + (i + 1) : "2-" + (i - 30)) + ".webp");
      const releases = images.map(gate);
      let cover = true;
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || route.request().method() !== "GET" || url.pathname.startsWith("/api/")) {
          errors.push(url.pathname);
          return route.abort();
        }
        const i = images.indexOf(url.pathname);
        if (i >= 0 && !(cover && i === 31)) await releases[i].promise;
        await route.continue();
      });
      try {
        await page.goto(origin + "/stories/in-the-beginning", { waitUntil: "networkidle", timeout: 30000 });
        await page.locator("main img").first().evaluate(img => (img as HTMLImageElement).decode());
        cover = false;
        const samples: Sample[] = [];
        for (const [i, image] of images.entries()) {
          const button = page.getByRole("button", { name: i === 0 ? "Begin reading" : "Next verse", exact: true });
          const monitor = await button.evaluateHandle(el => {
            const sample = { frames: 0, blank: 0, hidden: 0 };
            let token = 0;
            const sampler = {
              frame() {
                sample.frames++;
                const painted = Array.from(document.querySelectorAll<HTMLImageElement>("main img")).some(img =>
                  img.currentSrc && img.naturalWidth && img.clientHeight && img.checkVisibility({ opacityProperty: true }));
                if (!painted) sample.blank++;
                const controls = document.querySelectorAll<HTMLButtonElement>("main nav button");
                if (controls.length !== 2 || !Array.from(controls).every(control => {
                  const b = control.getBoundingClientRect();
                  return !control.disabled && control.checkVisibility({ opacityProperty: true }) &&
                    b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth &&
                    control.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
                })) sample.hidden++;
                token = requestAnimationFrame(sampler.frame);
              },
              stop() { cancelAnimationFrame(token); return sample; },
            };
            el.addEventListener("click", () => { token = requestAnimationFrame(sampler.frame); }, { once: true });
            return sampler;
          });
          await button.click();
          await delay(holdMs);
          if (i === 1) await page.screenshot({ path: dir + "/" + name + "-waiting.png" });
          releases[i].resolve();
          const target = page.locator('main img[src="' + image + '"]');
          await target.evaluate(img => (img as HTMLImageElement).decode());
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          const sample = await monitor.evaluate(sampler => sampler.stop());
          await monitor.dispose();
          const href = i < 31 ? "/genesis/1/" + (i + 1) : "/genesis/2/" + (i - 30);
          const matched = await target.isVisible() && await page.locator("main section a").getAttribute("href") === href &&
            (await page.locator("main section p").innerText()).trim() === text[i];
          samples.push({ ...sample, matched });
          await page.screenshot({ path: dir + "/" + name + "-" + (i + 1) + ".png" });
        }
        await page.getByRole("button", { name: "Finish story" }).click();
        await page.getByText("Story complete").waitFor();
        assert.deepEqual(errors, []);
        grade(samples);
        turns[name] = samples;
        writeFileSync(checkpoint, JSON.stringify({ commit, suite, environment, samples }));
      } finally {
        releases.forEach(r => r.resolve());
        await page.close();
      }
    }
    assert.equal(git("rev-parse", "HEAD"), commit);
    const scores = Object.values(turns).map(grade);
    const record = { commit, suite, environment, turns, scores, evaluatedAt: new Date().toISOString() };
    writeFileSync(dir + "/run.json", JSON.stringify(record, null, 2));
    console.log(dir, suite, scores);
    if (scores.some(s => s.clean !== 34)) process.exitCode = 1;
  } finally { await close(); }
} finally { server.kill(); }
