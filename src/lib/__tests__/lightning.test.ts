/**
 * Unit tests for the LNURL-pay Lightning client.
 * Uses a real unpaid 1-sat invoice from the receiving node as a fixture.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLightningInvoice,
  isLightningConfigured,
  lookupLightningInvoiceState,
} from "../lightning";

const PAY_URL = "https://node.example/lnurlp/pay";
const BOLT11 =
  "lnbc10n1p4val22pp5m2djyaf4ud2uzjjsp3lujw8z29tk20wy4w8c8qul555thfxlnu0sdpz2e5hx6tzd93xcefqu2qfggrxd9u8gatjv5cqzzsxqrrsssp5vkqnfpylqccekte07aztrcz8sdu02ffactg53d0ffv20xyky9eps9qxpqysgq4n4fagkqltfphev5qezuy959jsydagt8wzdqdwzskmgaaghxmtexrcm46hr0cdht0jtzpc2qj4l7e2y8d8z8u7cvf286zpzsgtkhz7qpp0jn3m";
// The BOLT11 above with its expiry tag removed and the checksum recomputed (the decoder does not check signatures).
const BOLT11_NO_EXPIRY =
  "lnbc10n1p4val22pp5m2djyaf4ud2uzjjsp3lujw8z29tk20wy4w8c8qul555thfxlnu0sdpz2e5hx6tzd93xcefqu2qfggrxd9u8gatjv5cqzzssp5vkqnfpylqccekte07aztrcz8sdu02ffactg53d0ffv20xyky9eps9qxpqysgq4n4fagkqltfphev5qezuy959jsydagt8wzdqdwzskmgaaghxmtexrcm46hr0cdht0jtzpc2qj4l7e2y8d8z8u7cvf286zpzsgtkhz7qpql4dz5";
const PAYMENT_HASH = "da9b227535e355c14a500c7fc938e25157653dc4ab8f83839fa528bba4df9f1f";

const fetchMock = vi.fn();

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.stubEnv("LNURL_PAY_URL", PAY_URL);
  vi.stubEnv("STRIKE_API_KEY", "");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("createLightningInvoice", () => {
  it("requests the amount in msats and reads hash and expiry from the invoice", async () => {
    fetchMock.mockResolvedValue(reply({ pr: BOLT11, routes: [], status: "OK" }));

    const invoice = await createLightningInvoice(1, "credits abc");

    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(`${url.origin}${url.pathname}`).toBe(PAY_URL);
    expect(url.searchParams.get("amount")).toBe("1000");
    expect(url.searchParams.get("comment")).toBe("credits abc");
    expect(invoice).toEqual({
      bolt11: BOLT11,
      paymentHash: PAYMENT_HASH,
      expiresAt: (1791950154 + 3600) * 1000,
    });
  });

  it("uses the one-hour default when the invoice has no expiry tag", async () => {
    fetchMock.mockResolvedValue(reply({ pr: BOLT11_NO_EXPIRY, routes: [], status: "OK" }));

    const invoice = await createLightningInvoice(1, "credits abc");

    expect(invoice.expiresAt).toBe((1791950154 + 3600) * 1000);
  });

  it("rejects an invoice for a different amount", async () => {
    fetchMock.mockResolvedValue(reply({ pr: BOLT11, routes: [], status: "OK" }));

    await expect(createLightningInvoice(2, "credits abc")).rejects.toThrow("amount does not match");
  });

  it("surfaces LNURL errors", async () => {
    fetchMock.mockResolvedValue(reply({ status: "ERROR", reason: "amount out of range" }, 400));

    await expect(createLightningInvoice(1, "credits abc")).rejects.toThrow("amount out of range");
  });
});

describe("refused requests", () => {
  it("marks only the pay server's own refusal, which means no invoice was made", async () => {
    fetchMock.mockResolvedValue(reply({ status: "ERROR", reason: "amount out of range" }, 400));
    await expect(createLightningInvoice(1, "credits a")).rejects.toMatchObject({
      refused: true, message: "Lightning request failed: amount out of range",
    });
  });

  it.each([
    ["no answer", () => Promise.reject(new TypeError("fetch failed"))],
    ["a gateway's error page", () => Promise.resolve(new Response("<html>504 Gateway Time-out</html>", { status: 504 }))],
    ["a success it cannot read", () => Promise.resolve(new Response("<html>ok</html>", { status: 200 }))],
    ["a success without an invoice", () => Promise.resolve(reply({ status: "OK", routes: [] }))],
    ["an invoice for another amount", () => Promise.resolve(reply({ pr: BOLT11, routes: [], status: "OK" }))],
  ])("does not mark %s, since an invoice may exist", async (_name, answer) => {
    fetchMock.mockImplementation(answer);
    const error = await createLightningInvoice(2, "credits a").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as { refused?: boolean }).refused).toBeUndefined();
  });
});

describe("lookupLightningInvoiceState", () => {
  it("checks the payment hash against the node", async () => {
    fetchMock.mockResolvedValue(reply({ status: "SETTLED" }));

    await expect(lookupLightningInvoiceState(PAYMENT_HASH.toUpperCase())).resolves.toBe("SETTLED");
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${PAY_URL}/check?id=${PAYMENT_HASH}`);
  });

  it("rejects unknown states", async () => {
    fetchMock.mockResolvedValue(reply({ status: "PAID" }));

    await expect(lookupLightningInvoiceState(PAYMENT_HASH)).rejects.toThrow("Unexpected");
  });

  it("fails when the node cannot look up the invoice", async () => {
    fetchMock.mockResolvedValue(reply({ status: "ERROR", reason: "lookup failed" }, 502));

    await expect(lookupLightningInvoiceState(PAYMENT_HASH)).rejects.toThrow("lookup failed");
  });
});

describe("isLightningConfigured", () => {
  it("requires LNURL_PAY_URL or STRIKE_API_KEY", () => {
    expect(isLightningConfigured()).toBe(true);
    vi.stubEnv("LNURL_PAY_URL", "");
    expect(isLightningConfigured()).toBe(false);
    vi.stubEnv("STRIKE_API_KEY", "strike-key");
    expect(isLightningConfigured()).toBe(true);
  });
});

const STRIKE_INVOICE_ID = "3a1e8b5c-1f2d-4c6e-9a7b-0d4e5f6a7b8c";
const STRIKE = { invoiceId: STRIKE_INVOICE_ID, amountSats: 1 };

function strikeInvoiceCreated(amount = "0.00000001") {
  return reply({ invoiceId: STRIKE_INVOICE_ID, state: "UNPAID", amount: { amount, currency: "BTC" } }, 201);
}

function strikeQuoted(lnInvoice = BOLT11) {
  return reply({ quoteId: "63388ded-d6e9-4c6a-ae0e-d579cf638735", lnInvoice }, 201);
}

function strikeInvoiceStatus(state: string, amount = "0.00000001", currency = "BTC") {
  return reply({ invoiceId: STRIKE_INVOICE_ID, state, amount: { amount, currency } });
}

describe("Strike fallback", () => {
  beforeEach(() => {
    vi.stubEnv("STRIKE_API_KEY", " strike-key \n");
  });

  it("asks Strike for a fixed BTC invoice and quote when the pay server does not answer", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(strikeInvoiceCreated())
      .mockResolvedValueOnce(strikeQuoted());

    const invoice = await createLightningInvoice(1, "credits abc");

    expect(invoice).toEqual({
      bolt11: BOLT11,
      paymentHash: PAYMENT_HASH,
      expiresAt: (1791950154 + 3600) * 1000,
      strikeInvoiceId: STRIKE_INVOICE_ID,
    });
    const [createUrl, createInit] = fetchMock.mock.calls[1];
    expect(createUrl).toBe("https://api.strike.me/v1/invoices");
    expect(createInit.method).toBe("POST");
    expect(createInit.headers.Authorization).toBe("Bearer strike-key");
    expect(JSON.parse(createInit.body)).toEqual({
      amount: { amount: "0.00000001", currency: "BTC" },
      description: "credits abc",
    });
    const [quoteUrl, quoteInit] = fetchMock.mock.calls[2];
    expect(quoteUrl).toBe(`https://api.strike.me/v1/invoices/${STRIKE_INVOICE_ID}/quote`);
    expect(quoteInit.method).toBe("POST");
    expect(quoteInit.headers.Authorization).toBe("Bearer strike-key");
  });

  it("does not ask Strike while the pay server makes invoices", async () => {
    fetchMock.mockResolvedValue(reply({ pr: BOLT11, routes: [], status: "OK" }));

    const invoice = await createLightningInvoice(1, "credits abc");

    expect(invoice.strikeInvoiceId).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("goes straight to Strike when there is no pay server", async () => {
    vi.stubEnv("LNURL_PAY_URL", "");
    fetchMock.mockResolvedValueOnce(strikeInvoiceCreated()).mockResolvedValueOnce(strikeQuoted());

    await expect(createLightningInvoice(1, "credits abc")).resolves.toMatchObject({ strikeInvoiceId: STRIKE_INVOICE_ID });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects a Strike invoice for a different amount", async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(strikeInvoiceCreated("0.00000002"))
      .mockResolvedValueOnce(strikeQuoted());

    await expect(createLightningInvoice(2, "credits abc")).rejects.toThrow("amount does not match");
  });

  it("is refused only when both servers refused", async () => {
    fetchMock.mockResolvedValueOnce(reply({ status: "ERROR", reason: "node offline" }, 500))
      .mockResolvedValueOnce(reply({ data: { code: "UNAUTHORIZED" } }, 401));
    await expect(createLightningInvoice(1, "credits a")).rejects.toMatchObject({
      refused: true, message: "Lightning request failed: node offline; Strike: Strike request failed: 401",
    });

    // A 4xx on quote generation cancels the unpaid shell invoice and counts as refused.
    fetchMock.mockResolvedValueOnce(reply({ status: "ERROR", reason: "node offline" }, 500))
      .mockResolvedValueOnce(strikeInvoiceCreated())
      .mockResolvedValueOnce(reply({ data: { code: "FORBIDDEN" } }, 403))
      .mockResolvedValueOnce(strikeInvoiceStatus("CANCELLED"));
    await expect(createLightningInvoice(1, "credits a")).rejects.toMatchObject({
      refused: true, message: "Lightning request failed: node offline; Strike: Strike quote failed: 403",
    });
    expect(fetchMock.mock.calls.at(-1)?.[0]).toBe(`https://api.strike.me/v1/invoices/${STRIKE_INVOICE_ID}/cancel`);

    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(reply({ data: { code: "UNAUTHORIZED" } }, 401));
    const error = await createLightningInvoice(1, "credits a").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as { refused?: boolean }).refused).toBeUndefined();

    fetchMock.mockResolvedValueOnce(reply({ status: "ERROR", reason: "node offline" }, 500))
      .mockResolvedValueOnce(new Response("<html>502</html>", { status: 502 }));
    const unknown = await createLightningInvoice(1, "credits a").catch((e: unknown) => e);
    expect((unknown as { refused?: boolean }).refused).toBeUndefined();

    fetchMock.mockResolvedValueOnce(reply({ status: "ERROR", reason: "node offline" }, 500))
      .mockResolvedValueOnce(strikeInvoiceCreated())
      .mockResolvedValueOnce(new Response("<html>502</html>", { status: 502 }));
    const quoteUnknown = await createLightningInvoice(1, "credits a").catch((e: unknown) => e);
    expect((quoteUnknown as { refused?: boolean }).refused).toBeUndefined();
  });

  it.each([
    ["PAID", "0.00000001", "SETTLED"],
    ["PAID", "0.000001", "SETTLED"],
    ["PENDING", "0.00000001", "ACCEPTED"],
    ["CANCELLED", "0.00000001", "CANCELED"],
    ["UNPAID", "0.00000001", "OPEN"],
  ])("reads Strike %s (%s BTC) as %s", async (strikeState, amount, state) => {
    fetchMock.mockResolvedValue(strikeInvoiceStatus(strikeState, amount));

    await expect(lookupLightningInvoiceState(PAYMENT_HASH.toUpperCase(), STRIKE)).resolves.toBe(state);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://api.strike.me/v1/invoices/${STRIKE_INVOICE_ID}`);
    expect(init.headers.Authorization).toBe("Bearer strike-key");
  });

  it("refuses to settle a PAID Strike invoice with an unexpected, missing, or malformed amount or currency", async () => {
    fetchMock.mockResolvedValueOnce(strikeInvoiceStatus("PAID", "0.00000000", "BTC"));
    await expect(lookupLightningInvoiceState(PAYMENT_HASH, STRIKE)).rejects.toThrow("amount does not match");

    fetchMock.mockResolvedValueOnce(strikeInvoiceStatus("PAID", "1.00", "USD"));
    await expect(lookupLightningInvoiceState(PAYMENT_HASH, STRIKE)).rejects.toThrow("amount does not match");

    fetchMock.mockResolvedValueOnce(reply({ invoiceId: STRIKE_INVOICE_ID, state: "PAID", amount: { amount: "invalid", currency: "BTC" } }));
    await expect(lookupLightningInvoiceState(PAYMENT_HASH, STRIKE)).rejects.toThrow("amount does not match");

    fetchMock.mockResolvedValueOnce(reply({ invoiceId: STRIKE_INVOICE_ID, state: "PAID" }));
    await expect(lookupLightningInvoiceState(PAYMENT_HASH, STRIKE)).rejects.toThrow("amount does not match");

    fetchMock.mockResolvedValueOnce(strikeInvoiceStatus("PAID", "0.000000001", "BTC"));
    await expect(lookupLightningInvoiceState(PAYMENT_HASH, STRIKE)).rejects.toThrow("amount does not match");
  });

  it("rejects unknown Strike invoice states", async () => {
    fetchMock.mockResolvedValue(strikeInvoiceStatus("EXPIRED"));

    await expect(lookupLightningInvoiceState(PAYMENT_HASH, STRIKE)).rejects.toThrow("Unexpected Strike invoice state");
  });

  it("bounds sequential fallback requests inside the 25s total deadline", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = 1_791_950_154_000;
    vi.setSystemTime(start);
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    try {
      fetchMock
        .mockImplementationOnce(async () => { vi.setSystemTime(start + 10_000); throw new TypeError("timeout"); })
        .mockImplementationOnce(async () => { vi.setSystemTime(start + 19_900); return strikeInvoiceCreated(); })
        .mockResolvedValueOnce(strikeQuoted());

      await expect(createLightningInvoice(1, "credits slow")).resolves.toMatchObject({ strikeInvoiceId: STRIKE_INVOICE_ID });
      // Tower gets 10s, Strike create gets 10s (15s left), Strike quote is capped to the 5.1s remaining.
      expect(timeoutSpy.mock.calls.map(([ms]) => ms)).toEqual([10_000, 10_000, 5_100]);

      // If the 25s budget is already exhausted before quote starts, abort before issuing the quote call.
      fetchMock.mockReset();
      vi.setSystemTime(start);
      fetchMock
        .mockImplementationOnce(async () => { vi.setSystemTime(start + 15_000); throw new TypeError("timeout"); })
        .mockImplementationOnce(async () => { vi.setSystemTime(start + 25_100); return strikeInvoiceCreated(); });

      const err = await createLightningInvoice(1, "credits expired").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toContain("Strike request timed out");
      expect((err as { refused?: boolean }).refused).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      timeoutSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("fails when Strike cannot look up the invoice", async () => {
    fetchMock.mockResolvedValue(reply({ data: { code: "NOT_FOUND" } }, 404));

    await expect(lookupLightningInvoiceState(PAYMENT_HASH, STRIKE)).rejects.toThrow("Strike lookup failed: 404");
  });
});
