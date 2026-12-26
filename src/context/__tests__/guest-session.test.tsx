// @vitest-environment jsdom
import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { GuestSessionProvider, useGuestSession } from "../guest-session-context";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

it("lets a new visitor land on the page without opening the credits dialog", async () => {
  vi.useFakeTimers();
  window.history.replaceState(null, "", "/genesis/1/1");
  vi.stubGlobal("localStorage", { getItem: vi.fn(() => null), setItem: vi.fn() });
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ sid: null, status: "missing" }))
    .mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; })));
  function Probe() {
    const guest = useGuestSession();
    return createElement("span", null, `${guest.sid}:${guest.isBuyModalOpen}`);
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(GuestSessionProvider, null, createElement(Probe))));
    // A trip through the story remounts the reader while the first session cookie is pending.
    await act(async () => root.render(<GuestSessionProvider key="return"><Probe /></GuestSessionProvider>));
    await act(async () => finish(Response.json({ sid: "fresh", tier: "paid", credits: 0 })));
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(container.textContent).toBe("fresh:false");
    expect(localStorage.setItem).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

it("keeps established identity available during background renewal and clears it on invalid access", async () => {
  let current: ReturnType<typeof useGuestSession>;
  function Probe() {
    const guest = useGuestSession();
    useLayoutEffect(() => { current = guest; }, [guest]);
    return createElement("span", null, `${guest.sid}:${guest.isLoading}`);
  }
  let resolveInitial!: (response: Response) => void;
  let resolveRenewal!: (response: Response) => void;
  const fetcher = vi.fn()
    .mockReturnValueOnce(new Promise<Response>(resolve => { resolveInitial = resolve; }))
    .mockReturnValueOnce(new Promise<Response>(resolve => { resolveRenewal = resolve; }));
  vi.stubGlobal("fetch", fetcher);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(GuestSessionProvider, null, createElement(Probe))));
    expect(container.textContent).toBe("null:true");
    await act(async () => resolveInitial(Response.json({ sid: "owner", tier: "paid", credits: 100 })));
    expect(container.textContent).toBe("owner:false");
    let renewal!: Promise<void>;
    act(() => { renewal = current.refetch(); });
    expect(container.textContent).toBe("owner:false");
    await act(async () => {
      resolveRenewal(Response.json({ sid: null, status: "invalid", invalidReason: "expired" }));
      await renewal;
    });
    expect(container.textContent).toBe("null:false");
    expect(current!.error).toContain("expired");
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
  }
});

it("keeps a standalone reader session-free when the tab regains focus", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ sid: "unwanted" }));
  vi.stubGlobal("fetch", fetcher);
  let guest!: ReturnType<typeof useGuestSession>;
  function Probe() {
    const session = useGuestSession();
    useLayoutEffect(() => { guest = session; }, [session]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<GuestSessionProvider enabled={false}><Probe /></GuestSessionProvider>));
    await act(async () => guest.refetch());
    expect(fetcher).not.toHaveBeenCalled();
    expect(guest).toMatchObject({ sid: null, isLoading: false });
  } finally {
    act(() => root.unmount());
  }
});
