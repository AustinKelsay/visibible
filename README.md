# Visibible

An illustrated Bible and classic-text reader at [visibible.com](https://visibible.com). Turn through chapters without full page reloads, read Scripture beside generated paintings and short videos, ask passage-aware questions, and generate new illustrations on demand with Lightning credits.

## Architecture at a glance

- **Dual-renderer reader ([ADR 0013](docs/adr/0013-preact-reader-dual-renderer.md)):** The Bible reader (`src/pages/[book]/[chapter]/[verse].tsx`) uses Preact in the browser via Webpack (`issuerLayer: "pages-dir-browser"`) with chapter-level caching and shallow history, keeping initial reader JavaScript around ~124 KB gzip. Server rendering and App Router pages/APIs use React. Always use the `package.json` scripts (`--webpack`) for dev and builds, and re-verify the browser journeys after any Next.js upgrade.
- **Single-call lean image engine ([ADR 0012](docs/adr/0012-one-image-call-from-the-text.md)):** New illustrations make one paid call to Nano Banana 2.1 with the passage text, surrounding verses, work brief, art style, and canon reference sheets.
- **Gemini-first image routing with OpenRouter fallback ([ADR 0014](docs/adr/0014-gemini-first-image-routing-with-openrouter-fallback.md)):** Production images try the direct Google Gemini Developer API first up to a configurable monthly USD cap (`GEMINI_MONTHLY_BUDGET_USD`, tracked atomically in `convex/geminiBudget.ts`), falling back seamlessly to OpenRouter when the monthly cap is reached or Google returns a rate-limit, auth/billing, or server error. Ask/chat routes stay on OpenRouter.
- **Convex backend (`convex/`):** Stores sessions, Lightning invoices and reconciliation, credit ledgers, generated images/videos, work analysis/canon, free-answer budgets, and the monthly direct-Gemini image budget.

## Local development

### Fresh checkout

1. Install dependencies without lifecycle scripts and build the imported work files:
   ```sh
   npm ci --ignore-scripts
   npm run works:import
   ```
2. Start the reader standalone (uses bundled archive art, no backend required):
   ```sh
   npm run dev
   ```
   Opens on [http://127.0.0.1:3219/genesis/1/1](http://127.0.0.1:3219/genesis/1/1).
3. For a full connected local stack (sessions, credits, Ask, generation), run the local Convex backend in a separate terminal:
   ```sh
   npm run local:backend
   ```
   Then initialize local keys and import the verified local archive once:
   ```sh
   npm run local:init
   npm run local:import
   ```
   Restart `npm run dev` after changing `.env.local`. Copy [`.env.example`](.env.example) for optional provider credentials (`OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MONTHLY_BUDGET_USD`, Lightning, Nostr). Never commit `.env.local` or real keys.

4. Optional local Ask uses Ollama on `127.0.0.1:11434` (`gemma3:4b`) when `NEXT_PUBLIC_LOCAL_ASK=true` is set in `.env.local`. Remote deployments always use the standard quoted chat route.

## Verification

Routine checks (match CI `quality-gates`):

```sh
npm run lint
npm run typecheck
CI=true npm run test:coverage
npm audit --omit=dev --audit-level=high
npm run build
```

Additional reader, budget, and browser checks (macOS uses Ardia with an isolated temporary profile):

```sh
npm run test:budget      # enforces 150 KB gzip initial reader JS cap against a local prod build
npm run test:chapters    # offline chapter turns, Contents, and preload failure recovery
npm run test:reader      # connected desktop/mobile/tablet/landscape reader journeys
npm run test:account     # local account, invoice, and admin flows
npm run test:ultra       # offline verification of the recorded Google AI Ultra image fixtures
```

## Documentation & history

- **Architecture decisions:** [`docs/adr/`](docs/adr/) ([ADR 0001](docs/adr/0001-credit-invoices-through-lnurl-pay.md) through [ADR 0014](docs/adr/0014-gemini-first-image-routing-with-openrouter-fallback.md))
- **System context & runbooks:** [`llm/context/`](llm/context/) and [`llm/workflow/`](llm/workflow/) (image generation, payments, sessions, Nostr, Vercel & engine releases)
- **V3 rewrite & benchmark archive:** [First V3 measurements](docs/V3.md) · [Startup & Preact](docs/V3-performance.md) · [Chapters](docs/V3-chapters.md) · [Application](docs/V3-application.md) · [Bulk & credits](docs/V3-bulk.md) · [Reader & Ask](docs/V3-reader.md) · [Generation](docs/V3-generation.md) · [Image delivery](docs/V3-delivery.md) · [Cold startup](docs/V3-cold.md) · [Reader JS payload](docs/V3-payload.md) · [Menu & startup](docs/V3-menu.md) · [Session & job state](docs/V3-state.md) · [V2 retrospective](docs/baseline/RETROSPECTIVE.md) · [V2 verification](docs/VERIFICATION.md)
