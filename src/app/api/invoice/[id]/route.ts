import { invoiceAccess } from "../access";
import { NextResponse } from "next/server";
import { lookupLightningInvoiceState, isLightningConfigured, type StrikeInvoiceRef } from "@/lib/lightning";
import { createRequestObservabilityContext, logApiFailure, logSettlementEvent } from "@/lib/observability";
import { api } from "../../../../../convex/_generated/api";

interface RouteParams { params: Promise<{ id: string }>; }

function strikeRef(invoice: { strikeInvoiceId?: string; amountSats: number }): StrikeInvoiceRef | undefined {
  return invoice.strikeInvoiceId === undefined ? undefined : { invoiceId: invoice.strikeInvoiceId, amountSats: invoice.amountSats };
}

function invoiceRoute(confirm: boolean) {
  return async (request: Request, { params }: RouteParams) => {
    const response = await handleInvoice(request, params, confirm);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  };
}

export const GET = invoiceRoute(false);
export const POST = invoiceRoute(true);

async function handleInvoice(request: Request, params: RouteParams["params"], confirm: boolean): Promise<NextResponse> {
  const requestContext = createRequestObservabilityContext(request, "/api/invoice/:id");
  const access = await invoiceAccess(request, requestContext, "invoice-status");
  if (access instanceof Response) return access as NextResponse;
  const { convex, serverSecret, sid, withSessionRefresh } = access;
  const { id: invoiceId } = await params;
  try {
    let invoice = await convex.query(api.invoices.getInvoice, { invoiceId, ownerSid: sid, serverSecret });
    if (!invoice) return withSessionRefresh(NextResponse.json({ error: "Invoice not found" }, { status: 404 }));
    if (invoice.sid !== sid) return withSessionRefresh(NextResponse.json({ error: "Forbidden" }, { status: 403 }));
    const reply = (body: object, status = 200) => withSessionRefresh(NextResponse.json(body, { status }));
    const details = (settling = false) => {
      if (!invoice) throw new Error("Confirmed invoice unavailable");
      const { invoiceId, status, amountUsd, amountSats, bolt11, expiresAt, paidAt } = invoice;
      return reply({ invoiceId, status, amountUsd, amountSats, bolt11, expiresAt, paidAt, ...(settling && { settling: true }) });
    };
    if (invoice.status === "paid") return confirm ? reply({ success: true, alreadyPaid: true }) : details();
    if (!invoice.paymentHash || !isLightningConfigured()) {
      if (!confirm) return reply({ error: "Lightning status unavailable", status: invoice.status }, 503);
      return invoice.paymentHash
        ? reply({ error: "Lightning payments not configured" }, 503)
        : reply({ error: "Invoice is missing payment hash" }, 400);
    }
    let lookedUp = false;
    try {
      const state = await lookupLightningInvoiceState(invoice.paymentHash, strikeRef(invoice));
      lookedUp = true;
      if (state === "SETTLED") {
        const result = await convex.action(api.invoices.confirmPayment, {
          invoiceId, paymentHash: invoice.paymentHash, amountPaidSats: invoice.amountSats, serverSecret,
        });
        logSettlementEvent({
          context: requestContext, outcome: "confirmed", sid, invoiceId,
          ...(confirm && { details: { alreadyPaid: result.alreadyPaid, creditsAdded: result.creditsAdded } }),
        });
        if (confirm) {
          const { success, alreadyPaid, newBalance, creditsAdded } = result;
          return reply({ success, alreadyPaid, newBalance, creditsAdded });
        }
        const paid = await convex.query(api.invoices.getInvoice, { invoiceId, ownerSid: sid, serverSecret });
        if (paid?.status !== "paid") throw new Error("Confirmed invoice unavailable");
        invoice = paid;
      } else if (state === "ACCEPTED") {
        // The node is holding a payment, which can still settle after expiry; match Convex reconciliation.
        if (confirm) return reply({ error: "Invoice not settled", settling: true }, 402);
        invoice = { ...invoice, status: "pending" };
        return details(true);
      } else if (state === "CANCELED" || Date.now() > invoice.expiresAt) {
        await convex.mutation(api.invoices.expireInvoice, { invoiceId, serverSecret });
        if (confirm) return reply({ error: state === "CANCELED" ? "Invoice was canceled" : "Invoice has expired" }, 410);
        invoice = { ...invoice, status: "expired" };
      } else if (confirm) return reply({ error: "Invoice not settled" }, 402);
      return details();
    } catch (error) {
      if (confirm && lookedUp) throw error;
      const stage = confirm ? "invoice_confirm_lnd_lookup" : "invoice_status_lnd_lookup";
      logApiFailure({ context: requestContext, stage, error, statusCode: 502, sid });
      return reply({ error: "Unable to verify Lightning payment", ...(!confirm && { status: invoice?.status }) }, 502);
    }
  } catch (error) {
    const stage = confirm ? "invoice_confirm" : "invoice_status_get";
    logApiFailure({ context: requestContext, stage, error, statusCode: 500, sid, ...(confirm && { invoiceId }) });
    const message = confirm ? "Failed to confirm payment" : "Failed to get invoice";
    console.error(message + ":", error);
    return withSessionRefresh(NextResponse.json({
      error: confirm && error instanceof Error ? error.message : message,
    }, { status: 500 }));
  }
}
