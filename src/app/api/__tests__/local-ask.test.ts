import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/local-ask/route";

function post(origin = "http://127.0.0.1:3219") {
  return POST(new Request("http://127.0.0.1:3219/api/local-ask", {
    method: "POST",
    headers: { origin, host: "127.0.0.1:3219", "content-type": "application/json" },
    body: JSON.stringify({ messages: [], context: {} }),
  }));
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "http://127.0.0.1:3390");
  vi.stubEnv("NEXT_PUBLIC_LOCAL_ASK", "true");
});

afterEach(() => vi.unstubAllEnvs());

it("does not expose the local model to another site", async () => {
  expect((await post("https://example.test")).status).toBe(403);
  expect((await post("http://127.0.0.1:3000")).status).toBe(403);
  expect((await post()).status).toBe(400);
});

it("does not expose local answers in production or on a remote backend", async () => {
  vi.stubEnv("NODE_ENV", "production");
  expect((await post()).status).toBe(404);
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
  expect((await post()).status).toBe(404);
});
