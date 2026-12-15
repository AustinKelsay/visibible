#!/usr/bin/env node
/**
 * Executable verification harness for Visibible.
 *
 * Subcommands:
 *   launch  [--port 3229] [--run <id>] [--connected]
 *   doctor  [--run <id>]
 *   drive   [--run <id>] --feature <id> --entry <name> [--viewport desktop|phone|WxH]
 *           [--appearance dark|light] --step <verb:args> [--step ...]
 *   cleanup [--run <id>]
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const DEFAULT_PORT = 3229;
const DEFAULT_MAC_CHROME_BIN = "/Users/plebdev/.local/bin/ardia-automation";
const READER_SETTINGS_KEY = "visibible-reader-settings";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const SPENDING_ROUTES = ["/api/chat", "/api/generate-image", "/api/generate-video", "/api/invoice"];

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../../../..");
const REPO_HASH = createHash("sha1").update(REPO_ROOT).digest("hex").slice(0, 12);
const ACTIVE_POINTER_PATH = path.join(tmpdir(), `visibible-verify-active-${REPO_HASH}.json`);

function runDirFor(runId) {
  return path.join(tmpdir(), `visibible-verify-${runId}`);
}

function statePathFor(runId) {
  return path.join(runDirFor(runId), "state.json");
}

function evidenceDirFor(runId) {
  return path.join(REPO_ROOT, "output", "verify", runId);
}

function generateRunId() {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

function gitHeadSha() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

function listeningPidsOnPort(port) {
  try {
    const output = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output
      .split("\n")
      .filter((line) => line.startsWith("p"))
      .map((line) => Number(line.slice(1)))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}

function processGroupOf(pid) {
  try {
    const out = execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const pgid = Number(out);
    return Number.isInteger(pgid) ? pgid : null;
  } catch {
    return null;
  }
}

function resolveBrowserExecutable() {
  const candidate = process.env.CHROME_BIN || (process.platform === "darwin" ? DEFAULT_MAC_CHROME_BIN : "");
  if (!candidate) {
    throw new Error("Set CHROME_BIN to a Chromium-compatible browser executable (on macOS: /Users/plebdev/.local/bin/ardia-automation)");
  }
  if (/google\s*chrome/i.test(candidate)) {
    throw new Error(`Refusing Google Chrome (${candidate}); use CHROME_BIN=${DEFAULT_MAC_CHROME_BIN}`);
  }
  accessSync(candidate, fsConstants.X_OK);
  return candidate;
}

function readState(explicitRunId) {
  let targetPath = null;
  if (explicitRunId) {
    targetPath = statePathFor(explicitRunId);
  } else if (process.env.VERIFY_RUN_ID) {
    targetPath = statePathFor(process.env.VERIFY_RUN_ID);
  } else if (existsSync(ACTIVE_POINTER_PATH)) {
    const pointer = JSON.parse(readFileSync(ACTIVE_POINTER_PATH, "utf8"));
    targetPath = pointer.statePath;
  }
  if (!targetPath || !existsSync(targetPath)) {
    throw new Error("No active verify-visibible run found for this checkout. Run `launch` first or pass --run <id>.");
  }
  return JSON.parse(readFileSync(targetPath, "utf8"));
}

function allowsRequest(method, address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol === "data:" || url.protocol === "blob:") return true;
  if (!LOOPBACK_HOSTS.has(url.hostname)) return false;
  if (method === "GET" || url.pathname.endsWith("/quote")) return true;
  return !SPENDING_ROUTES.some((route) => url.pathname === route || url.pathname.startsWith(`${route}/`));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tailFile(filePath, lines = 40) {
  if (!existsSync(filePath)) return "";
  const content = readFileSync(filePath, "utf8").split("\n");
  return content.slice(-lines).join("\n");
}

function killProcessGroup(pid, pgid) {
  const targets = [];
  if (Number.isInteger(pgid) && pgid > 0) targets.push(-pgid);
  if (Number.isInteger(pid) && pid > 0) targets.push(pid);
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    for (const target of targets) {
      try {
        process.kill(target, signal);
      } catch {
        // Already gone.
      }
    }
    if (signal === "SIGTERM") {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (!isPidAlive(pid)) return;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
    }
  }
}

async function checkUsability(baseUrl) {
  const healthResp = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(5000) });
  if (!healthResp.ok) return { ok: false, stage: "health", status: healthResp.status };
  const health = await healthResp.json();
  if (health.status !== "ok") return { ok: false, stage: "health", detail: health };

  const readerResp = await fetch(`${baseUrl}/api/reader?book=genesis&chapter=1&translation=web`, {
    signal: AbortSignal.timeout(15000),
  });
  if (!readerResp.ok) return { ok: false, stage: "reader-api", status: readerResp.status };
  const reader = await readerResp.json();
  const verseCount = Array.isArray(reader?.verses) ? reader.verses.length : 0;
  if (verseCount !== 31) return { ok: false, stage: "reader-api", detail: `expected 31 verses, got ${verseCount}` };

  const pageResp = await fetch(`${baseUrl}/genesis/1/1`, { signal: AbortSignal.timeout(30000) });
  if (!pageResp.ok) return { ok: false, stage: "ssr-page", status: pageResp.status };
  const html = await pageResp.text();
  if (!html.includes("Genesis") || !html.includes("In the beginning")) {
    return { ok: false, stage: "ssr-page", detail: "Genesis 1:1 text missing from SSR response" };
  }

  const chatResp = await fetch(`${baseUrl}/api/chat-models`, { signal: AbortSignal.timeout(10000) });
  if (!chatResp.ok) return { ok: false, stage: "chat-models", status: chatResp.status };
  const chatModels = await chatResp.json();
  const spendingDisabled = /not configured/i.test(String(chatModels?.error ?? ""));

  return { ok: true, health, verseCount, spendingDisabled, chatModelsError: chatModels?.error ?? null };
}

function parseFlags(argv) {
  const flags = { _: [], step: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      flags._.push(arg);
      continue;
    }
    const key = arg.slice(2);
    if (key === "connected" || key === "allow-spending-key") {
      flags[key] = true;
      continue;
    }
    const next = argv[++i];
    if (next === undefined) throw new Error(`Missing value for --${key}`);
    if (key === "step") flags.step.push(next);
    else flags[key] = next;
  }
  return flags;
}

async function cmdLaunch(flags) {
  const port = Number(flags.port ?? process.env.VERIFY_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`Invalid port: ${flags.port}`);
  }
  const connected = Boolean(flags.connected);
  const runId = flags.run || process.env.VERIFY_RUN_ID || generateRunId();

  // Refuse to double-drive an existing live verification instance in this checkout (.next/dev/lock is per checkout).
  if (existsSync(ACTIVE_POINTER_PATH)) {
    try {
      const pointer = JSON.parse(readFileSync(ACTIVE_POINTER_PATH, "utf8"));
      if (pointer.statePath && existsSync(pointer.statePath)) {
        const existing = JSON.parse(readFileSync(pointer.statePath, "utf8"));
        if (isPidAlive(existing.pid)) {
          throw new Error(
            `Checkout already has a running verification server (run=${existing.runId}, pid=${existing.pid}, url=${existing.baseUrl}). Run cleanup first.`,
          );
        }
      }
    } catch (error) {
      if (error.message.includes("already has a running")) throw error;
    }
  }

  if (!(await isPortAvailable(port))) {
    const holders = listeningPidsOnPort(port);
    throw new Error(
      `Port 127.0.0.1:${port} is already in use (pid(s): ${holders.join(", ") || "unknown"}). Refusing to drive a foreign instance; pass --port <free-port>.`,
    );
  }

  const nextBin = path.join(REPO_ROOT, "node_modules", ".bin", "next");
  if (!existsSync(nextBin)) {
    throw new Error("Missing node_modules/.bin/next. Run `npm ci --ignore-scripts` first.");
  }

  const bibleWork = path.join(REPO_ROOT, "works", "bible-web", "work.json");
  if (!existsSync(bibleWork)) {
    console.error("Bootstrapping missing works/*/work.json via `npm run works:import`...");
    execFileSync("npm", ["run", "works:import"], { cwd: REPO_ROOT, stdio: "inherit" });
  }

  const runDir = runDirFor(runId);
  const evidenceDir = evidenceDirFor(runId);
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  mkdirSync(evidenceDir, { recursive: true });

  const serverLogPath = path.join(runDir, "server.log");
  const logFd = openSync(serverLogPath, "a", 0o600);

  const env = {
    ...process.env,
    OPENROUTER_API_KEY: "",
    GEMINI_API_KEY: "",
    GOOGLE_API_KEY: "",
    NEXT_TELEMETRY_DISABLED: "1",
  };
  if (!connected) {
    env.NEXT_PUBLIC_CONVEX_URL = "";
    env.NEXT_PUBLIC_CONVEX_SITE_URL = "";
    env.CONVEX_DEPLOYMENT = "";
    env.NEXT_PUBLIC_LOCAL_ASK = "";
  } else {
    const envLocalPath = path.join(REPO_ROOT, ".env.local");
    if (!existsSync(envLocalPath)) {
      throw new Error("--connected requires local Convex initialized in .env.local (run local:backend, local:init, local:import).");
    }
    const envLocal = readFileSync(envLocalPath, "utf8");
    const match = envLocal.match(/^NEXT_PUBLIC_CONVEX_URL=['"]?([^'"\n]+)/m);
    if (!match || !LOOPBACK_HOSTS.has(new URL(match[1]).hostname)) {
      throw new Error("--connected requires a loopback NEXT_PUBLIC_CONVEX_URL in .env.local; refusing hosted deployment.");
    }
  }

  const child = spawn(nextBin, ["dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: REPO_ROOT,
    env,
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
  child.unref();

  const baseUrl = `http://127.0.0.1:${port}`;
  const state = {
    runId,
    pid: child.pid,
    pgid: child.pid,
    port,
    baseUrl,
    mode: connected ? "connected" : "standalone",
    repoRoot: REPO_ROOT,
    gitSha: gitHeadSha(),
    startedAt: new Date().toISOString(),
    runDir,
    serverLogPath,
    evidenceDir,
  };

  const deadline = Date.now() + 90_000;
  let lastCheck = null;
  let ready = false;
  while (Date.now() < deadline) {
    if (!isPidAlive(child.pid)) {
      killProcessGroup(child.pid, child.pid);
      const tail = tailFile(serverLogPath);
      rmSync(runDir, { recursive: true, force: true });
      throw new Error(`Next.js server exited prematurely.\n--- server.log ---\n${tail}`);
    }
    try {
      const result = await checkUsability(baseUrl);
      lastCheck = result;
      if (result.ok) {
        ready = true;
        break;
      }
    } catch (error) {
      lastCheck = { ok: false, error: error.message };
    }
    await sleep(500);
  }

  if (!ready) {
    killProcessGroup(child.pid, child.pid);
    const tail = tailFile(serverLogPath);
    rmSync(runDir, { recursive: true, force: true });
    throw new Error(
      `Timed out waiting for usable app at ${baseUrl}. Last check: ${JSON.stringify(lastCheck)}\n--- server.log ---\n${tail}`,
    );
  }

  const statePath = statePathFor(runId);
  writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  writeFileSync(ACTIVE_POINTER_PATH, JSON.stringify({ runId, statePath, repoRoot: REPO_ROOT }, null, 2) + "\n", {
    mode: 0o600,
  });

  console.log(JSON.stringify({ ok: true, ...state }, null, 2));
}

async function cmdDoctor(flags) {
  const state = readState(flags.run);
  const issues = [];

  const pidAlive = isPidAlive(state.pid);
  if (!pidAlive) issues.push(`Tracked server PID ${state.pid} is not running`);

  const portPids = listeningPidsOnPort(state.port);
  const ownedPort = portPids.some((holder) => holder === state.pid || processGroupOf(holder) === state.pgid);
  if (!ownedPort) {
    issues.push(
      `Port 127.0.0.1:${state.port} is not owned by this run (tracked pgid=${state.pgid}, listeners=${portPids.join(",") || "none"})`,
    );
  }

  const currentSha = gitHeadSha();
  if (state.gitSha !== currentSha) {
    issues.push(`Git HEAD changed since launch (launched=${state.gitSha}, current=${currentSha})`);
  }

  let browserExecutable = null;
  try {
    browserExecutable = resolveBrowserExecutable();
  } catch (error) {
    issues.push(error.message);
  }

  let usability = null;
  if (pidAlive && ownedPort) {
    try {
      usability = await checkUsability(state.baseUrl);
      if (!usability.ok) issues.push(`App usability check failed at ${usability.stage}: ${JSON.stringify(usability)}`);
      if (usability.ok && !usability.spendingDisabled && !flags["allow-spending-key"]) {
        issues.push("Spending guard failed: /api/chat-models reports an active AI provider key");
      }
    } catch (error) {
      issues.push(`HTTP check failed: ${error.message}`);
    }
  }

  const report = {
    ok: issues.length === 0,
    runId: state.runId,
    baseUrl: state.baseUrl,
    mode: state.mode,
    pid: state.pid,
    pgid: state.pgid,
    portOwnedByRun: ownedPort,
    gitSha: state.gitSha,
    browserExecutable,
    spendingDisabled: usability?.spendingDisabled ?? false,
    genesisChapter1Verses: usability?.verseCount ?? null,
    evidenceDir: state.evidenceDir,
    issues,
  };
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

function parseViewport(value) {
  if (!value || value === "desktop") return { name: "desktop", width: 1440, height: 900, isMobile: false, hasTouch: false, deviceScaleFactor: 1 };
  if (value === "phone") return { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
  const match = value.match(/^(\d+)x(\d+)$/i);
  if (!match) throw new Error(`Invalid --viewport "${value}". Use desktop, phone, or WxH (e.g. 1280x800).`);
  const width = Number(match[1]);
  const height = Number(match[2]);
  return { name: value, width, height, isMobile: width < 768, hasTouch: width < 768, deviceScaleFactor: 1 };
}

function parseNameMatcher(raw) {
  const regexMatch = raw.match(/^\/(.+)\/([a-z]*)$/);
  if (regexMatch) return new RegExp(regexMatch[1], regexMatch[2]);
  return raw;
}

async function resolveRoleLocator(page, role, rawName) {
  const matcher = parseNameMatcher(rawName);
  if (matcher instanceof RegExp) {
    const visible = page.getByRole(role, { name: matcher }).locator("visible=true");
    if (await visible.count()) return visible.first();
    return page.getByRole(role, { name: matcher }).first();
  }
  const exactVisible = page.getByRole(role, { name: matcher, exact: true }).locator("visible=true");
  if (await exactVisible.count()) return exactVisible.first();
  const exact = page.getByRole(role, { name: matcher, exact: true });
  if (await exact.count()) return exact.first();
  const escaped = matcher.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const subVisible = page.getByRole(role, { name: new RegExp(escaped, "i") }).locator("visible=true");
  if (await subVisible.count()) return subVisible.first();
  return page.getByRole(role, { name: new RegExp(escaped, "i") }).first();
}

async function settlePage(page, isOffline) {
  await page.waitForLoadState("load");
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  if (!isOffline) {
    await page.waitForFunction(
      () =>
        [...document.images]
          .filter((img) => img.getBoundingClientRect().width > 0)
          .every((img) => img.complete),
      null,
      { timeout: 15_000 },
    );
  }
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
}

function splitColon(str, count) {
  const parts = [];
  let remaining = str;
  for (let i = 0; i < count - 1; i += 1) {
    const idx = remaining.indexOf(":");
    if (idx === -1) throw new Error(`Expected ${count} colon-separated segments in "${str}"`);
    parts.push(remaining.slice(0, idx));
    remaining = remaining.slice(idx + 1);
  }
  parts.push(remaining);
  return parts;
}

function slugify(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "run";
}

async function cmdDrive(flags) {
  const state = readState(flags.run);
  if (!isPidAlive(state.pid)) {
    throw new Error(`Tracked server PID ${state.pid} is not running. Run launch/doctor first.`);
  }
  const portPids = listeningPidsOnPort(state.port);
  const ownedPort = portPids.some((holder) => holder === state.pid || processGroupOf(holder) === state.pgid);
  if (!ownedPort) {
    throw new Error(`Port 127.0.0.1:${state.port} is not owned by this run; refusing to drive foreign instance.`);
  }

  const feature = flags.feature;
  const entry = flags.entry || "default";
  if (!feature) throw new Error("Missing required --feature <id>");
  if (!flags.step.length) throw new Error("Provide at least one --step <verb:args>");

  const viewport = parseViewport(flags.viewport);
  const appearance = flags.appearance || null;
  if (appearance && appearance !== "dark" && appearance !== "light") {
    throw new Error(`Invalid --appearance "${appearance}". Use dark or light.`);
  }

  const browserExecutable = resolveBrowserExecutable();
  const featureEvidenceDir = path.join(state.evidenceDir, slugify(feature));
  mkdirSync(featureEvidenceDir, { recursive: true });

  const browser = await chromium.launch({
    executablePath: browserExecutable,
    headless: true,
  });

  const stepLogs = [];
  const artifacts = [];
  const pageErrors = [];
  const apiErrors = [];
  const consoleErrors = [];
  const refusedRequests = [];
  let offline = false;

  const contextOptions = {
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.isMobile,
    hasTouch: viewport.hasTouch,
    deviceScaleFactor: viewport.deviceScaleFactor,
    reducedMotion: "reduce",
  };
  if (appearance) {
    contextOptions.storageState = {
      cookies: [],
      origins: [
        {
          origin: state.baseUrl,
          localStorage: [
            {
              name: READER_SETTINGS_KEY,
              value: JSON.stringify({ version: 1, advanced: { appearance } }),
            },
          ],
        },
      ],
    };
  }

  const context = await browser.newContext(contextOptions);
  await context.route("**/*", (route) => {
    const req = route.request();
    if (allowsRequest(req.method(), req.url())) return route.continue();
    refusedRequests.push(`${req.method()} ${req.url()}`);
    return route.abort("blockedbyclient");
  });
  await context.routeWebSocket(
    () => true,
    (socket) => {
      if (allowsRequest("GET", socket.url())) return socket.connectToServer();
      refusedRequests.push(`WS ${socket.url()}`);
      return socket.close();
    },
  );

  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && res.url().startsWith(`${state.baseUrl}/api/`)) {
      apiErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  let runError = null;
  try {
    for (const rawStep of flags.step) {
      const started = Date.now();
      const beforeUrl = page.url();
      const firstColon = rawStep.indexOf(":");
      const verb = firstColon === -1 ? rawStep : rawStep.slice(0, firstColon);
      const rest = firstColon === -1 ? "" : rawStep.slice(firstColon + 1);

      switch (verb) {
        case "goto": {
          if (!rest.startsWith("/")) throw new Error(`goto path must start with /: ${rawStep}`);
          await page.goto(`${state.baseUrl}${rest}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
          await settlePage(page, offline);
          break;
        }
        case "click": {
          const [kind, tail] = splitColon(rest, 2);
          if (kind === "role") {
            const [role, name] = splitColon(tail, 2);
            const target = await resolveRoleLocator(page, role, name);
            await target.click();
          } else if (kind === "label") {
            await page.getByLabel(parseNameMatcher(tail)).locator("visible=true").first().click();
          } else if (kind === "text") {
            await page.getByText(parseNameMatcher(tail)).locator("visible=true").first().click();
          } else if (kind === "css") {
            await page.locator(tail).first().click();
          } else {
            throw new Error(`Unknown click target kind "${kind}" in ${rawStep}`);
          }
          break;
        }
        case "hover": {
          const [kind, tail] = splitColon(rest, 2);
          if (kind === "role") {
            const [role, name] = splitColon(tail, 2);
            const target = await resolveRoleLocator(page, role, name);
            await target.hover();
          } else if (kind === "css") {
            await page.locator(tail).first().hover();
          } else {
            throw new Error(`Unknown hover target kind "${kind}" in ${rawStep}`);
          }
          break;
        }
        case "fill": {
          const [kind, targetAndValue] = splitColon(rest, 2);
          const [name, value] = splitColon(targetAndValue, 2);
          if (kind === "label") {
            await page.getByLabel(parseNameMatcher(name)).first().fill(value);
          } else if (kind === "placeholder") {
            await page.getByPlaceholder(parseNameMatcher(name)).first().fill(value);
          } else if (kind === "role") {
            const [role, rName, rVal] = splitColon(targetAndValue, 3);
            const target = await resolveRoleLocator(page, role, rName);
            await target.fill(rVal);
          } else {
            throw new Error(`Unknown fill target kind "${kind}" in ${rawStep}`);
          }
          break;
        }
        case "select": {
          const [kind, targetAndValue] = splitColon(rest, 2);
          if (kind === "label") {
            const [label, value] = splitColon(targetAndValue, 2);
            await page.getByLabel(parseNameMatcher(label)).first().selectOption(value);
          } else {
            throw new Error(`Unknown select target kind "${kind}" in ${rawStep}`);
          }
          break;
        }
        case "press": {
          await page.keyboard.press(rest);
          break;
        }
        case "goback": {
          await page.goBack();
          break;
        }
        case "goforward": {
          await page.goForward();
          break;
        }
        case "reload": {
          await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
          await settlePage(page, offline);
          break;
        }
        case "offline": {
          if (rest === "on") {
            offline = true;
            await context.setOffline(true);
          } else if (rest === "off") {
            offline = false;
            await context.setOffline(false);
          } else {
            throw new Error(`offline expects on or off: ${rawStep}`);
          }
          break;
        }
        case "wait": {
          const ms = Number(rest);
          if (!Number.isInteger(ms) || ms < 0) throw new Error(`Invalid wait ms: ${rawStep}`);
          await page.waitForTimeout(ms);
          break;
        }
        case "waitfor": {
          const [kind, tail] = splitColon(rest, 2);
          if (kind === "role") {
            const [role, name] = splitColon(tail, 2);
            const target = await resolveRoleLocator(page, role, name);
            await target.waitFor({ state: "visible" });
          } else if (kind === "hidden") {
            const [hKind, hTail] = splitColon(tail, 2);
            if (hKind === "role") {
              const [role, name] = splitColon(hTail, 2);
              await page.getByRole(role, { name: parseNameMatcher(name) }).first().waitFor({ state: "hidden" });
            } else {
              throw new Error(`Unsupported waitfor:hidden kind "${hKind}"`);
            }
          } else if (kind === "label") {
            await page.getByLabel(parseNameMatcher(tail)).first().waitFor({ state: "visible" });
          } else if (kind === "text") {
            await page.getByText(parseNameMatcher(tail)).first().waitFor({ state: "visible" });
          } else if (kind === "css") {
            await page.locator(tail).first().waitFor({ state: "visible" });
          } else if (kind === "url") {
            const expected = rest.slice("url:".length);
            if (expected.startsWith("/")) {
              await page.waitForURL(`${state.baseUrl}${expected}`);
            } else {
              await page.waitForURL(parseNameMatcher(expected));
            }
          } else if (kind === "heading") {
            await page.waitForFunction(
              (expected) => document.querySelector("article h1, main h1")?.textContent?.trim() === expected,
              tail,
            );
          } else {
            throw new Error(`Unknown waitfor kind "${kind}" in ${rawStep}`);
          }
          break;
        }
        case "assert": {
          if (rest === "no-overflow") {
            const ok = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
            if (!ok) throw new Error("Horizontal overflow detected (scrollWidth > innerWidth)");
            break;
          }
          const [kind, tail] = splitColon(rest, 2);
          if (kind === "url") {
            const currentPath = new URL(page.url()).pathname + new URL(page.url()).search;
            if (currentPath !== tail) {
              throw new Error(`Expected path "${tail}", got "${currentPath}"`);
            }
          } else if (kind === "title") {
            const title = await page.title();
            if (!title.includes(tail)) {
              throw new Error(`Expected title to include "${tail}", got "${title}"`);
            }
          } else if (kind === "attr") {
            const [selector, attr, expected] = splitColon(tail, 3);
            const actual = await page.locator(selector).first().getAttribute(attr);
            if (actual !== expected) {
              throw new Error(`Expected ${selector}[${attr}]="${expected}", got "${actual}"`);
            }
          } else if (kind === "localstorage") {
            const [lsKey, needle] = splitColon(tail, 2);
            const actual = await page.evaluate((k) => window.localStorage.getItem(k), lsKey);
            if (!actual || !actual.includes(needle)) {
              throw new Error(`Expected localStorage["${lsKey}"] to include "${needle}", got ${JSON.stringify(actual)}`);
            }
          } else if (kind === "img-loaded") {
            const img = page.getByRole("img", { name: parseNameMatcher(tail) }).first();
            await img.waitFor({ state: "visible" });
            const loaded = await img.evaluate((el) => el.complete && el.naturalWidth > 0);
            if (!loaded) throw new Error(`Image matching "${tail}" did not decode cleanly`);
          } else {
            throw new Error(`Unknown assert kind "${kind}" in ${rawStep}`);
          }
          break;
        }
        case "snapshot": {
          const snapName = slugify(rest);
          await settlePage(page, offline);
          const ariaPath = path.join(featureEvidenceDir, `${snapName}.aria.txt`);
          const pngPath = path.join(featureEvidenceDir, `${snapName}.png`);
          const ariaText = await page.locator("body").ariaSnapshot();
          writeFileSync(ariaPath, `${ariaText}\n`, "utf8");
          await page.screenshot({ path: pngPath });
          artifacts.push({ name: snapName, aria: ariaPath, screenshot: pngPath });
          break;
        }
        default:
          throw new Error(`Unknown step verb "${verb}" in "${rawStep}"`);
      }

      stepLogs.push({
        step: rawStep,
        beforeUrl,
        afterUrl: page.url(),
        title: await page.title(),
        durationMs: Date.now() - started,
      });
    }

    if (pageErrors.length > 0) {
      throw new Error(`Page errors observed: ${pageErrors.join("; ")}`);
    }
    if (apiErrors.length > 0) {
      throw new Error(`API errors observed: ${apiErrors.join("; ")}`);
    }
  } catch (error) {
    runError = error;
    const errorPng = path.join(featureEvidenceDir, `${slugify(entry)}-ERROR.png`);
    await page.screenshot({ path: errorPng }).catch(() => {});
    artifacts.push({ name: `${slugify(entry)}-ERROR`, screenshot: errorPng });
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  const proofPath = path.join(featureEvidenceDir, `${slugify(entry)}.proof.json`);
  const proof = {
    ok: !runError,
    runId: state.runId,
    feature,
    entry,
    mode: state.mode,
    baseUrl: state.baseUrl,
    gitSha: state.gitSha,
    browserExecutable,
    viewport: `${viewport.width}x${viewport.height}`,
    appearance: appearance ?? "default",
    capturedAt: new Date().toISOString(),
    steps: stepLogs,
    artifacts,
    pageErrors,
    apiErrors,
    consoleErrors,
    refusedRequests,
    error: runError ? runError.message : null,
  };
  writeFileSync(proofPath, JSON.stringify(proof, null, 2) + "\n", "utf8");

  console.log(JSON.stringify({ ok: proof.ok, proofPath, artifacts, error: proof.error }, null, 2));
  if (!proof.ok) process.exitCode = 1;
}

function listFilesRecursive(dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) results.push(...listFilesRecursive(full));
    else results.push(full);
  }
  return results.sort();
}

async function cmdCleanup(flags) {
  let state;
  try {
    state = readState(flags.run);
  } catch {
    console.log(JSON.stringify({ ok: true, cleaned: false, detail: "No active run state found" }, null, 2));
    return;
  }

  killProcessGroup(state.pid, state.pgid);

  // Remove only scratch state in /tmp; NEVER remove output/verify/<runId>.
  if (state.runDir && state.runDir.startsWith(path.join(tmpdir(), "visibible-verify-"))) {
    rmSync(state.runDir, { recursive: true, force: true });
  }
  if (existsSync(ACTIVE_POINTER_PATH)) {
    try {
      const pointer = JSON.parse(readFileSync(ACTIVE_POINTER_PATH, "utf8"));
      if (pointer.runId === state.runId) rmSync(ACTIVE_POINTER_PATH, { force: true });
    } catch {
      rmSync(ACTIVE_POINTER_PATH, { force: true });
    }
  }

  const stillAlive = isPidAlive(state.pid);
  const survivingEvidence = listFilesRecursive(state.evidenceDir);
  const summary = {
    ok: !stillAlive,
    runId: state.runId,
    stoppedPid: state.pid,
    stoppedPgid: state.pgid,
    removedScratchDir: state.runDir,
    evidenceDir: state.evidenceDir,
    survivingEvidenceCount: survivingEvidence.length,
    survivingEvidence,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (stillAlive) process.exitCode = 1;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  switch (command) {
    case "launch":
      return cmdLaunch(flags);
    case "doctor":
      return cmdDoctor(flags);
    case "drive":
      return cmdDrive(flags);
    case "cleanup":
      return cmdCleanup(flags);
    default:
      console.error("Usage: verify-visibible.mjs <launch|doctor|drive|cleanup> [options]");
      process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
