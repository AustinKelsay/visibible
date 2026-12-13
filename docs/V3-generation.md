# V3 generation and credits

## What readers get

A double click on Paint now issues one request. The reader follows a request already in progress, shows an error if it fails and allows a deliberate retry. It waits for a saved painting to appear without fetching a price for another picture. Closing the menu leaves active work running and stops requests for prices that no one can see. Reopening the menu after a painting finishes gets a new price.

Chapter painting reads the catalog without setting up a single-verse request. The verse controls track one attempt from submission through completion. Automatic painting still requires opt-in and the full estimate for guests. A model marked unavailable stays off even if the catalog supplies an empty reason. Explicit requests retain the existing credit allowance, maximum charge and stale-price confirmation.

## Work measured in tests

| Scenario | Before | After |
| --- | ---: | ---: |
| Candidate reservations read on the first cleanup | 102 | 2 |
| Generation record writes for one successful paid image | 3 | 2 |
| Session reads to admit an owner-only prose request | 2 | 1 |
| HTTP submissions from a double click in one render | 2 | 1 |
| Quotes through completion with a closed menu | 2 | 1 |
| Quotes while waiting for the saved picture | 2 | 1 |

The [wallet test](../tests/convex/reactive-wallet.test.ts) creates 100 closed holds, one marked open hold and one older-format hold without a marker. All have the same timestamp. Each pass can refund one hold. The first reads both candidates to preserve creation order and returns 20 credits. The second reads one and returns 10. The third reads zero. The balance returns from 70 to 100. The counts include the row read ahead from the other group. They exclude the ledger and session lookups that verify a refund.

The new Convex index on reason, pending status and creation time adds index storage and maintenance on ledger writes. The cleanup uses it to skip rows marked closed. Older rows without markers still need a ledger check until backfilled. The cleanup keeps its existing age and batch limits, verifies settlement before refunding and leaves active videos alone. No backfill was run.

The [route tests](../src/app/api/__tests__/generate-image/credit-flow.test.ts) count calls at the Convex client. A prepared request now saves its rendering packet and billing identity in the same transaction before a hold. The final write records the result. Older callers can still queue a request without a packet. In the paid fixture, four credits were held, two charged and one simulated provider call made. The server checks the session and work readiness concurrently when possible. Private prose uses the session that passed the access check.

The [reader](../src/app/__tests__/spread.test.tsx) and [menu](../src/app/__tests__/picture-menu.test.tsx) tests count HTTP requests with a simulated image service. The double-click case measures submissions. It does not establish that anyone was charged twice. These checks measure work performed locally. No production latency, provider speed, billing or artistic quality was measured.

## Size

The [raw counts](benchmarks/v3-generation.json) start at the end of the [reader and Ask pass](V3-reader.md). The local source archive is `output/v3-before-generation.tar.gz`. The counters and benchmark scripts are unchanged. Broad totals cover 466 files on each side, including scripts, tests and Next configuration. Generated bindings are excluded. The production budget uses John 1:6 with Webpack, bundled art and public Convex and local Ask settings empty.

| Measure | Before | After |
| --- | ---: | ---: |
| Application lines | 29,216 | 29,131 |
| Application bytes | 1,648,631 | 1,643,918 |
| Emitted JavaScript tokens | 258,135 | 257,789 |
| Tokens in repeated runs of at least 60 | 777 | 777 |
| Lines including scripts, tests and configuration | 65,661 | 65,645 |
| Bytes including scripts, tests and configuration | 3,593,436 | 3,592,679 |
| Initial scripts, gzip bytes | 142,522 | 142,369 |
| Initial HTML, gzip bytes | 10,327 | 10,327 |

## Verification

The final `npm test -- run --maxWorkers=2` passed 1,820 tests across 163 files. The separate full-scale rehearsal passed 191 tests across 17 files, including activation and retirement of a 31,102-moment work with an owner edit. Those tests overlap the main suite. Both TypeScript checks, the production build, script budget, source check and `git diff --check` passed. Lint reported `✖ 5 problems (0 errors, 5 warnings)`. One warning concerns starting automatic painting in a React effect.

Ardia passed offline chapter and book changes, history, Contents and failed-preload recovery. The connected reader passed four layouts, local Ask, picture retry and navigation. The account journey passed with simulated invoices. The browser deliberately blocked media and visited a missing verse, logging `Failed to load resource: net::ERR_FAILED` four times and `Failed to load resource: the server responded with a status of 404 (Not Found)` once.

The edition check covered 31,102 Bible verses, 2,527 Holmes passages and 789 Alice passages. All 88 archived images matched their verses and file hashes. The two recorded Gemini cases for Genesis 1:3 and Daniel 6:22 matched offline. No new images, live payments or OpenRouter requests were made.

## What the failing tests caught

* The initial route check reported `expected [ …(3) ] to have a length of 2 but got 3`. Saving the rendering packet with the request removed the separate update.
* Both hidden-price cases and the double click reported `expected [ …(2) ] to have a length of 1 but got 2`. The tests now cover reopening and following the original request.
* The first session counter used a qualified function name with a helper that expects the short name and reported `expected +0 to be 1`. The corrected counter showed `expected 2 to be 1` before the access check and admission began sharing the same session.
* The cleanup fixture first expected one candidate. That excluded the second group's lookahead. With both groups counted, the old run still read 102 rows. Both reads are included in the reported result.
* During simplification, a catalog with an empty unavailability reason led to `expected [ { reference: 'John 1:6', …(7) } ] to have a length of +0 but got 1`. The corrected reader shows the default unavailability message and sends neither a quote nor a generation request.
