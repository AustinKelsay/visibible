/* @vitest-environment jsdom */

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VersePage from "./verse-fixture";
import { clearBibleApiCache } from "@/lib/bible-api";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const push = vi.fn();
let failLook = true;

vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  useRouter: () => ({ push, prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, onClick, ...props }: { href: string; children: ReactNode; onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void }) => (
    <a href={href} {...props} onClick={(event) => { onClick?.(event); event.preventDefault(); push(href); }}>{children}</a>
  ),
}));
vi.mock("convex/react", async () => {
  const { answerPictureRead } = await import("./fake-picture-reads");
  return {
    useQuery: (query: Parameters<typeof answerPictureRead>[1], args: unknown) => (args === "skip" ? undefined : answerPictureRead([], query, args, null)),
    useMutation: () => vi.fn(async () => ({ success: true })),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  };
});
vi.mock("@/components/convex-client-provider", () => ({ useConvexEnabled: () => false }));
vi.mock("@/context/preferences-context", () => ({ usePreferences: () => ({ artStyle: "classical", translation: "web", textSize: "medium", autoGenerate: false, setAutoGenerate: vi.fn() }) }));
vi.mock("@/context/session-context", () => ({ useSession: () => ({ guestSid: "guest", sid: "guest", tier: "paid", credits: 100, isLoading: false, buyCredits: vi.fn() }) }));
vi.mock("@/lib/analytics");
vi.mock("@/components/spread/look", () => ({
  LookLayer: () => {
    if (failLook) throw new Error("ChunkLoadError: look chunk failed");
    return <div role="dialog" aria-label="Look">Look controls</div>;
  },
}));

describe("lazy reader layer failure recovery", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    clearBibleApiCache();
    push.mockReset();
    failLook = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({ quote: null, free: { available: true, remaining: 1 } }))));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  it("keeps the verse readable when a lazy layer fails, lets Close restore arrow turns, and recovers on retry", async () => {
    const page = await VersePage({ params: Promise.resolve({ book: "john", chapter: "1", verse: "5" }) });
    await act(async () => { root.render(page); });
    await flush();

    const lookButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "Look")!;
    await act(async () => lookButton.click());
    await flush();

    // Verse text stays mounted and visible while localized recovery dialog shows.
    expect(container.querySelector("article")?.textContent).toContain("light shines in the darkness");
    const alert = container.querySelector('[role="alertdialog"]');
    expect(alert?.textContent).toContain("Couldn’t load Look");

    // Closing the failed layer restores keyboard page-turn navigation.
    const closeButton = [...alert!.querySelectorAll("button")].find((b) => b.textContent === "Close")!;
    await act(async () => closeButton.click());
    await flush();
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    });
    expect(push).toHaveBeenCalledWith("/john/1/6");

    // Reopening and retrying once the chunk succeeds renders Look cleanly.
    await act(async () => lookButton.click());
    await flush();
    expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();
    failLook = false;
    const retryButton = [...container.querySelectorAll("button")].find((b) => b.textContent === "Try again")!;
    await act(async () => retryButton.click());
    await flush();
    expect(container.querySelector('[role="dialog"][aria-label="Look"]')?.textContent).toContain("Look controls");
  });
});
