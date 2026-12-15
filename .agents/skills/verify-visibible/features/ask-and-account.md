# Ask & account surfaces

Visibible offers passage-aware Ask topics and a question composer on every Bible spread (inline on desktop, turned-over sheet on phone) plus account, recovery, documentation, and informational pages reachable from `Visibible menu`.

## Sub-features

- `ask-topics-desktop` switches suggested question topics (`Meaning`, `People & places`, etc.) on the desktop words page and fills a question draft without sending paid requests.
- `ask-drawer-phone` opens the `Ask about <Reference>` dialog on phone from `Ask a question…` and returns via `Back to the verse`.
- `corner-menu-pages` navigates from `Visibible menu` to `/about` and `/api-docs` and verifies `/recover` renders its recovery form.
- `connected-account-and-ask` (requires connected local Convex stack) verifies guest balance, simulated Lightning invoice QR/polling, feedback draft, admin sign-in (`?admin`), and Local Ask via Ollama.

## How to get to it (user POV)

- On desktop (`>= 768px` wide and tall enough), use the `Ask about this verse` section at the foot of the words page (`Question topics` buttons and `Ask your own question…` input).
- On phone (or short desktop windows), tap `Ask a question…` in the reader pill (or `Ask about this verse…` on short screens) to turn over the words page into the `Ask about <Reference>` dialog.
- Click `Visibible menu` in the top-left corner to reach `About` (`/about`), `API documentation` (`/api-docs`), and (in connected mode) `Get credits`, `Recover credits` (`/recover`), `Send feedback`, and `Admin sign-in` (when `?admin` is in the URL).

## Driving it with verify-visibible

Preconditions:

- For standalone journeys below: Visibible standalone server is healthy at `http://127.0.0.1:3229` and `doctor` returns `ok: true`.
- For `connected-account-and-ask`: local Convex backend (`npm run local:backend` on `3390`/`3391`), `npm run local:init`, `npm run local:import`, and dev server on `http://127.0.0.1:3219` are required (not met in standalone mode).

- **Desktop Ask topics & composer draft.** Open `/john/1/6`, switch topic to `People & places`, type a question into `Ask your own question…`, confirm the send button enables, and capture proof without submitting to a paid provider. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature ask-and-account --entry desktop-ask-topics --viewport desktop --step "goto:/john/1/6" --step "waitfor:role:group:Question topics" --step "click:role:button:People & places" --step "assert:attr:[aria-label=\"Question topics\"] button[aria-pressed=\"true\"]:aria-pressed:true" --step "fill:placeholder:Ask your own question…:Who is speaking in this verse?" --step "snapshot:desktop-ask-topic-draft"`
  `People & places` shows `aria-pressed="true"`, the topic's suggested questions update, the input holds the draft, and `refusedRequests` stays empty.
- **Phone Ask drawer open and close.** Open `/john/1/5` at phone size (`390x844`), tap `Ask a question…`, verify the `Ask about John 1:5` dialog opens with the verse quote and `Question topics`, then click `Back to the verse`. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature ask-and-account --entry phone-ask-drawer --viewport phone --step "goto:/john/1/5" --step "click:role:button:Ask a question…" --step "waitfor:role:dialog:Ask about John 1:5" --step "assert:no-overflow" --step "snapshot:phone-ask-open" --step "click:role:button:Back to the verse" --step "waitfor:hidden:role:dialog:Ask about John 1:5"`
  The Ask dialog opens cleanly on phone with zero overflow and returns to the spread.
- **Visibible menu info pages (`/about`, `/api-docs`, `/recover`).** Open `/genesis/1/1`, open `Visibible menu`, click `About`, verify `/about` heading, navigate to `/api-docs` and `/recover`, and verify each page renders cleanly. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature ask-and-account --entry menu-and-site-pages --viewport desktop --step "goto:/genesis/1/1" --step "click:role:button:Visibible menu" --step "waitfor:role:dialog:Visibible menu" --step "snapshot:corner-menu-standalone" --step "click:role:link:About" --step "waitfor:url:/about" --step "waitfor:heading:Visualize the Bible, verse by verse." --step "snapshot:about-page" --step "goto:/api-docs" --step "waitfor:heading:Public image library API" --step "snapshot:api-docs-page" --step "goto:/recover" --step "waitfor:heading:Recover a previous balance" --step "waitfor:label:Recovery code" --step "snapshot:recover-page"`
  All three App Router pages load cleanly with expected headings and zero `pageErrors`.
- **Connected account, invoice QR, feedback, and admin sign-in.** When running the connected local Convex stack (`local:backend` + `local:init` + `local:import` + `next dev` on `127.0.0.1:3219`), run the repo's dedicated connected suites:
  `npm run test:local && npm run test:account`
  Verifies all 88 archived public image hashes, guest session creation, Convex token, simulated Lightning invoice QR/resume/cancel/paid polling, feedback draft, and persisted admin sign-in.

## Gotchas

- In standalone mode (`NEXT_PUBLIC_CONVEX_URL=""`), `Visibible menu` displays `Local edition` and omits `Get credits`, `Recover credits`, `Send feedback`, and `Admin sign-in`; `/recover` is still directly reachable by URL, while submitting recovery or running `npm run test:account` fails without a connected local Convex backend.
- Submitting an Ask question in standalone mode with `OPENROUTER_API_KEY=""` is blocked by the harness spending guard (`POST /api/chat` is refused) and by the unconfigured provider key; live multi-turn Ask verification requires `NEXT_PUBLIC_LOCAL_ASK=true` with Ollama running `gemma3:4b` on `127.0.0.1:11434` (`npm run test:reader`).
- `Admin sign-in` only appears in `Visibible menu` when `?admin` is present in the URL query string and the session is connected (`connected` mode).
