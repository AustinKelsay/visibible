/* @vitest-environment jsdom */

import { existsSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { track } from "@vercel/analytics";
import RootLayout from "@/app/layout";
import CreationPage from "@/app/stories/in-the-beginning/page";

const preferences = new Map<string, { value: string }>();
vi.mock("next/navigation", () => ({ useSelectedLayoutSegment: () => "stories", useRouter: () => ({}) }));
vi.mock("next/font/google", () => {
  const font = () => ({ variable: "" });
  return { EB_Garamond: font, Geist: font, Geist_Mono: font };
});
vi.mock("@vercel/analytics/next", () => ({ Analytics: () => null }));
vi.mock("next/headers", () => ({ cookies: async () => preferences }));
vi.mock("@vercel/analytics", () => ({ track: vi.fn() }));

let root: Root;
let container: HTMLDivElement;

async function renderStory() {
  root = createRoot(container);
  await act(async () => root.render(await CreationPage()));
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  await renderStory();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  preferences.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function click(name: string) {
  const button = [...container.querySelectorAll("button")].find(b => (b.ariaLabel || b.textContent?.trim()) === name);
  expect(button, name).toBeDefined();
  act(() => button!.click());
}

it("opens the story from the root layout without starting a session or requesting work", async () => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://fixture.convex.cloud");
  const request = vi.fn(async () => Response.json({ sid: "reader" }));
  vi.stubGlobal("fetch", request);
  const doc = document.implementation.createHTMLDocument();
  const app = createRoot(doc);
  try {
    await act(async () => app.render(RootLayout({ children: await CreationPage() })));
    expect(doc.body.textContent).toContain("Begin reading");
    expect(request).not.toHaveBeenCalled();
  } finally {
    act(() => app.unmount());
    vi.unstubAllEnvs();
  }
});

it("reads exactly Genesis 1:1–2:3 with a painting and a canonical link for every verse", () => {
  click("Begin reading");
  expect(container.textContent).toContain("In the beginning, God created the heavens and the earth.");
  for (let n = 1; n <= 34; n++) {
    const [chapter, verse] = n <= 31 ? [1, n] : [2, n - 31];
    expect(container.querySelector(`a[href="/genesis/${chapter}/${verse}"]`)?.textContent).toContain("Genesis " + chapter + ":" + verse);
    const src = container.querySelector("img")!.getAttribute("src");
    expect(src).toContain("genesis-" + chapter + "-" + verse + ".webp");
    expect(existsSync("public" + src)).toBe(true);
    click(n === 34 ? "Finish story" : "Next verse");
  }
  expect(container.textContent).toContain("Story complete");
  expect(vi.mocked(track).mock.calls.map(([, props]) => props?.action)).toEqual(["start", "finish"]);
  expect(container.querySelector(`a[href="/genesis/2/4"]`)).toBeTruthy();
  click("Read again");
  expect(container.textContent).toContain("Genesis 1:1");
});

it("resumes after reopening and can start over from the cover", async () => {
  click("Begin reading");
  expect(document.activeElement?.textContent).toContain("Genesis 1:1");
  act(() => root.unmount());
  await renderStory();
  click("Resume reading");
  expect(track).toHaveBeenLastCalledWith("story_action", { story: "in-the-beginning", action: "resume" });
  click("Next verse");
  act(() => root.unmount());
  await renderStory();
  click("Resume reading");
  expect(container.textContent).toContain("Genesis 1:2");
  act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  click("Start over");
  expect(container.textContent).toContain("Genesis 1:1");
});

it("keeps reading without storage and copies only the story cover address", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  vi.stubGlobal("localStorage", undefined);
  click("Begin reading");
  click("Next verse");
  expect(container.textContent).toContain("Genesis 1:2");
  await act(async () => { click("Share story"); });
  expect(writeText).toHaveBeenCalledWith(window.location.origin + "/stories/in-the-beginning");
  expect(container.textContent).toContain("Link copied");
});

it("uses the selected translation and falls back as a whole if the final verse is missing", async () => {
  preferences.set("visibible-translation", { value: "kjv" });
  let complete = true;
  vi.stubGlobal("fetch", async (url: string) => {
    const chapter = Number(url.split("/").at(-1));
    const length = chapter === 1 ? 31 : complete ? 3 : 2;
    return Response.json({
      translation: { identifier: "kjv", name: "King James Version" },
      verses: Array.from({ length }, (_, i) => ({
        book_id: "GEN", chapter, verse: i + 1, text: "Selected translation " + (i + 1),
      })),
    });
  });
  act(() => root.unmount());
  await renderStory();
  click("Begin reading");
  expect(container.textContent).toContain("Genesis 1:1 · KJV");
  expect(container.textContent).toContain("Selected translation 1");
  complete = false;
  act(() => root.unmount());
  await renderStory();
  expect(container.textContent).toContain("Selected translation unavailable");
  click("Resume reading");
  expect(container.textContent).toContain("Genesis 1:1 · WEB");
});
