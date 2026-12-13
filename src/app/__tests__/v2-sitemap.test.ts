import { afterEach, expect, it, vi } from "vitest";
import sitemap from "@/app/sitemap";

afterEach(() => vi.unstubAllEnvs());

it("does not publish an invented host without a configured origin", () => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  expect(sitemap()).toEqual([]);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://reader.example/");
  const urls = sitemap().map(entry => entry.url);
  expect(urls).toContain("https://reader.example/genesis/1/1");
  expect(urls.every(url => new URL(url).origin === "https://reader.example")).toBe(true);
});
