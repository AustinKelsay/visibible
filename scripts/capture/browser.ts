import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { ARDIA } from "./plan";

/** Ardia selects its own profile before Chromium reads its launch flags. */
export async function launchCapture(executablePath = ARDIA) {
  if (process.platform !== "darwin") {
    const browser = await chromium.launch({ executablePath, headless: true });
    return { browser, close: () => browser.close() };
  }
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  if (!address || typeof address === "string") throw new Error("Missing local port");
  const port = String(address.port);
  await new Promise<void>(resolve => socket.close(() => resolve()));
  const profile = await mkdtemp(join(tmpdir(), "visibible-ardia-"));
  // Ardia shows a full-screen welcome even on background launches with a new profile.
  const env = { ...process.env, ARDIA_DATA_DIR: profile, ARDIA_BACKGROUND: "1", ARDIA_REMOTE_DEBUGGING_PORT: port };
  const onboarding = { version: 1, completedAt: Math.floor(Date.now() / 1000) * 1000 };
  await writeFile(join(profile, "onboarding.json"), JSON.stringify(onboarding) + "\n", { flag: "wx" });
  const child = spawn(ARDIA, ["--user-data-dir=" + profile, "--remote-debugging-port=" + port], {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  const stop = async () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill("SIGTERM");
      await exit;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  };
  try {
    const lines = createInterface({ input: child.stderr });
    const endpoint = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Ardia did not start")), 30000);
      child.once("error", reject);
      child.once("exit", () => { clearTimeout(timeout); reject(new Error("Ardia exited")); });
      lines.on("line", line => {
        const ws = line.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/\S+)/)?.[1];
        if (ws) { clearTimeout(timeout); resolve(ws); }
      });
    });
    const browser = await chromium.connectOverCDP(endpoint);
    return { browser, close: async () => { try { await browser.close(); } finally { await stop(); } } };
  } catch (error) {
    await stop();
    throw error;
  }
}
