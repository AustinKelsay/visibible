import { invoiceAccess } from "./access";
import { creditBundle, DEFAULT_BUNDLE } from "@/lib/credit-bundles";
import { NextResponse } from "next/server";
import { getBtcPrice, usdToSats } from "@/lib/btc-price";
import { createLightningInvoice } from "@/lib/lightning";
import { createRequestObservabilityContext, emitMetric, logApiFailure, logWarn, redactSid } from "@/lib/observability";
import { readTextBodyWithLimit, PayloadTooLargeError } from "@/lib/request-body";
import { api } from "../../../../convex/_generated/api";

const MAX_INVOICE_BODY_SIZE = 10_000;

const INTENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function unresolvedResponse(intentId: string): NextResponse {
  return NextResponse.json(
    {
      error: "We could not confirm that an invoice was created. You have not been charged. Please start a new purchase.",
      code: "invoice_unresolved", reference: intentId,
    },
    { status: 409 });
}

export async function POST(request: Request): Promise<NextResponse> {
  const requestContext = createRequestObservabilityContext(request, "/api/invoice");
  let rawBody: string;
  try {
    rawBody = await readTextBodyWithLimit(request, MAX_INVOICE_BODY_SIZE);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: `Invoice request body exceeds ${MAX_INVOICE_BODY_SIZE} bytes.` }, { status: 413 });
    }
    return NextResponse.json({ error: "Failed to read request body" }, { status: 400 });
  }
  let body: { amountUsd?: unknown; intentId?: unknown };
  try {
    body = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  const bundle = creditBundle(body.amountUsd ?? DEFAULT_BUNDLE.amountUsd);
  if (!bundle) return NextResponse.json({ error: "Unsupported credit bundle" }, { status: 400 });
  const { amountUsd } = bundle;
  if (body.intentId !== undefined && (typeof body.intentId !== "string" || !INTENT_ID_PATTERN.test(body.intentId))) {
    return NextResponse.json({ error: "Invalid purchase intent" }, { status: 400 });
  }
  const intentId = body.intentId?.toLowerCase() ?? crypto.randomUUID();
  const access = await invoiceAccess(request, requestContext, "invoice");
  if (access instanceof Response) return access as NextResponse;
  const { convex, serverSecret, sid, withSessionRefresh } = access;
  try {
    // Save the intent before the Lightning call. The invoice id goes in the callback's comment for linking.
    // A repeated intent is answered from what was saved, so it needs no fresh price.
    const intent = { sid, intentId, invoiceId: crypto.randomUUID(), amountUsd, serverSecret };
    let begun = await convex.mutation(api.invoices.beginInvoice, intent);
    if (begun.outcome === "quote") {
      const amountSats = usdToSats(amountUsd, await getBtcPrice());
      begun = await convex.mutation(api.invoices.beginInvoice, { ...intent, amountSats });
    }
    if (begun.outcome === "quote") throw new Error("Purchase intent was not saved");
    if (begun.outcome === "existing") return withSessionRefresh(NextResponse.json(begun.invoice));
    if (begun.outcome === "in_progress") {
      return withSessionRefresh(NextResponse.json(
        { error: "This invoice is still being created. Please try again in a moment.", code: "invoice_in_progress" },
        { status: 409, headers: { "Retry-After": "3" } }
      ));
    }
    if (begun.outcome === "conflict") {
      return withSessionRefresh(NextResponse.json(
        { error: "This purchase was started for a different credit bundle.", code: "invoice_intent_conflict" },
        { status: 409 }
      ));
    }
    if (begun.outcome === "unresolved") {
      logWarn("invoice.intent_unresolved", { route: requestContext.route, requestId: requestContext.requestId, sid: redactSid(sid), intentId });
      return withSessionRefresh(unresolvedResponse(intentId));
    }
    const { invoiceId } = begun;
    let lightningInvoice;
    try {
      lightningInvoice = await createLightningInvoice(begun.amountSats, `credits ${invoiceId}`);
    } catch (error) {
      // Only the pay server's own refusal means no invoice exists. Anything else may have made one.
      const refused = (error as { refused?: unknown } | null)?.refused === true;
      // If this write is lost too, the intent stays "creating" and a later retry reports it unresolved.
      await convex.mutation(api.invoices.closeInvoiceIntent, {
        sid, intentId, status: refused ? "failed" : "unresolved", serverSecret,
      }).catch(() => {});
      if (refused) throw error;
      logApiFailure({ context: requestContext, stage: "invoice_create_unresolved", error, statusCode: 409, sid });
      return withSessionRefresh(unresolvedResponse(intentId));
    }
    const invoice = await convex.mutation(api.invoices.createInvoice, {
      invoiceId, intentId, sid, amountUsd, amountSats: begun.amountSats,
      bolt11: lightningInvoice.bolt11, paymentHash: lightningInvoice.paymentHash, strikeInvoiceId: lightningInvoice.strikeInvoiceId,
      expiresAt: lightningInvoice.expiresAt, serverSecret,
    });
    emitMetric("invoice_created_total", { route: requestContext.route });
    return withSessionRefresh(NextResponse.json({
      invoiceId: invoice.invoiceId, bolt11: invoice.bolt11, amountUsd: invoice.amountUsd, amountSats: invoice.amountSats,
      expiresAt: invoice.expiresAt, credits: invoice.credits,
    }));
  } catch (error) {
    logApiFailure({ context: requestContext, stage: "invoice_create", error, statusCode: 500, sid });
    console.error("Failed to create invoice:", error);
    return withSessionRefresh(NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create invoice" },
      { status: 500 }
    ));
  }
}
