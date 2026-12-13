# What v2 proves

The unit of delivery is a reader action. The [spec](../.scratch/visibible-v2/spec.md) preserves all live features, superseding the narrower first proposal. The branch started with the complete v1 route inventory at e77c43f7. All 36 existing page and route files remain. The new development-only local Ask route is extra.

| Local ticket | Evidence | Limits |
| --- | --- | --- |
| [01 · Read](../.scratch/visibible-v2/issues/01-read-a-chapter.md) | Walked 31,102 addresses in both directions, checked the WEB text digest, 1,189 chapter counts and four source notes. Exercised Psalm 119 and the 404 page. | Other translations depend on their external service. |
| [02 · Turn](../.scratch/visibible-v2/issues/02-turn-the-illustrated-pages.md) | Opened the whole painting, returned to the text, crossed Genesis 1 and 2, swiped, used arrows and back, deliberately failed media loads and retried. | Coverage of the latest pictures does not reconstruct a private or historical library. |
| [03 · Find](../.scratch/visibible-v2/issues/03-find-the-paintings.md) | Jumped from John to Acts 13 in two actions. Tested a newly illustrated chapter with a private picture ahead of two visible ones. Read all 88 images from the local public API and matched their bytes to the corresponding verse files. | Counts describe illustrated verses. History and variants depend on what has been saved in v2. |
| [04 · Explore](../.scratch/visibible-v2/issues/04-explore-in-context.md) | Opened the map in John 1, returned to the chapter, asked about Genesis 1:3 and followed up using local Gemma. Paid and free chat logic runs against test providers. | No paid question or external answer quality test. |
| [05 · Create](../.scratch/visibible-v2/issues/05-create-and-play.md) | Route, UI and Convex tests cover prices, credit reservations and returns, chapter recovery, styles, image history, video jobs and playback. Ran the full-size rehearsal including activation and retirement of the complete Bible. | No provider-backed app purchase, generation or real video job. |
| [06 · Accounts](../.scratch/visibible-v2/issues/06-keep-accounts-separate.md) | Created a new guest, validated a Convex bearer token, upgraded that guest to local administrator, and checked local health. Invoice, recovery, feedback, public API, Nostr and operations have automated coverage. | No live Lightning, Strike, Nostr publication, account migration or deployment. |
| [07 · Google](../.scratch/visibible-v2/issues/07-evaluate-images-through-google.md) | [Two real Google calls](../llm/releases/v2-ultra/README.md) on the recorded evaluation commit. Replayed both inputs offline after restricting the runner. | No full holdout score or independent billing reconciliation. |

## Standards

The review found duplicated cookie names, repeated mode checks, inconsistent imports and indentation, and a second configuration point for Lightning. The reader and chat now use one translation cookie constant, the local chat checks share one function, and the payment proxy derives its node from the invoice URL. The root Next configuration retains a relative import for its Node loader. The review also noted a repeated verse lookup in page metadata and rendering. Both now use the same edition, though each still selects the verse.

## Spec

The review found missing connected shortcuts and art, old site links in Nostr and the sitemap, and differing Scripture sources between reading and paid Ask. The import writes the archive into independent storage. Connected Contents uses the current visible records. The app URL supplies outbound links. The reader and both question paths now use the same WEB source. Direct Google evaluation ignores arbitrary shell credentials. The separate local Ollama option lets the real Ask interface work without a paid provider.

The follow-up review also caught a missing retry for a broken prose illustration and a sitemap fallback to localhost. Tests now exercise both. The chapter shortcuts are links, including for modified clicks, and an empty archive entry is skipped safely. A future fully illustrated edition would create more per-book subscriptions when opening Contents. Chapter detail subscriptions start only as their rows approach the visible area.

## Remaining simplification

Local reading no longer depends on an external Bible lookup or a working payment service. The design goals of removing all top-level providers and eliminating every same-chapter route request remain open. The reader retains the v1 provider tree and Next page turns to preserve live behavior. No claim about reader retention, artistic quality or a reduction in overall code size follows from these checks.

## Reading the diagnostics

The browser test deliberately aborts the media request on Acts 14:3 and opens an invalid verse. Ardia logs `Failed to load resource: net::ERR_FAILED` during the first exercise and `404 (Not Found)` during the second. The assertions require successful image recovery and a working error page. Failed API responses are separately collected and fail the test.

## December 11 run

The coverage lane passed 1,789 tests in 162 files, with 88.50% line coverage. The separate full-size rehearsal passed 191 tests in 17 files, overlapping the first suite. TypeScript and the optimized build passed. ESLint reported `13 problems (0 errors, 13 warnings)`. The remaining warnings concern navigation, effect-driven state changes and ref access.

Ardia passed at 1440 × 900, 390 × 844, 667 × 375 and 768 × 1024. The capture command wrote twelve dark and light screenshots across the reading, unpainted and map states. The connected API check verified 88 responses and both guest and administrator access.

For a separate check on the conversion, all original JPEGs were matched against their recorded SHA-256 values. The full and thumbnail WebPs were each compared to all 88 original images using mean absolute pixel differences at 40 × 24. Each of the 176 derivatives was closest to its own verse's original. The repeatable edition test locks those pairings using the [derivative hashes](baseline/edition.json). This catches file swaps, not whether the source artwork accurately depicts its verse.

## Failures found along the way

- `ReferenceError: sourceNote is not defined` caused `locator.waitFor: Timeout 6000ms exceeded.` on the first verse. Passing the note through fixed the render.
- The first backend launch reported `Environment variable GUEST_AUTH_JWKS is used in auth config file but its value was not set.` Local initialization supplies the missing configuration. The first connected reader run encountered `EncodingError: The source image cannot be decoded.` Restarting with the loopback media origins in the content security policy made the images load.
- The first feature suite reported `4 failed | 1778 passed (1782)`. The new context view had removed the unpainted label from the painting controls. The label was restored.
- `Opening in existing browser session.` led to an Ardia-specific launcher. An overlapping profile change then produced `EEXIST: file already exists` for onboarding.json. The launcher now writes the file once before spawning a background browser with its own profile.
- A map check targeted a painting that did not exist. A follow-up selector matched two submit buttons. Narrower locators now target the return control and active conversation. A mobile timeout finding Acts 13 led to the responsive chapter grid.
- Overlapping requests produced `403 (Forbidden)` on guest token refresh and `429 (Too Many Requests)` on the catalog. The client now shares in-flight requests. No rate limit changed.
- A targeted playback regression reproduced `AssertionError: expected <video …(9)></video> to be null` with the other 42 cases filtered out. A picture failure now stops pending playback before the retry. The full suite passed with the added regression test.
