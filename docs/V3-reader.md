# V3 reader and Ask

## What changed for readers

When a verse already has a picture in the loaded chapter, the reader can display it while the direct lookup is in flight. The direct result takes precedence, including when a picture is no longer available. The current picture gets high fetch priority. The next picture, video preload, verse marks and the glow on unpainted pages all use the same chapter data where available. A direct lookup still works across chapter boundaries. A fallback painting loads its own history once and keeps the option to paint in the preferred style.

Ask waits for guest and price information before sending a question that depends on a quote. You can edit or clear it while you wait. A draft survives initial sign-in and wallet reconnection. Changing guests on the same verse clears the draft, pending question, conversation and quote. A stale quote with the same price gets one automatic retry. A changed price still requires confirmation.

## Where the work disappeared

The [Convex tests](../tests/convex/chapter-contents.test.ts) instrument the database reader inside one chapter call. They count query starts and returned documents separately. Neither measure tells us the time to paint a chapter or the number of browser requests.

| Fixture | Measure | Before | After |
| --- | --- | ---: | ---: |
| Empty Psalm 119, 176 verses and four requested styles | Database queries started | 1,056 | 176 |
| Genesis 1 with three pictures on verse 1, including a legacy Classical picture | Documents returned | 5 | 3 |

Empty verses used to search every style after checking the history. They now stop after the history check. When the history is complete, it also supplies the selected picture. Long histories still use the style index so older pictures in the preferred style remain discoverable. The Genesis fixture still selects the newer legacy picture and checks for its video.

## Size and scope

The [raw counts](benchmarks/v3-reader.json) start at the end of the [bulk queue pass](V3-bulk.md). The local baseline archive is `output/v3-before-reader.tar.gz`. The source and logic counters are unchanged. The broader count includes application code, scripts, tests and Next configuration, excluding generated bindings. It grew with the regression coverage.

| Measure | Before | After |
| --- | ---: | ---: |
| Application files | 260 | 259 |
| Application lines | 29,263 | 29,216 |
| Application bytes | 1,650,756 | 1,648,631 |
| Emitted JavaScript tokens | 258,530 | 258,135 |
| Tokens in repeated runs of at least 60 | 777 | 777 |
| Lines including tests, scripts and configuration | 65,621 | 65,661 |
| Bytes including tests, scripts and configuration | 3,590,440 | 3,593,436 |
| Initial reader scripts, gzip bytes | 142,630 | 142,522 |
| Initial HTML, gzip bytes | 10,325 | 10,327 |

The production check measured all seven initial scripts on John 1:6 with Webpack, bundled art and public Convex and local Ask settings empty. This is a small change to the initial download. The database and picture changes matter for the connected reader. No production latency or billing data was collected.

## Verification

Both TypeScript checks, the production build, the script budget, source counter and whitespace check passed. Lint reported `✖ 8 problems (0 errors, 8 warnings)`. The initial type check reported `error TS2698: Spread types may only be created from object types.` The retry code now explicitly checks whether the previous request asked for a fresh answer. Removing two unused imports brought the warning count back to eight.

Ardia passed the production journey offline across chapters, books and history, including Contents and recovery from a failed preload. The connected account journey covered appearance, balance, simulated invoice QR and polling, resume, cancellation, feedback and locally persisted administrator status. No payment was made.

The edition check validated 31,102 Bible verses, 2,527 Holmes passages and 789 Alice passages. The local archive check matched all 88 paintings to their verses and file hashes. The two archived Google Ultra cases for Genesis 1:3 and Daniel 6:22 matched prompts, settings, reference hashes and original files in offline Gemini replay. There was no new generation, live provider test or OpenRouter call.

The final `npm test -- run --maxWorkers=2` passed all 1,817 tests in 163 files. The focused Ask and wallet run passed 40 tests. The separate full-scale generation rehearsal was outside this reader pass.

The first connected run stopped at the intentionally missing John 1:999 with `page.goto: Timeout 6000ms exceeded.` The route returned HTTP 404 with the expected heading on a direct check. The unchanged `npm run test:reader` rerun passed at 1440 × 900, 390 × 844, 667 × 375 and 768 × 1024. It covered local Ask and follow-up, picture retry, map context and chapter navigation. Keyboard, links, history and dock turns made no additional verse request within John 1. The test deliberately blocked image requests and visited a missing verse, logging `Failed to load resource: net::ERR_FAILED` four times and `Failed to load resource: the server responded with a status of 404 (Not Found)` once.
