/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuyCreditsModal } from "@/components/buy-credits-modal";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const session = vi.hoisted(() => ({ isBuyModalOpen: true, closeBuyModal: () => {}, credits: 0, tier: "free" }));
vi.mock("@/context/session-context", () => ({ useSession: () => session }));
vi.mock("@/lib/analytics", () => ({
  trackCreditsModalOpened: vi.fn(),
  trackCreditsModalClosed: vi.fn(),
  trackInvoiceCreated: vi.fn(),
  trackInvoiceCopied: vi.fn(),
  trackInvoiceCancelled: vi.fn(),
  trackPaymentCompleted: vi.fn(),
  trackPaymentExpired: vi.fn(),
}));

vi.mock("qrcode", () => ({ default: { toDataURL: async () => "" } }));

describe("purchase intent across retries", () => {
  let container: HTMLDivElement;
  let root: Root;
  let invoiceAnswers: Array<() => Promise<Response>>;
  let sentIntents: string[];

  beforeEach(() => {
    const memoryStorage = () => {
      const store = new Map<string, string>();
      return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    };
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("sessionStorage", memoryStorage());
    invoiceAnswers = [];
    sentIntents = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      if (!url.startsWith("/api/invoice")) return Promise.resolve({ json: () => Promise.resolve({ models: [] }) } as Response);
      if (url === "/api/invoice") sentIntents.push(JSON.parse(String(init?.body)).intentId);
      return invoiceAnswers.shift()!();
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function click(label: string) {
    const button = Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.includes(label));
    if (!button) throw new Error(`No "${label}" button in: ${document.body.textContent}`);
    await act(async () => button.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
  const answer = (status: number, body: unknown) => () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  it("ignores a late payment response after cancelling and starting another purchase", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const invoice = (invoiceId: string) => answer(200, {
      invoiceId, bolt11: invoiceId, expiresAt: Date.now() + 60_000, amountUsd: 3, amountSats: 1000, credits: 300,
    });
    let finish!: (response: Response) => void;
    invoiceAnswers.push(invoice("first"), () => new Promise(resolve => { finish = resolve; }), invoice("second"));
    await act(async () => root.render(<BuyCreditsModal />));
    await click("Buy 300 Credits");
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await click("Cancel and go back");
    await click("Buy 300 Credits");
    await act(async () => finish(Response.json({ status: "paid" })));
    expect(document.body.textContent).toContain("Waiting for payment");
    expect(document.body.textContent).toContain("second");
  });

  it("keeps the intent until the server settles its outcome", async () => {
    await act(async () => root.render(<BuyCreditsModal />));

    invoiceAnswers.push(
      () => Promise.reject(new TypeError("Failed to fetch")),
      answer(429, { error: "Too many invoice creation requests" }),
      answer(500, { error: "Failed to create invoice" }),
      answer(409, { error: "Still being created", code: "invoice_in_progress" }),
      answer(409, { error: "Could not confirm", code: "invoice_unresolved" }),
      answer(409, { error: "Different bundle", code: "invoice_intent_conflict" }),
      answer(400, { error: "Unsupported credit bundle" }),
    );
    await click("Buy 300 Credits");
    for (let retry = 0; retry < 4; retry++) await click("Try Again");
    expect(document.body.textContent).toContain("Could not confirm");
    await click("Try Again");
    await click("Try Again");

    expect(sentIntents).toHaveLength(7);
    expect(sentIntents[0]).toMatch(/^[0-9a-f-]{36}$/);
    // A lost response, a rate limit, a server error and "still being created" settle nothing.
    expect(sentIntents.slice(1, 5)).toEqual(Array(4).fill(sentIntents[0]));
    // "Unresolved" ended the first intent, and "conflict" ended the second.
    expect(sentIntents[5]).not.toBe(sentIntents[0]);
    expect(sentIntents[6]).not.toBe(sentIntents[5]);
  });

  it("keeps polling past local expiry while a payment is settling and completes on late settlement", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    invoiceAnswers.push(
      answer(200, {
        invoiceId: "late-settle", bolt11: "lnbc-late", expiresAt: Date.now() + 2_000, amountUsd: 3, amountSats: 1000, credits: 300,
      }),
      answer(200, { status: "pending", settling: true }),
      answer(200, { status: "paid" }),
    );
    await act(async () => root.render(<BuyCreditsModal />));
    await click("Buy 300 Credits");
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.body.textContent).not.toContain("Invoice expired");
    expect(document.body.textContent).not.toContain("Try Again");
    expect(document.body.textContent).toContain("confirming settlement");
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.body.textContent).toContain("Payment Received!");
  });

  it("marks an invoice expired only after the server confirms expiry past the countdown", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    let resolveStatus!: (response: Response) => void;
    invoiceAnswers.push(
      answer(200, {
        invoiceId: "really-expired", bolt11: "lnbc-expired", expiresAt: Date.now() + 2_000, amountUsd: 3, amountSats: 1000, credits: 300,
      }),
      () => new Promise(resolve => { resolveStatus = resolve; }),
    );
    await act(async () => root.render(<BuyCreditsModal />));
    await click("Buy 300 Credits");
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.body.textContent).toContain("Checking final payment status");
    expect(document.body.textContent).not.toContain("Invoice expired");
    await act(async () => resolveStatus(Response.json({ status: "expired" })));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.body.textContent).toContain("Invoice expired. Please try again.");
  });
});
