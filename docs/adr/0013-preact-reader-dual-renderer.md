---
status: accepted
date: 2026-12-13
---

# Dual-renderer Bible reader (Preact in Pages Router, React in App Router)

During the V3 rebuild, Visibible cut initial Bible reader JavaScript from 482.5 KB gzip to 123.6 KB gzip (~74% smaller) while preserving all App Router APIs, server components, and reading features. That reduction rests on serving the Bible reader route through Next.js Pages Router with Preact in the browser while keeping server rendering and App Router routes on React.

## Decision

- **Browser Preact alias scoped to Pages Router.** `next.config.ts` applies a Webpack `issuerLayer: "pages-dir-browser"` alias mapping `react`, `react-dom`, and `react/jsx-runtime` to `preact/compat`. Server rendering and every App Router route continue using React.
- **Explicit Webpack builds.** `package.json` scripts (`dev` and `build`) pass `--webpack`, and Vercel uses `npm run build -- --webpack`, because the scoped layer alias depends on Webpack rather than Turbopack.
- **Minimal Pages Router shell.** `src/pages/_document.tsx` omits unnecessary polyfill/module scripts and sends an early stylesheet `Link` preload header so first paint stays fast.
- **Chapter-level client navigation.** `src/components/spread/chapter-reader.tsx` and `src/components/spread/reader-navigation.tsx` keep a bounded chapter cache and use shallow routing + `beforePopState` so verse turns within and across loaded chapters happen without full document navigations.
- **Lazy optional surfaces with failure boundaries.** Secondary panels (Contents, Look, Advanced, Feedback, credits dialog, bulk runner) load on demand behind `LazyBoundary` and `resettableLazy` so a slow or failed chunk stays localized and recoverable without breaking reading.

## Why

- The Bible reader is the primary landing and reading experience, especially on mobile networks where React + App Router runtime overhead dominated startup payload and time to first interaction.
- Splitting the reader onto Pages Router + Preact let us keep the entire App Router API surface, prose routes, and server-side React rendering unchanged without rewriting the application or adopting a second frontend framework repo.
- Paired benchmarks in Ardia (`docs/V3-performance.md`, `docs/V3-cold.md`, `docs/V3-payload.md`) verified ~74% smaller initial JS (~124 KB vs 482.5 KB gzip), zero verse-turn image flicker, and ~26 KB of headroom under the 150 KB budget.

## Consequences

- **Vitest runs React, production reader runs Preact.** Component unit tests in Vitest alias only `@`, so they exercise React rather than Preact. A Preact-specific compatibility bug can pass unit tests.
- **Next.js and Preact upgrades require browser verification.** Before merging any Next.js, React, or Preact upgrade, run a production build (`npm run build`), the script budget check (`npm run test:budget`), and the Ardia browser journeys (`npm run test:chapters`, `npm run test:reader`) to confirm hydration, shallow history, lazy boundaries, and cross-router navigation.
- **Keep Next.js versions pinned deliberately.** Treat framework upgrades as explicit compatibility work rather than routine dependency bumps.
