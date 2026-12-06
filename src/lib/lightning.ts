/**
 * Lightning client for credit invoices.
 * Uses the LNURL-pay server behind pay@visibible.com, which fronts the receiving LND node.
 * When that server cannot make an invoice and `STRIKE_API_KEY` is set, the invoice comes from
 * Strike's Invoices API instead, and its state is read from Strike.
 */
import { decode } from "light-bolt11-decoder";

export type LightningInvoiceState = "OPEN" | "SETTLED" | "CANCELED" | "ACCEPTED";

const INVOICE_STATES: readonly string[] = ["OPEN", "SETTLED", "CANCELED", "ACCEPTED"];

export interface LightningInvoice {
  bolt11: string;
  paymentHash: string; // hex
  expiresAt: number; // unix ms, from the invoice itself
  strikeInvoiceId?: string; // set when Strike made the invoice; its state is read there
}

const STRIKE_API_URL = "https://api.strike.me/v1";
const STRIKE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_TIMEOUT_MS = 10_000;
/** Total upstream budget for invoice creation, leaving headroom inside Convex's 30s in-progress window. */
const CREATE_INVOICE_DEADLINE_MS = 25_000;

function getPayUrl(): string {
  const payUrl = process.env.LNURL_PAY_URL;

  if (!payUrl) {
    throw new Error("LNURL_PAY_URL must be set");
  }

  return payUrl.replace(/\/+$/, "");
}

/**
 * The LNURL-pay server itself refused the request (`{"status":"ERROR"}`), so it made no
 * invoice. Every other failure of an invoice request leaves that unknown: no connection, a
 * timeout, a gateway's error page, or a success that cannot be used.
 */
export class LightningRefusedError extends Error {
  readonly refused = true;
}

async function getLnurlJson(url: URL): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;

  if (body?.status === "ERROR") {
    throw new LightningRefusedError(`Lightning request failed: ${body.reason ?? response.status}`);
  }
  if (!response.ok || !body) {
    throw new Error(`Lightning request failed: ${response.status}`);
  }

  return body;
}

function getStrikeApiKey(): string | null {
  const key = process.env.STRIKE_API_KEY?.trim();
  return key || null;
}

/**
 * Create a Lightning invoice through the LNURL-pay callback, or through Strike when that fails
 * (or is not configured) and `STRIKE_API_KEY` is set. Only the returned invoice is ever shown,
 * so an invoice the first server may have made without answering is never paid.
 * The error is a LightningRefusedError only when every server asked refused, so none made an invoice.
 * @param amountSats - Invoice amount in satoshis
 * @param comment - Sent to the LNURL-pay callback (LUD-12) or as Strike's invoice description
 */
export async function createLightningInvoice(
  amountSats: number,
  comment: string
): Promise<LightningInvoice> {
  const deadline = Date.now() + CREATE_INVOICE_DEADLINE_MS;
  const strikeApiKey = getStrikeApiKey();
  if (!process.env.LNURL_PAY_URL && strikeApiKey) {
    return createStrikeInvoice(strikeApiKey, amountSats, comment, deadline);
  }

  try {
    return await createLnurlInvoice(amountSats, comment);
  } catch (error) {
    if (!strikeApiKey) throw error;
    try {
      return await createStrikeInvoice(strikeApiKey, amountSats, comment, deadline);
    } catch (strikeError) {
      const message = `${(error as Error).message}; Strike: ${(strikeError as Error).message}`;
      throw error instanceof LightningRefusedError && strikeError instanceof LightningRefusedError
        ? new LightningRefusedError(message)
        : new Error(message);
    }
  }
}

async function createLnurlInvoice(amountSats: number, comment: string): Promise<LightningInvoice> {
  const url = new URL(getPayUrl());
  url.searchParams.set("amount", String(amountSats * 1000));
  url.searchParams.set("comment", comment);

  const { pr } = await getLnurlJson(url);
  if (typeof pr !== "string") {
    throw new Error("Lightning server returned no invoice");
  }

  return readInvoice(pr, amountSats);
}

async function strikeRequest(
  apiKey: string,
  path: string,
  init?: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<Response> {
  return fetch(`${STRIKE_API_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function remainingTimeoutMs(deadline: number): number {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw new Error("Strike request timed out");
  }
  return Math.min(REQUEST_TIMEOUT_MS, remaining);
}

/** Satoshis as Strike's decimal BTC string, and back, using exact integer arithmetic. */
function satsToBtc(sats: number): string {
  if (!Number.isSafeInteger(sats) || sats <= 0) {
    throw new Error("Invalid satoshi amount");
  }
  const whole = Math.floor(sats / 1e8);
  const frac = String(sats % 1e8).padStart(8, "0");
  return `${whole}.${frac}`;
}

function btcToSats(btc: unknown): number {
  if (typeof btc !== "string") return NaN;
  const match = /^(\d+)(?:\.(\d{1,8}))?$/.exec(btc);
  if (!match) return NaN;
  const whole = Number(match[1]);
  const frac = Number((match[2] ?? "").padEnd(8, "0"));
  const sats = whole * 1e8 + frac;
  return Number.isSafeInteger(sats) ? sats : NaN;
}

async function createStrikeInvoice(
  apiKey: string,
  amountSats: number,
  comment: string,
  deadline: number
): Promise<LightningInvoice> {
  const response = await strikeRequest(apiKey, "/invoices", {
    method: "POST",
    body: JSON.stringify({
      amount: { amount: satsToBtc(amountSats), currency: "BTC" },
      description: comment,
    }),
  }, remainingTimeoutMs(deadline));
  const body = await response.json().catch(() => null) as {
    invoiceId?: unknown;
  } | null;

  // A 4xx means Strike checked the request and made no invoice.
  if (response.status >= 400 && response.status < 500) {
    throw new LightningRefusedError(`Strike request failed: ${response.status}`);
  }
  if (!response.ok || !body) {
    throw new Error(`Strike request failed: ${response.status}`);
  }
  if (typeof body.invoiceId !== "string" || !STRIKE_UUID_PATTERN.test(body.invoiceId)) {
    throw new Error("Strike returned no invoice id");
  }
  const strikeInvoiceId = body.invoiceId;

  const quoteResponse = await strikeRequest(apiKey, `/invoices/${strikeInvoiceId}/quote`, {
    method: "POST",
  }, remainingTimeoutMs(deadline));
  const quoteBody = await quoteResponse.json().catch(() => null) as {
    lnInvoice?: unknown;
  } | null;

  if (quoteResponse.status >= 400 && quoteResponse.status < 500) {
    // No Lightning quote was issued; best-effort cancel the unpaid shell invoice within remaining budget.
    const cancelBudget = Math.min(3_000, deadline - Date.now());
    if (cancelBudget > 0) {
      await strikeRequest(apiKey, `/invoices/${strikeInvoiceId}/cancel`, { method: "PATCH" }, cancelBudget).catch(() => {});
    }
    throw new LightningRefusedError(`Strike quote failed: ${quoteResponse.status}`);
  }
  if (!quoteResponse.ok || !quoteBody) {
    throw new Error(`Strike quote failed: ${quoteResponse.status}`);
  }
  if (typeof quoteBody.lnInvoice !== "string") {
    throw new Error("Strike returned no invoice");
  }

  return { ...readInvoice(quoteBody.lnInvoice, amountSats), strikeInvoiceId };
}

function readInvoice(pr: string, amountSats: number): LightningInvoice {
  const decoded = decode(pr);
  const section = (name: string) => decoded.sections.find((s) => s.name === name);
  const amount = section("amount");
  const paymentHash = section("payment_hash");
  const timestamp = section("timestamp");
  const expiry = section("expiry");

  // Credits are granted for this amount, so the invoice must request exactly it.
  if (!amount || !("value" in amount) || amount.value !== String(amountSats * 1000)) {
    throw new Error("Lightning invoice amount does not match");
  }
  if (!paymentHash || !("value" in paymentHash) || typeof paymentHash.value !== "string" ||
      !/^[0-9a-f]{64}$/.test(paymentHash.value)) {
    throw new Error("Lightning invoice has no payment hash");
  }
  if (!timestamp || !("value" in timestamp) || typeof timestamp.value !== "number") {
    throw new Error("Lightning invoice has no timestamp");
  }

  // BOLT 11: an invoice without an expiry tag expires after 3600 seconds.
  const expirySeconds = expiry && "value" in expiry && typeof expiry.value === "number"
    ? expiry.value
    : 3600;

  return {
    bolt11: pr,
    paymentHash: paymentHash.value,
    expiresAt: (timestamp.value + expirySeconds) * 1000,
  };
}

/** Where Strike made an invoice, and the amount it must be denominated for to count as paid. */
export interface StrikeInvoiceRef {
  invoiceId: string;
  amountSats: number;
}

/**
 * Look up an invoice's state by payment hash: on the receiving node, or on Strike when Strike made it.
 * LND never settles a fixed-amount invoice for less than its amount.
 */
export async function lookupLightningInvoiceState(
  paymentHashHex: string,
  strike?: StrikeInvoiceRef
): Promise<LightningInvoiceState> {
  if (strike) return lookupStrikeInvoiceState(strike);

  const url = new URL(`${getPayUrl()}/check`);
  url.searchParams.set("id", paymentHashHex.toLowerCase());

  const { status } = await getLnurlJson(url);
  if (typeof status !== "string" || !INVOICE_STATES.includes(status)) {
    throw new Error("Unexpected Lightning invoice state");
  }

  return status as LightningInvoiceState;
}

/**
 * Strike invoice states map 1-to-1 to LightningInvoiceState:
 * PAID -> SETTLED (after verifying the BTC amount covers the purchase), PENDING -> ACCEPTED,
 * CANCELLED -> CANCELED, UNPAID -> OPEN.
 */
async function lookupStrikeInvoiceState(strike: StrikeInvoiceRef): Promise<LightningInvoiceState> {
  const apiKey = getStrikeApiKey();
  if (!apiKey) throw new Error("STRIKE_API_KEY must be set");
  if (!STRIKE_UUID_PATTERN.test(strike.invoiceId)) throw new Error("Invalid Strike invoice id");

  const response = await strikeRequest(apiKey, `/invoices/${strike.invoiceId}`);
  const body = await response.json().catch(() => null) as {
    state?: unknown;
    amount?: { amount?: unknown; currency?: unknown };
  } | null;
  if (!response.ok || !body) {
    throw new Error(`Strike lookup failed: ${response.status}`);
  }

  switch (body.state) {
    case "PAID": {
      const paidSats = btcToSats(body.amount?.amount);
      if (body.amount?.currency !== "BTC" || !Number.isFinite(paidSats) || paidSats < strike.amountSats) {
        throw new Error("Strike invoice amount does not match");
      }
      return "SETTLED";
    }
    case "PENDING":
      return "ACCEPTED";
    case "CANCELLED":
      return "CANCELED";
    case "UNPAID":
      return "OPEN";
    default:
      throw new Error("Unexpected Strike invoice state");
  }
}

/**
 * Check if Lightning invoices are configured: the LNURL-pay server, Strike, or both.
 */
export function isLightningConfigured(): boolean {
  return !!process.env.LNURL_PAY_URL || !!getStrikeApiKey();
}
