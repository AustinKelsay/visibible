# Repository Guidelines

## Structure
- `src/app` contains App Router pages, layouts, and API routes.
- `src/components` holds reusable UI, `public` holds static assets, and root config lives in `next.config.ts`, `tsconfig.json`, and `eslint.config.mjs`.
- `src/app/globals.css` is the global Tailwind entry.

## Browser tests

Use only Ardia on macOS, with a fresh temporary profile. Set ARDIA_DATA_DIR and ARDIA_BACKGROUND=1 and seed onboarding.json only in that new directory before launch. The capture commands share the launcher in `scripts/capture/browser.ts`.

## Commands
- `npm run dev`
- `npm run local:backend`
- `npm run build`
- `npm run lint`
- `npm run typecheck`
- `npm test`

Prefer `npm run lint`, `npm run typecheck`, and `npm test` for routine verification instead of a full build. In a fresh checkout run `npm run works:import` once first: several tests read the generated `works/*/work.json`.

## Conventions
- TypeScript + React in strict mode.
- Keep existing 2-space indentation and double quotes.
- Follow App Router naming (`page.tsx`, `layout.tsx`, `route.ts`) and use the `@/*` alias for local imports.

## PR Rules
- Keep commits short and imperative.
- Unless instructed otherwise, attempt to run the CodeRabbit CLI on unstaged changes before committing and pushing.
- PRs should include test notes and screenshots or GIFs for visible UI changes. Reader screenshots come from `npm run capture:reader` ([guide](README.md)).

## Secrets
- Keep local secrets in ignored files. Use the local setup in README.md. Use the verified Google AI Ultra project for live image tests.
- Never commit real API keys.
- Installs never run lifecycle scripts (`.npmrc`). Do not add scripts npm runs on install (`preinstall`, `postinstall`, `prepare`, `dependencies` and their variants); CI refuses them.

## Engineering Principles
**1. Think Before Coding**: State assumptions, surface uncertainty, and present tradeoffs.
**2. Simplicity First**: Minimum code required. No speculative features or unnecessary abstractions.
**3. Surgical Changes**: Touch only what is necessary. Match existing style.
**4. Goal-Driven Execution**: Define success via verifiable tests/checks.

## MCP Tools (when available)
- **Vercel:** Pull failed build logs, runtime logs, and preview deployment status directly when debugging deployments.
- **Convex:** Inspect dev tables, schema, functions, and data directly (requires `npm run convex:dev`).
- **Next.js DevTools:** Query live routes and build/runtime errors when `npm run dev` is running.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
