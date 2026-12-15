# Reader navigation & whole-picture spread

The Bible reader opens a verse beside its illustration (or beside scrollable chapter text when unpainted), lets the user expand the artwork to full-screen whole-picture view, and turns smoothly across verses, chapters, and book boundaries using dock links, arrow keys, chapter text links, and browser history.

## Sub-features

- `reader-spread` renders the verse heading, scripture text, and decoded illustration with no horizontal overflow.
- `reader-whole-picture` expands the painting into the whole-picture caption view and returns cleanly to the words page.
- `reader-turn-dock-keys` turns verses forward and backward via dock links (`Next verse` / `Previous verse`) and `ArrowRight` / `ArrowLeft`.
- `reader-chapter-context` shows the scrollable `Chapter text` navigation on an unpainted verse with `aria-current="page"` and clickable verse links.
- `reader-book-boundary` crosses book boundaries (e.g., Genesis 50:26 to Exodus 1:1) and supports Back/Forward and `Previous verse`; offline boundary turns are verified against a standalone production build (`npm run test:chapters`).

## How to get to it (user POV)

- Visit `/` (redirects to `/genesis/1/1`) or any direct verse URL such as `/genesis/1/31` or `/john/1/5`.
- Click the painting (`Show the whole picture of <Reference>`) to enter whole-picture view, then click `Back to the words` or press `Escape`.
- Click `Next verse` or `Previous verse` in the dock (or phone footer), press `ArrowRight` / `ArrowLeft`, or swipe horizontally on a touch screen.
- Click any verse link inside `Chapter text` on an unpainted spread (such as `/genesis/2/2`), or use browser Back and Forward.

## Driving it with verify-visibible

Preconditions:

- Visibible standalone server is healthy at `http://127.0.0.1:3229` and `doctor` returns `ok: true`.
- Bundled paintings include `genesis-1-31` and `genesis-2-1`; `genesis-2-2` is unpainted.

- **Illustrated spread, whole-picture view, dock turn, and chapter context.** Open `/genesis/1/31`, expand whole-picture view, close it with `Escape`, turn to `/genesis/2/1` via `Next verse`, then turn to unpainted `/genesis/2/2` via `ArrowRight` and confirm `Chapter text` highlights `/genesis/2/2` and browser Back returns to `/genesis/2/1`. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature reader-navigation --entry desktop-spread --viewport desktop --step "goto:/genesis/1/31" --step "waitfor:heading:Genesis 1:31" --step "assert:img-loaded:Picture of Genesis 1:31" --step "assert:no-overflow" --step "snapshot:spread-genesis-1-31" --step "click:role:button:Show the whole picture of Genesis 1:31" --step "waitfor:role:button:Back to the words" --step "snapshot:whole-picture" --step "press:Escape" --step "waitfor:role:button:Show the whole picture of Genesis 1:31" --step "click:role:link:Next verse" --step "waitfor:url:/genesis/2/1" --step "waitfor:heading:Genesis 2:1" --step "assert:img-loaded:Picture of Genesis 2:1" --step "press:ArrowRight" --step "waitfor:url:/genesis/2/2" --step "waitfor:role:navigation:Chapter text" --step "assert:attr:.chapter-text [aria-current=\"page\"]:href:/genesis/2/2" --step "assert:no-overflow" --step "snapshot:unpainted-chapter-text" --step "goback" --step "waitfor:url:/genesis/2/1" --step "waitfor:heading:Genesis 2:1" --step "snapshot:after-goback"`
  Every step succeeds with zero `pageErrors`, `spread-genesis-1-31.aria.txt` shows `Genesis 1:31` and `Show the whole picture of Genesis 1:31`, `whole-picture.aria.txt` shows `Back to the words`, and `unpainted-chapter-text.aria.txt` shows the `Chapter text` navigation with verse 2 current.
- **Book-boundary turn and history.** Load `/genesis/50/26`, turn forward across the book boundary to `/exodus/1/1` with `ArrowRight`, then go Back, Forward, and click `Previous verse`. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature reader-navigation --entry book-boundary-history --viewport desktop --step "goto:/genesis/50/26" --step "waitfor:heading:Genesis 50:26" --step "snapshot:genesis-50-26" --step "press:ArrowRight" --step "waitfor:url:/exodus/1/1" --step "waitfor:heading:Exodus 1:1" --step "assert:title:Exodus 1:1" --step "snapshot:exodus-1-1" --step "goback" --step "waitfor:url:/genesis/50/26" --step "goforward" --step "waitfor:url:/exodus/1/1" --step "click:role:link:Previous verse" --step "waitfor:url:/genesis/50/26"`
  Crossing from Genesis 50:26 to Exodus 1:1 and navigating Back/Forward/Previous succeeds with zero `pageErrors`.
- **Offline chapter/book turns (production build precondition).** When modifying chapter caching, shallow history, or Next.js/Preact versions, build and start a standalone production server on `127.0.0.1:3220` (`npm run build && npm run start -- --hostname 127.0.0.1 --port 3220`) and run `npm run test:chapters`.
  Offline chapter turns, Genesis 50:26 → Exodus 1:1, Contents preload, and failed-preload fallback all pass with zero `pageErrors`.
- **Phone viewport spread.** Open `/genesis/1/31` at phone size (`390x844`), verify no horizontal overflow, and turn to `/genesis/2/1` using the visible phone footer `Next verse` link. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature reader-navigation --entry phone-spread --viewport phone --step "goto:/genesis/1/31" --step "waitfor:heading:Genesis 1:31" --step "assert:img-loaded:Picture of Genesis 1:31" --step "assert:no-overflow" --step "snapshot:phone-genesis-1-31" --step "click:role:link:Next verse" --step "waitfor:url:/genesis/2/1" --step "waitfor:heading:Genesis 2:1" --step "assert:no-overflow" --step "snapshot:phone-genesis-2-1"`
  Phone layout fits within 390px with no overflow and advances to Genesis 2:1.

## Gotchas

- On desktop, the dock and verse marks fade after 3 seconds of inactivity (`data-idle="true"`). Hover `article p:nth-of-type(2)` before taking a screenshot if you need unfaded dock controls.
- Both desktop dock and phone footer render `Next verse` / `Previous verse` links, with one hidden by responsive CSS; always target the visible link (`verify-visibible.mjs` prefers visible matches automatically).
- Offline chapter/book boundary turns (`offline:on` or `npm run test:chapters`) require a production build (`next start`, not `next dev`) because Next.js dev mode requests dev manifests during shallow Pages Router transitions (`docs/V3-chapters.md`). Report offline turns as unverified if you only ran against `next dev`.
- Root `/` issues a server redirect to `/genesis/1/1`; verify the redirect explicitly if changing root routing.
