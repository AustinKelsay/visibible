/* @vitest-environment jsdom */

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LazyBoundary, resettableLazy } from "@/components/lazy-boundary";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("LazyBoundary and resettableLazy", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  it("shows a loading status while pending, catches a failed chunk, and recovers on retry without losing surrounding state", async () => {
    let attempt = 0;
    let resolveSecond!: (mod: { default: () => React.ReactElement }) => void;
    const Panel = resettableLazy(() => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(new Error("ChunkLoadError: Loading chunk failed"));
      return new Promise<{ default: () => React.ReactElement }>((resolve) => { resolveSecond = resolve; });
    });

    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <div>
          <p data-verse>In the beginning</p>
          {open && (
            <LazyBoundary label="Contents" onRetry={Panel.reset} onClose={() => setOpen(false)}>
              <Panel />
            </LazyBoundary>
          )}
        </div>
      );
    }

    await act(async () => root.render(<Harness />));
    await flush();

    // Surrounding verse survives; localized error dialog appears.
    expect(container.querySelector("[data-verse]")?.textContent).toBe("In the beginning");
    const alertDialog = container.querySelector('[role="alertdialog"]');
    expect(alertDialog).not.toBeNull();
    expect(alertDialog?.textContent).toContain("Couldn’t load Contents");

    // Retrying resets the cached lazy rejection and shows the loading status while fetching.
    const retry = [...container.querySelectorAll("button")].find((b) => b.textContent === "Try again")!;
    await act(async () => retry.click());
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Loading Contents");

    await act(async () => {
      resolveSecond({ default: () => <div data-loaded>Contents ready</div> });
    });
    await flush();
    expect(container.querySelector("[data-loaded]")?.textContent).toBe("Contents ready");
    expect(attempt).toBe(2);
  });

  it("dismisses a failed control via Close and retries fresh when reopened", async () => {
    let attempt = 0;
    const Panel = resettableLazy(() => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(new Error("offline"));
      return Promise.resolve({ default: () => <div data-loaded>Loaded on reopen</div> });
    });

    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>Reopen</button>
          {open && (
            <LazyBoundary label="Look" onRetry={Panel.reset} onClose={() => setOpen(false)}>
              <Panel />
            </LazyBoundary>
          )}
        </div>
      );
    }

    await act(async () => root.render(<Harness />));
    await flush();
    expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();

    const close = [...container.querySelectorAll("button")].find((b) => b.textContent === "Close")!;
    await act(async () => close.click());
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();

    const reopen = [...container.querySelectorAll("button")].find((b) => b.textContent === "Reopen")!;
    await act(async () => reopen.click());
    await flush();
    expect(container.querySelector("[data-loaded]")?.textContent).toBe("Loaded on reopen");
    expect(attempt).toBe(2);
  });

  it("swallows failures silently for optional background chunks without crashing the reader", async () => {
    const Prompt = resettableLazy(() => Promise.reject(new Error("chunk failed")));
    await act(async () => root.render(
      <div>
        <p data-verse>Still reading</p>
        <LazyBoundary label="Feedback prompt" silent onRetry={Prompt.reset}>
          <Prompt />
        </LazyBoundary>
      </div>,
    ));
    await flush();
    expect(container.querySelector("[data-verse]")?.textContent).toBe("Still reading");
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });
});
