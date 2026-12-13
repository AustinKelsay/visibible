# Chapter transitions and business rules

This pass compares two consecutive V3 working trees. The [earlier performance report](V3-performance.md) describes the starting point. [Raw observations](benchmarks/v3-chapter-turns.json) include all completed benchmark visits.

## What happens on a turn

A direct visit still renders the selected verse on the server. In the imported World English Bible (WEB), the first verse also carries the previous chapter and the last verse carries the next chapter where one exists. The reader can turn straight across that boundary when it becomes interactive, even if every background request fails.

While reading WEB, the browser prepares missing neighbors in the background. Selecting a chapter in Contents also prepares its text and place names. For translations sourced from the external Scripture service, the browser waits until the relevant boundary or explicit chapter selection. An in-flight, failed, absent or wrong-edition response cannot authorize a local turn. The original server route handles misses and preserves the unavailable-passage and retry screens. A full reload starts with a new cache. A cache belongs to one translation.

Keyboard, swipe, dock, continuous play and links select the verse by its URL. Back and Forward recheck whether the destination is present, including the initial history entry. Notes, map context, title and the selected verse all come from that chapter. A chapter change resets the pricing catalog. Credit quotes and purchase authorization are separate from reading data. Uncached images, video, Ask and transactions still require their own services.

## Measurements

| Measure | Before | After |
| --- | ---: | ---: |
| John 1:51 to John 2:1, ms | 149.35 | 24.35 |
| Within chapter, median ms | 5.7 | 5.9 |
| Within chapter, p90 ms | 7.4 | 7.4 |
| First contentful paint, ms | 862 | 872 |
| Largest contentful paint, ms | 862 | 872 |
| Layout shift | 0.0024 | 0.0023 |
| Window load, ms | 1,590.3 | 1,596.95 |
| Open Look, ms | 152.55 | 157.05 |
| Initial HTML, bytes | 10,314 | 10,320 |
| Initial JavaScript, bytes | 142,487 | 142,943 |
| Initial CSS, bytes | 18,292 | 18,357 |
| All initial response bodies, bytes | 245,101 | 250,112 |
| Script budget check, gzip bytes | 142,471 | 142,927 |

The primary chapter turn took 83.7% less time at the median. All six new observations fell between 21.9 and 24.9 ms. The initial visit transferred 5,011 more bytes (2.0%). Startup and within-chapter timings did not improve. The separate build with the local backend configured measured 142,946 gzip bytes against the existing 150,000-byte script budget.

The existing script budget, source counter, emitted-token counter and both benchmark scripts were byte-identical before and after. The primary test visits John 1:5, opens Look after network idle, changes type size, turns a verse, then loads John 1:51 and clicks Next. Timing ends on the first animation frame with the target link marked current. The URL and exact heading are also verified. This measures readiness of the reader DOM. It excludes the final screen paint, completion of animations and media decoding.

Ardia used fresh contexts, reduced motion, a 390 × 844 viewport, 4× CPU slowdown, 100 ms latency, 1.6 Mbps down and 750 kbps up. Each of three batches ran before, after, after, before. Both local production builds used bundled art, no backend and the same simulated free chat quote. Reported initial transfer includes HTML and every automatic resource through network idle, including read-ahead requests, excluding headers. The 120 within-chapter turns per build were unthrottled. The machine had other workloads running. Six mobile samples per build give limited evidence about variation and cannot predict a real phone or a cold production server.

### Direct visits to a boundary

Two additional batches used the same throttling and build order with four observations per destination per build. Each fresh context visited John 1:51, Genesis 1:31 and Psalm 118:29 in that order, loading each address directly and waiting for network idle before clicking Next. This bypasses the earlier Look and verse interactions. The table shows medians and the encoded HTML size of the page where each turn began.

| Destination | Before | After | HTML before, bytes | HTML after, bytes |
| --- | ---: | ---: | ---: | ---: |
| John 2:1 | 180.60 ms | 38.90 ms | 10,428 | 11,691 |
| Genesis 2:1 | 143.45 ms | 14.80 ms | 6,374 | 8,182 |
| Psalm 119:1 | 196.30 ms | 51.55 ms | 7,038 | 11,914 |

All 12 original turns requested Next route data. None of the 12 new turns needed that request. The reader still fetches other chapters in the background through `/api/reader`. The raw `throughTurn` values count completed resource timing entries at sampling time and can exclude unfinished work. They cannot establish a total bandwidth saving.

## Business logic

* The purchase dialog, API and credit settlement share the same bundle definitions. Creation and polling share session validation, origin checks, session refresh and rate-limit responses. Creation retains the IP quota and polling retains the per-wallet and IP quota. A malformed JSON value such as null gets a 400 before a quote or purchase. The invoice intent and final invoice both check the wallet's recovery status inside their transactions.
* Manual and stale reservation releases use one refund calculation and ledger write. Both close pending holds and preserve the current day's spending when the original reservation belongs to another day. Settlement retains separate rules for shortfalls, additional charges, exact charges and excess refunds.
* Image generation validates immutable request inputs separately from allowed progress updates. The admission and update functions share those fields with storage. Server credentials stay outside the stored records. Bulk jobs share their allowed states and scope types with the schema.
* The reading pass and the later canon pass use one record builder. The second adds stage assignments and prompt provenance. A build now writes each imported work to a temporary file in the same directory before replacing the reader's file.

The original application counter includes src and convex excluding tests and generated Convex bindings. It measured 29,515 → 29,519 physical lines, 1,667,565 → 1,664,355 bytes and 261,817 → 260,774 emitted JavaScript tokens. Exact repetition fell from 2,083 to 1,146 tokens. That 45.0% reduction applies only to repeated runs of at least 60 tokens. Total emitted tokens fell 0.40%. The wider count, including tests, scripts and Next configuration, went from 65,569 to 65,705 lines and 3,590,923 to 3,594,785 bytes. It excludes dependencies, data, documents and local evidence. The extra tests and reader behavior have a maintenance cost.

## Verification and recovery

The production manifests retained all 42 public patterns and added GET /api/reader. Its traced deployment files include the WEB edition. The app and Convex typechecks, both production builds, 1,797 tests across 163 files and the overlapping full-scale rehearsal of 191 tests passed. Lint reported `✖ 9 problems (0 errors, 9 warnings)`. The edition check walks all 31,102 verses and verifies the text hash, four manuscript notes and 88 painting and thumbnail pairs. The 88 local public image responses matched the archive.

Ardia passed desktop, mobile, landscape and tablet journeys, local Ask and follow-up, map, notes, image retry, chapter and book changes, appearance persistence and local guest and administrator sessions. The account test used simulated Lightning invoices and payment polling. No live payments, new image or video generations, external publishing or production changes were made. The two [recorded Google requests and images](Ultra-review.md) matched offline.

The following development failures led to the final checks.

* Convex reported `TS2550: Property 'hasOwn' does not exist on type 'ObjectConstructor'.` Its ES2021 target now uses an equivalent own-property check. The standard typecheck includes Convex.
* `page.waitForURL: net::ERR_INTERNET_DISCONNECTED` reproduced the baseline chapter failure, a Contents miss and a direct edge with preloading disabled. `page.waitForFunction: Timeout 4000ms exceeded.` reproduced Back to the original entry. The final offline journey covers all four. A fallback assertion first reported `page.waitForResponse: Timeout 4000ms exceeded while waiting for event "response"` because the data URL included a query. It now checks the pathname and requires a successful server response.
* A null purchase body threw `TypeError: Cannot read properties of null (reading 'amountUsd')`. The invalid-body and both bundle replay tests now pass. Type inference during the image refactor also reported TS2339, TS2322 and TS2345. The explicit response contract now derives its field types from the stored records.
* One concurrent suite initially reported `SyntaxError: Unexpected end of JSON input` while the build rewrote the imported Bible. After atomic publication, all 55 concurrent reads saw 66 books and the same hash. The full rerun passed.
* The intentional broken-image and invalid-page checks logged `Failed to load resource: net::ERR_FAILED` four times and `Failed to load resource: the server responded with a status of 404 (Not Found)` once.

## Reproduction

The local ignored archive `output/v3-before-chapters.tar.gz` preserves the baseline source, tests, scripts, manifests and configuration. Use it in a separate directory with the same assets and works and follow the [paired build setup](V3-performance.md#reproduce-locally). Both versions here use Webpack. Use port 3221 before and 3220 after. Run the original mobile and reader benchmarks three times each from this checkout. The supplemental probe is saved locally at `output/measure-chapters.mts` and runs with `node_modules/.bin/tsx output/measure-chapters.mts`. Run `npm run test:chapters` with the current production build on 3220. For connected checks use the [local setup](../README.md).
