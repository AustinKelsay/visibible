---
status: accepted
date: 2026-12-13
---

# Gemini-first image routing with monthly cap and OpenRouter fallback

Visibible's primary image model (`google/gemini-nano-banana-2.1`) is available both through OpenRouter and directly through the Google Gemini Developer API, where the operator's Google AI Ultra subscription includes $100/month in developer credits (rolling over for 12 months). This record defines how production uses those credits by default without risking overages, outages, or inconsistent reader pricing.

## Decision

- **Images only.** Direct Gemini-first routing applies solely to supported image models (`supportsDirectGeminiImageModel`, currently `google/gemini-nano-banana-2.1`). Ask and chat routes remain exclusively on OpenRouter whenever `OPENROUTER_API_KEY` is configured (`getDirectGeminiApiKey()` still yields to OpenRouter).
- **Explicit monthly USD cap in Convex.** When `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, and a positive `GEMINI_MONTHLY_BUDGET_USD` are configured, the generic image engine reserves estimated provider cost against `convex/geminiBudget.ts` (`directGeminiBudget` + `directGeminiReservations`) before calling Google directly. Because Convex mutations run as serializable transactions, concurrent requests cannot burst past the monthly UTC cap. Production starts at `GEMINI_MONTHLY_BUDGET_USD=90` (90% of the $100 monthly Ultra credit allowance, leaving a $10 buffer).
- **Safe default when unconfigured.** If both keys exist without a positive `GEMINI_MONTHLY_BUDGET_USD`, image generation stays on OpenRouter so an unbudgeted deployment cannot incur uncapped direct billing. Local Gemini-only setups (without `OPENROUTER_API_KEY`) continue calling Gemini directly without a budget gate.
- **OpenRouter quotes stay authoritative.** Catalog discovery and reader credit quotes continue coming from OpenRouter when `OPENROUTER_API_KEY` is set, so displayed prices, quote fingerprints, and credit holds never change when traffic shifts between Gemini and OpenRouter.
- **Immediate same-request fallback with bounded cooldown.** When Google returns a fallback-eligible error, the reservation is returned, a short cooldown is stored on `directGeminiBudget`, and the same request immediately calls OpenRouter (no multi-second Gemini retry loop):
  - `429` (rate limit / quota): respects `Retry-After` clamped to 15 s–5 min (default 60 s).
  - `408`, `5xx`, or fast network error: 60 s cooldown.
  - `401`, `402`, or `403` (key/billing/permission): 5 min cooldown.
  - Full request timeouts (`AbortError`), `400` bad requests, and `noImage` safety refusals do not fall back to OpenRouter (avoiding double-waiting past serverless timeouts or re-sending rejected prompts).
  - If the Convex budget check itself throws, routing fails open to OpenRouter so image generation is never blocked by budget tracking.
- **Observability.** Each generation logs `providerRoute` (`"gemini-direct"` or `"openrouter"`) on `generic.generated` and persists it as an optional field on image cost events (`convex/costs.ts`). Monthly direct spend and cooldown state are readable via `geminiBudget:report`.

## Why

- At ~$0.05/image, a $90/month cap covers roughly 1,750–1,800 production illustrations per month using already-paid Ultra developer credits before any OpenRouter image spend begins.
- Tracking the cap in Convex (mirroring `convex/freeAnswers.ts`) works cleanly across stateless Vercel serverless instances and resets automatically each UTC calendar month.
- Storing `GEMINI_MONTHLY_BUDGET_USD` as a readable Vercel config variable lets the operator adjust or pause direct Gemini routing in seconds without a code deploy.

## Consequences

- **Two upstream keys in production.** Vercel production holds `GEMINI_API_KEY` (encrypted Secret) alongside `OPENROUTER_API_KEY` and `GEMINI_MONTHLY_BUDGET_USD` (Config).
- **Hourly cleanup.** `convex/crons.ts` runs `internal.geminiBudget.cleanup` hourly to prune `directGeminiReservations` older than 35 days while retaining monthly `directGeminiBudget` summary rows.
- **Settling actual spend.** Successful direct calls reconcile the reserved estimate to actual `geminiUsageUsd` computed from Google's `usageMetadata`; missing usage metadata conservatively retains the estimate so the monthly cap is never under-counted.
