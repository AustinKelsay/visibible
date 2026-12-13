# Visibible

Open [Genesis 1:31](http://127.0.0.1:3219/genesis/1/31) and turn twice. The first turn crosses a chapter boundary. The next takes you past the last painting. The left page becomes the chapter, with the current verse marked. Choose a nearby verse directly, ask a question, or open Contents and jump to Acts 13.

[Session and job state](docs/V3-state.md) · [Menu and startup](docs/V3-menu.md) · [Reader JavaScript](docs/V3-payload.md) · [Cold startup](docs/V3-cold.md) · [Image delivery](docs/V3-delivery.md) · [Generation and credits](docs/V3-generation.md) · [Reader and Ask](docs/V3-reader.md) · [Bulk jobs and credit accounting](docs/V3-bulk.md) · [Application fixes and measurements](docs/V3-application.md) · [Chapter measurements](docs/V3-chapters.md) · [Startup measurements](docs/V3-performance.md) · [First V3 measurements](docs/V3.md) · [V2 retrospective](docs/baseline/RETROSPECTIVE.md) · [V2 verification](docs/VERIFICATION.md)

## What changed

V3 turns through loaded Bible chapters without requesting another verse page. A direct visit to the first or last verse of a WEB chapter also carries the adjoining chapter in that direction. The reader prepares nearby chapters and the chapter selected in Contents in the background. The URL, selected text, history, title and map follow the verse. Chat streaming, rich message formatting and optional controls load when needed. This independent local repository starts at V2 commit `3ec384e` and has its own backend and session keys.

Use the package scripts for development and builds. They select Webpack so only the Bible reader uses Preact in the browser. Server rendering and App Router pages use React. Recheck the renderer after a Next.js upgrade.

## Reading and illustration

At the December 11 snapshot, 88 of the 31,102 verses had a publicly listed picture. The other 31,014 need to be worth reading too. A missing illustration now gives the space to Scripture. A broken image offers a retry while the chapter remains available. Contents collects illustrated chapters across books and opens the first picture the reader can see. Saved pictures still obey the reader’s style and access rules.

The World English Bible comes directly from the imported edition for the reader and Ask. Other translations are fetched on demand. Credit quotes, paid providers, chapter jobs, image history, maps, video, account recovery and administrative operations are ports of the corresponding v1 code.

## Running this checkout

This machine already has the local database and keys. After a restart, run each long-lived command in its own terminal, starting with the backend.

```sh
npm run local:backend
npm run dev
```

The app listens on 127.0.0.1 port 3219. The local Convex API and file service use ports 3390 and 3391. The data directory is ignored by Git. The generated credentials and administrator password live in the ignored .env.local. Keep that file private.

### First run in a fresh checkout

1. Run `npm ci --ignore-scripts` and `npm run works:import`. Start `npm run dev` to read with bundled art and no backend. For the full connected setup, continue with step 2.
2. Run `npm run local:backend` in a separate terminal. When the CLI creates the local anonymous deployment and its .env.local, it may report that GUEST_AUTH_JWKS is unset. Keep the backend running.
3. Run `npm run local:init` once to create independent signing keys and set the server variables. When Convex reports that its functions are ready, run `npm run local:import`. This copies the verified archive into the local database, skips existing Classical records, and makes no generation requests. Restart the web server after changing its environment.
4. Local Ask uses Ollama on 127.0.0.1 port 11434 with gemma3:4b. This is a development-only path. The connected local setup opts into it with NEXT_PUBLIC_LOCAL_ASK. A remote backend always uses the normal quoted chat route.

### Provider boundaries

No payment node, real invoice credentials, publisher key, or paid app model key was configured. The paid app routes retain their original provider implementations. Use a distinct backend, keys, and app URL if configuring those services. LNURL discovery uses the same host as LNURL_PAY_URL. Configure NEXT_PUBLIC_APP_URL in both Next and Convex for links and social publishing.

The live image **evaluation** runner accepts Gemini and Gemini Batch only. It reads the separately verified Google AI Ultra evaluation key in the user's private configuration. Generic shell keys and the app’s OpenRouter credentials cannot select its live project. The local rehearsal uses synthetic responses. See the [two-image experiment](llm/releases/v2-ultra/README.md).

With the local frozen references and two original JPEGs present, `npm run test:ultra` reconstructs the original Gemini requests and verifies both outputs offline. See the [artwork review](docs/Ultra-review.md).

## Checks

```sh
npm run test:source
npm run measure:logic
npm run typecheck
npm run lint
npm test -- --run
npm run rehearse
npm run build
```

The [chapter report](docs/V3-chapters.md) covers turn times, extra transferred bytes and business rules. The [startup guide](docs/V3-performance.md) covers the side-by-side benchmark and the initial JavaScript budget. With a V3 production build running locally on port 3220, run `npm run test:budget`. This checks both the original 200,000-byte limit and the new 150,000-byte limit on John 1:6. The mobile benchmark also enforces the new limit on JavaScript downloaded by Ardia. With the standalone production build on port 3220, run `npm run test:chapters` to exercise offline turns, Contents and recovery when a preload fails.

With the seeded app, backend, and local Ollama running, use the following checks. Browser tests on macOS run only Ardia with an isolated temporary profile.

```sh
npm run test:local
npm run test:reader
npm run test:account
npm run capture:reader -- --only reading,unpainted,map
```

The account journey intercepts invoice creation and status in Ardia, then uses the real local administrator login. It makes no purchase and submits no feedback. The local API check creates an isolated guest session and upgrades it to administrator. It verifies the original 88 image hashes against the latest public records and therefore expects the seeded edition before repainting. The capture command above uses real local data in dark and light themes. Other historical capture presets assume their own v1 fixtures. Captures are written under output.
