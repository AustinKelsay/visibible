# V3 reader performance and feature checks

The initial reader fits under 150,000 compressed JavaScript bytes. It downloaded 24% less in total and the median load event came 616 ms sooner in local mobile emulation. Visible content appeared only 54 ms sooner. Chapter crossings were slower in the primary run. Keep the original V3 baseline for future comparisons.

[All primary samples, file counts, duplicate locations and route inventory](benchmarks/v3-performance.json) · [Original V2 to V3 comparison](V3.md) · [Google image checks](Ultra-review.md)

## Reading

Both columns refer to V3. The baseline is the local first pass before this change. Both builds ran together on the same Mac with a warm local Next.js server, bundled illustrations, no connected backend, and the same simulated free guest quote. These numbers describe a local production build under emulation. They do not predict physical phone performance, production traffic or a cold server.

| Measurement | Before | After |
| --- | ---: | ---: |
| John 1:6 initial scripts, gzip bytes | 195,663 | 142,471 |
| John 1:5 browser JavaScript, encoded bytes | 196,116 | 142,487 |
| Initial HTML, encoded bytes | 10,622 | 10,314 |
| Initial stylesheets, encoded bytes | 18,625 | 18,292 |
| All initial resources including HTML, encoded bytes | 322,479 | 245,101 |
| First contentful paint | 1,028 ms | 974 ms |
| Largest contentful paint observed before interaction | 1,028 ms | 974 ms |
| Sum of initial layout shifts without recent input | 0 | 0.00229 |
| Load event end | 2,346.8 ms | 1,731.3 ms |
| First opening of Look after network idle | 370.2 ms | 174.4 ms |
| John 1:51 to John 2:1 | 154.2 ms | 182.4 ms |
| Same-chapter turn, unthrottled | 6.5 ms | 6.6 ms |
| Same-chapter turn, unthrottled p90 | 7.9 ms | 8.2 ms |
| Extra John 1 requests per 20 turns | 0 | 0 |

The same script budget passed at 142,490 gzip bytes with local Convex and Ask configured. That separate check covers script size only.

### Test conditions and limits

* In each of three batches, Ardia visited before, after, after, before with separate browser contexts at 390 × 844 and reduced motion. The mobile test used touch emulation, 4× CPU slowdown, 100 ms latency, 1.6 Mbps down and 750 kbps up. The browser cache started cold and worked normally during each visit. The fixture supplied only the guest chat quote. Resource Timing includes automatic requests through initial network idle and excludes headers. The gzip check separately downloads and compresses each unique script from the HTML.
* Mobile figures are medians of six visits per build. The first interaction was a synthetic click after network idle. The timer ends on the first animation frame with a dialog and translation selector. The test also changes type size, verifies a turn and title, then opens John 1:51 and times Next to the first frame with the correct active link. It verifies the new URL and heading, recovery input and About page. These timings exclude the final display paint and do not measure input during hydration.
* The slowest new Look result was 1,950 ms. New chapter crossings included 424.5 and 663.3 ms. All samples remain in the data. Six visits cannot establish a reliable tail latency. The chapter median rose 28.25 ms, or 18.3%.
* The separate unthrottled test sent 20 right-arrow events per visit from John 1:5 through John 1:25. Times run to the animation frame after the exact heading appears. Every URL was checked. The pooled 120 turns per build include every observation. The request count covers John 1 documents and data paths, including prefetch. It does not count unrelated services. There is no measured speedup for these turns.

## Code and tradeoffs

The Pages Router reader now uses Preact compatibility in the browser. Server rendering and the App Router still use React. This adds a dependency and a Webpack rule tied to Next.js 16.4.6's browser layer. Use the package scripts and retest both routers after upgrades. The browser requests fonts when needed, and the next picture still gets preload links. The later font fetch can cause a small layout shift.

Credit settlement and refunds share ledger logic. Image and feedback records share field validation with the schema. Other reductions reuse canonical book data, cleanup routines, rate windows, spend checks and the Convex bytes decoder. The image evaluation runner uses Gemini requests in both its offline and direct paths. Its former OpenRouter adapter was inaccessible through the supported live provider options. The app's paid routes remain present.

| App source | Before | After |
| --- | ---: | ---: |
| Physical lines including CSS | 29,818 | 29,515 |
| Bytes including CSS | 1,685,955 | 1,667,565 |
| JS and TS files | 254 | 254 |
| Emitted JavaScript tokens | 265,394 | 261,817 |
| Tokens in later copies of exact sequences | 3,637 | 2,083 |

The original source counter is unchanged. Both measures include src and convex and exclude generated Convex bindings, test directories and test/spec files. No production files moved out of those roots in this pass. Tests, scripts, framework configuration, dependencies and docs are outside these totals. The new verification tools add maintenance work.

The token counter transpiles each file to ESNext with the TypeScript JSX transform and removes types and comments. It counts parsed tokens without bundling, minification or dead-code elimination. It includes JSX helpers and punctuation. Repetition counts subsequent exact 60-token windows, merging overlap within each later occurrence. Renamed or reordered equivalents can escape detection. The 42.7% reduction applies only to this small repeated subset. Total emitted tokens fell 1.35%. Neither metric measures complexity directly.

### Check against the original repositories

[Source counts for all four trees](benchmarks/v3-source.json) use the same V3 counter on each checkout. The wider count includes JS, TS and CSS under src, convex, scripts and tests, plus next.config.ts. It includes tests inside those folders and excludes generated bindings. The prior V3 snapshot uses its unchanged V2 tests directory. Assets, datasets, dependencies, lockfiles and other configuration are outside these figures.

| Checkout | App tokens | Repeated subset | Wider lines | Wider bytes |
| --- | ---: | ---: | ---: | ---: |
| V1 at 83b80fa5 | 250,838 | 4,695 | 73,548 | 3,491,858 |
| V2 at 3ec384e | 269,815 | 4,757 | 78,901 | 3,769,732 |
| First V3 pass | 265,394 | 3,637 | 65,518 | 3,592,368 |
| Current V3 | 261,817 | 2,083 | 65,569 | 3,590,923 |

Across the wider scope this pass saved 1,445 bytes while adding 51 lines. Current V3 has 3.0% fewer app tokens than V2 and 4.4% more than V1. Historical line reductions overstate how much logic went away. The products differ in local features and test coverage. There was no paired V1 timing run in this pass.

## Follow-up on chapter crossings

After the primary regression, a [separate diagnostic](benchmarks/v3-chapters.json) recorded four more visits per build across three boundaries in each visit. The same mobile constraints and quote fixture applied. Each fresh context went straight to John 1:51, then Genesis 1:31, then Psalm 118:29. The test waited for network idle at each start, clicked Next and verified the active link, URL and exact heading. The two batches used the same order as above. This omits the earlier Look interaction and has different cache history. It stays separate from the primary benchmark.

| Destination | Before median | After median | Before data request median | After data request median |
| --- | ---: | ---: | ---: | ---: |
| John 2:1 | 161.7 ms | 158.6 ms | 120.8 ms | 118.6 ms |
| Genesis 2:1 | 142.7 ms | 138.2 ms | 125.5 ms | 123.5 ms |
| Psalm 119:1 | 190.1 ms | 187.0 ms | 144.2 ms | 140.7 ms |

Each crossing fetched the destination data once. The transfer took most of the observed time. There were slow samples on both builds, including 847.7 ms before and 529.6 ms after. These results do not establish a consistent improvement or resolve the primary regression. No additional chapter cache was introduced.

## Feature evidence

* The 37 page and API patterns remain. The two production manifests matched on 42 public patterns including icons, metadata and the 404. An internal framework error entry differed between bundlers. A matching route inventory cannot prove equivalent behavior.
* 1,791 tests passed in 162 files. The separate full-scale rehearsal passed 191 tests in 17 files, with overlap between the suites. The edition test walks 31,102 WEB verses, checks the ordered text hash and both navigation directions, counts four manuscript notes and verifies 88 archived image and thumbnail pairs. All 88 local public image responses matched the archive.
* Ardia reader journeys passed at 1440 × 900, 390 × 844, 667 × 375 and 768 × 1024. Coverage includes painted and unpainted verses, image retry, whole picture, chapter changes, swipe, keyboard, Back and Forward, Contents, map context, notes, Ask and a local Gemma follow-up. Some journeys run only at specific sizes.
* The account journey checked appearance after reload, guest balance, an unsent feedback draft and local administrator login and persistence. Browser fixtures supplied invoice creation, QR data, resume, cancellation and payment polling. No live payment, external generation, live video or social publishing was run. The image review rechecked two existing recordings offline. No new Ultra credit use or current account eligibility was verified.
* Production builds and typechecking passed. Lint reported `✖ 9 problems (0 errors, 9 warnings)`. The reader journey deliberately aborts an image and opens an invalid verse. Its console recorded `Failed to load resource: net::ERR_FAILED` four times and `Failed to load resource: the server responded with a status of 404 (Not Found)` once.

## Reproduce locally

Use Node 26.12.1, Ardia and two isolated directories without production credentials. The ignored local archive `output/v3-before-performance.tar.gz` contains the first V3 source, scripts, package manifests and Next and TypeScript configuration. To rebuild that version, use a separate copy of the V3 project with the same public files, styles and imported works. Replace src, convex and scripts with the archived directories and restore the archived root files. The archive excludes environment files, local databases, dependencies and build output. The tests directory from V2 provides the wider baseline count.

In both clean directories, give each process its own secrets. Use port 3221 for the baseline and 3220 for current V3.

```sh
export NEXT_PUBLIC_CONVEX_URL='' NEXT_PUBLIC_CONVEX_SITE_URL='' NEXT_PUBLIC_LOCAL_ASK=''
export TRUSTED_PROXY_IPS=127.0.0.1 ADMIN_PASSWORD=''
export SESSION_SECRET="$(openssl rand -hex 32)" IP_HASH_SECRET="$(openssl rand -hex 32)"
npm ci --ignore-scripts
npm run build
npm run start -- --hostname 127.0.0.1 --port 3220
```

Warm the two readers, then run from current V3. The prior build uses its original Turbopack scripts. The current one uses Webpack.

```sh
export CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation
npm run test:budget -- http://127.0.0.1:3220
npm run test:size -- http://127.0.0.1:3221
npm run test:source
npm run measure:logic
npm run measure:logic -- /path/to/before
for batch in 1 2 3; do
  npm run benchmark:mobile
  npm run benchmark:reader
done
```

Use the [local setup](../README.md) for the connected tests. Run `npm run typecheck`, `npm run lint`, `npm test -- --run --maxWorkers=5` and `npm run rehearse`. With the seeded local services on ports 3219, 3390 and 3391, run `npm run test:local`, `npm run test:reader` and `npm run test:account`. The offline `npm run test:ultra` needs the original ignored recordings.

## Development failures and recovery

* The old build failed the new check with `AssertionError [ERR_ASSERTION]: Initial scripts must be below 150,000 gzip bytes`. The old 200,000-byte check remains unchanged.
* `Error: Export preload doesn't exist in target module` led to declarative image preload links. A global renderer alias caused `Minified React error #31` and `page.evaluate: Execution context was destroyed, most likely because of a navigation`. The final alias only targets the Pages browser layer. An unconfigured probe also returned `403 /api/chat/quote`. Both paired builds now use the same guest quote fixture. The old dev process exited 1 during the config change. Its redirected log recorded “ERROR: This build is using Turbopack, with a `webpack` config and no `turbopack` config.” The package scripts now use `--webpack` for development and production builds. The restarted local server returned HTTP 200 with the Genesis 1:31 text on port 3219.
* `page.goto: Timeout 6000ms exceeded.` occurred during development compilation of the invalid verse page. The warmed route returned 404 and the journey passed. `page.evaluate: ReferenceError: __name is not defined` came from a serialized helper and was corrected in the harness.
* `locator.waitFor: Timeout 30000ms exceeded.` occurred with heading whitespace and again when testing visibility on the zero-height root element. The checks now verify exact heading text and URL, plus the visible reader's color scheme before and after reload. `locator.click: Timeout 30000ms exceeded.` came from assuming the wrong selected credit bundle. The test now explicitly chooses the intended amount.
* `AssertionError [ERR_ASSERTION]: genesis-1-3-light/classical must match the recorded Gemini request` exposed the old offline provider shape. The offline runner now reproduces the recorded native Gemini request.
* The first supplementary chapter probe failed with `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:` and actual `Psalm 119:1`, expected `Psalms 119:1`. The test now expects the reader's canonical singular heading. Both complete batches passed.
