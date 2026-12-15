---
name: verify-visibible
description: "Verify Visibible's web reader (Next.js Pages/Preact Bible reader, App Router pages, and loopback API routes) end to end with Ardia before claiming UI, navigation, preference, map, or API changes work."
---

# Verify Visibible

Visibible is a Next.js 16 web application whose primary surface is the dual-renderer Bible reader (`/[book]/[chapter]/[verse]`, Preact in the browser via Webpack with chapter caching and shallow history) alongside App Router pages (`/`, `/about`, `/api-docs`, `/recover`, `/read`) and HTTP JSON routes (`/api/health`, `/api/reader`, `/api/chat-models`, `/api/image-models`, `/api/public/images/...`).

Read [features/README.md](./features/README.md) first to select the mapped feature recipe that covers your change.

## Launch

Ensure dependencies are installed without lifecycle scripts (`.npmrc` blocks install scripts):

```sh
npm ci --ignore-scripts
```

Launch an isolated standalone verification server on `127.0.0.1:3229` (automatically runs `npm run works:import` if `works/bible-web/work.json` is missing, forces `OPENROUTER_API_KEY=""`, `GEMINI_API_KEY=""`, and `NEXT_PUBLIC_CONVEX_URL=""` so the instance cannot spend or touch hosted Convex, and uses the bundled 88 archive paintings in `public/paintings/`):

```sh
CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation \
  ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs launch --port 3229
```

`launch` does not report ready on TCP connect alone; it waits until all three usability gates pass:

1. `GET /api/health` returns `200` with `status: "ok"`.
2. `GET /api/reader?book=genesis&chapter=1&translation=web` returns `200` with 31 verses (proving `works/bible-web/work.json` is built and readable).
3. `GET /genesis/1/1` returns `200` with Genesis 1:1 rendered (proving the Webpack/Preact reader bundle compiled).

**Isolation rules:**

- **One instance per checkout:** Next.js shares `.next/dev/lock` inside a checkout. `launch` refuses to start a second server in the same checkout or bind a port owned by a foreign process.
- **Parallel runs across worktrees:** Separate git worktrees can verify concurrently by passing distinct `--port <PORT>` and `--run <RUN_ID>` values; each run keeps scratch state in `$TMPDIR/visibible-verify-<RUN_ID>/` and uses a disposable Ardia profile.
- **Connected local Convex mode (optional):** Flows that require guest sessions, credit balances, Lightning invoice polling, feedback, local Ask, or admin sign-in need the single-instance local Convex stack (`npm run local:backend` on ports `3390`/`3391`, `npm run local:init`, `npm run local:import`), then `launch --connected --port 3219`. Connected mode cannot run two stacks side by side in the same checkout because ports `3390`/`3391`, `.convex/`, and `.env.local` are fixed.

Always run `cleanup` when done (including after failed attempts) so no Next.js server stays stranded.

## Doctor

Run this read-only check before driving or whenever anything looks off:

```sh
CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation \
  ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs doctor
```

`doctor` verifies:

- The tracked server PID is alive and owns `127.0.0.1:<port>` (never drives a foreign server).
- `git HEAD` matches the commit that was launched.
- `/api/health`, `/api/reader` (31 verses in Genesis 1), and `/genesis/1/1` are usable.
- `/api/chat-models` reports `"OpenRouter API key not configured"` (proving paid AI calls are disabled).
- `CHROME_BIN` resolves to an executable non-Chrome browser (`/Users/plebdev/.local/bin/ardia-automation` on macOS).

## Drive

Drive mapped user journeys through Ardia with a disposable profile using stable ARIA roles and accessible names (never Google Chrome, never coordinate clicks unless testing touch gestures):

```sh
CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation \
  ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive \
  --feature reader-navigation \
  --entry desktop-spread \
  --viewport desktop \
  --step "goto:/genesis/1/31" \
  --step "assert:img-loaded:Picture of Genesis 1:31" \
  --step "snapshot:before-turn" \
  --step "click:role:button:Show the whole picture of Genesis 1:31" \
  --step "waitfor:role:button:Back to the words" \
  --step "snapshot:whole-picture" \
  --step "press:Escape" \
  --step "click:role:link:Next verse" \
  --step "waitfor:url:/genesis/2/1" \
  --step "waitfor:heading:Genesis 2:1" \
  --step "assert:no-overflow" \
  --step "snapshot:after-turn"
```

The browser context installs a strict loopback-only HTTP and WebSocket guard and aborts any non-GET request to spending routes (`/api/chat`, `/api/generate-image`, `/api/generate-video`, `/api/invoice`). Any refused request is recorded in `proof.json`.

**Repository-native verification suites** (when you need broader coverage beyond a single feature proof):

- `npm run test:chapters` — offline chapter/book turns, Contents preload, and failed-preload fallback (requires a standalone production build: `npm run build && npm run start -- --hostname 127.0.0.1 --port 3220`).
- `npm run capture:reader -- --base http://127.0.0.1:<port> --only <state>` — visual state screenshots in dark/light at desktop and phone sizes.
- `npm run test:local`, `npm run test:reader`, `npm run test:account` — connected-stack API, multi-viewport reader, and account/invoice/admin suites (require `local:backend` + `local:init` + `local:import` and dev server on `http://127.0.0.1:3219`).

## Evidence

Every `drive` call writes persistent proof artifacts to `output/verify/<RUN_ID>/<feature>/` (already git-ignored by `/output/` in `.gitignore`):

- `<snapshot>.aria.txt` — ARIA accessibility tree captured from `body`.
- `<snapshot>.png` — full viewport screenshot.
- `<entry>.proof.json` — run ID, git SHA, mode (`standalone` or `connected`), base URL, browser executable, viewport, every executed step with before/after URL and document title, captured artifact paths, `pageErrors`, `apiErrors`, `consoleErrors`, and `refusedRequests`.
- `<entry>-ERROR.png` — diagnostic screenshot written automatically if any step fails.

**Proof standards:**

- Exercise the real user path (clicks, keyboard shortcuts, browser Back/Forward, reloads) — never internal setters or test-only hooks.
- Capture both the action and the resulting state (before and after snapshots/URLs), not only the final screen.
- Verify side effects alongside visible UI (e.g., `localStorage` persistence surviving `reload`, `html[data-reader-appearance]`, `article[data-text-size]`, decoded `naturalWidth > 0`, zero horizontal overflow, zero `pageerror`s, zero unexpected `/api/` 4xx/5xx responses).
- Use stubs/mocks only at existing production boundaries (such as invoice QR UI in `scripts/capture/account.mts` or priced catalog stubs in `scripts/capture/capture.mts`). Always inspect `refusedRequests` in `proof.json` to confirm no off-machine or spending calls escaped.
- If a feature's preconditions require connected local Convex and you are running standalone, report those paths as unverified with the unmet precondition — never claim they passed via a different path.

## Cleanup

Stop the verification server and remove `$TMPDIR/visibible-verify-<RUN_ID>/` scratch state:

```sh
./.agents/skills/verify-visibible/scripts/verify-visibible.mjs cleanup
```

`cleanup` kills only the tracked server process group (`-pgid` / `pid`), never by process name. It deletes scratch logs and state in `$TMPDIR` and **never removes `output/verify/<RUN_ID>/`**. Confirm `survivingEvidenceCount > 0` in its JSON output (or check `ls -R output/verify/<RUN_ID>`) after cleanup.

## Helpers

- [scripts/verify-visibible.mjs](./scripts/verify-visibible.mjs) — executable Node ESM helper using `playwright-core` and Ardia (`CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation`).
  - `launch [--port 3229] [--run <id>] [--connected]` — bootstraps `works/*/work.json` if absent, launches `next dev --webpack` on `127.0.0.1`, waits for usability gates, records PID/PGID/state.
  - `doctor [--run <id>]` — read-only health, ownership, spending-guard, git SHA, and browser check.
  - `drive [--run <id>] --feature <id> --entry <name> [--viewport desktop|phone|WxH] [--appearance dark|light] --step <verb:args>...` — runs a browser journey in a disposable Ardia profile and writes ARIA, PNG, and JSON proof artifacts to `output/verify/<RUN_ID>/<feature>/`.
    - Step verbs: `goto:<path>`, `click:role:<role>:<name>`, `click:label:<label>`, `click:text:<text>`, `click:css:<selector>`, `hover:role:<role>:<name>`, `hover:css:<selector>`, `fill:label:<label>:<value>`, `fill:placeholder:<placeholder>:<value>`, `select:label:<label>:<value>`, `press:<key>`, `goback`, `goforward`, `reload`, `offline:on`, `offline:off`, `wait:<ms>`, `waitfor:role:<role>:<name>`, `waitfor:hidden:role:<role>:<name>`, `waitfor:label:<label>`, `waitfor:text:<text>`, `waitfor:css:<selector>`, `waitfor:url:<path-or-regex>`, `waitfor:heading:<exact>`, `assert:url:<path>`, `assert:title:<substring>`, `assert:no-overflow`, `assert:attr:<selector>:<attr>:<value>`, `assert:localstorage:<key>:<substring>`, `assert:img-loaded:<alt-substring>`, `snapshot:<name>`.
  - `cleanup [--run <id>]` — stops only the tracked server PGID, deletes `/tmp` scratch dir, preserves `output/verify/<RUN_ID>/`, and prints surviving evidence paths.
