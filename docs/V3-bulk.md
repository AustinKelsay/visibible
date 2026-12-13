# V3 bulk jobs and credit accounting

## Painting a chapter

A four-verse test holds the last image open and publishes three progress updates. The tab doing the work used to download the queue three times. It now makes zero queue queries for those updates. The test counts calls at the Convex client boundary. Initial loading, a refresh on Resume, recovery and other tabs still need reads. There is no measurement of production traffic, generation time or chapter-turn latency in this pass.

On a long job, the next page starts at the previous page’s last order and skips only the rows already seen at that order. A coordinator test follows 201 rows across three pages with gaps and ties. A separate Convex test checks the indexed query, older offset callers and guest isolation. The normal queue builder assigns each item a distinct order. Resuming older rows with equal orders preserves their place in the list. Request IDs still use the job, order and attempt.

The tab holding the job renews its lease only after checking who owns it. A delayed timer used to overwrite another tab’s new lease. A second tab can now show the verse being painted while leaving the work alone. A retry checks the current job before taking a lease. Server claims and stable request IDs still protect against concurrent attempts.

## Charging for a saved image

A negative reservation used to increase a test balance from 100 to 101. A non-finite fractional charge could produce a non-finite debit. New holds require a positive finite amount. Actual charges and dollar amounts accept zero, and reject negative or non-finite inputs. A rejected settlement leaves the hold available for a valid retry. The credit ledger now shares the session lookup and generation entry across settlement paths. Fractional chat carry and the balance use a single session update.

The image engine uses the admitted generation ID for the rendering snapshot, success and failure. If an image saves and the debit remains uncertain after retry, the response keeps the image and its pending-billing flag and omits the provisional balance. A replay uses the saved result.

## Size

The [previous V3 pass](V3-application.md) is the baseline. The [raw counts](benchmarks/v3-bulk.json) use the same 467 files on both sides. The local baseline archive is `output/v3-before-bulk.tar.gz`. Run `npm run measure:logic` and `npm run test:source` in both source trees. The production script check uses Webpack, John 1:6 and the standalone configuration with public Convex and Ask settings empty.

| Measure | Before | After |
| --- | ---: | ---: |
| Application lines | 29,373 | 29,263 |
| Application bytes | 1,656,903 | 1,650,756 |
| Emitted JS tokens | 259,640 | 258,530 |
| Tokens in repeated runs of at least 60 | 840 | 777 |
| Lines including scripts, tests and Next configuration | 65,627 | 65,621 |
| Bytes including scripts, tests and Next configuration | 3,591,122 | 3,590,440 |
| Initial reader scripts, gzip bytes | 142,801 | 142,630 |
| Initial HTML, gzip bytes | 10,324 | 10,325 |

## Verification

The final `npm test -- run --maxWorkers=2` run passed all 1,811 tests across 163 files. Both TypeScript checks and `git diff --check` passed. Lint reported `✖ 8 problems (0 errors, 8 warnings)`.

The production build retained the route list. The full-scale rehearsal passed 191 tests across 17 files, including activating and retiring a 31,102-unit work with an owner correction. Those tests overlap the main suite. Ardia passed offline chapter and book changes, reverse navigation, history, Contents and failed-preload recovery. The connected reader passed four layouts, local Ask and follow-up, picture retry, map context and navigation. The account journey covered appearance, guest balance, simulated invoice QR and polling, resume, cancellation, feedback and local admin login.

All 31,102 WEB verses matched the imported work. All 88 public images matched their archived file hashes and verses. Two recorded Google AI Ultra cases matched their prompts, settings, reference hashes and images offline. No live provider call, payment, deployment or external publishing took place.

The reader deliberately broke image loads four times and visited an invalid verse. It logged `Failed to load resource: net::ERR_FAILED` four times and `Failed to load resource: the server responded with a status of 404 (Not Found)` once.

## Failures during development

* The initial assertion printer raised `PrettyFormatPluginError: Cannot convert object to primitive value`. Counting calls directly exposed `AssertionError: expected 3 to be +0 // Object.is equality`. A first attempt at skipping reads also skipped the initial reference, producing `AssertionError: expected 'Genesis 2:1' to be 'Genesis 1:1' // Object.is equality`. That read is preserved.
* The new page argument initially produced ``Error: Validator error: Unexpected field `fromOrder` in object``. The other tab’s missing reference showed up as `AssertionError: expected null to be 'Verse 200' // Object.is equality`. A second queue download after Resume produced `AssertionError: expected 2 to be 1 // Object.is equality`. The delayed heartbeat test observed the previous tab’s ID in place of the replacement owner.
* The charge tests initially reported `7 failed | 86 skipped (93)` under a name filter. Six invalid amounts or costs were accepted or returned a normal business result. The pending image response also included the provisional balance.
* One complete run reported `1 failed | 1810 passed (1811)`. The menu focus test reproduced `Error: element not found` on its own. It now waits for the lazy import to settle inside React’s act before checking the dialog, close button and returned focus. The isolated case passed. Test timeouts and performance thresholds were unchanged.
* A later run reported `5 failed | 1806 passed (1811)` in Advanced. The feedback prompt case reported `Error: Test timed out in 5000ms.` followed by four instances of `Error: No button Visibible menu`. The test now advances each visit’s animation frame and the two-second prompt timer with a controlled clock. It checks that the prompt is absent before advancing that delay. The same 17 visits, default-off behavior, switch and feedback form are covered. Both affected files subsequently passed all 77 cases together.
