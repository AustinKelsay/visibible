# V3 cold startup

On an illustrated first visit, the reader gives the current painting the connection before it requests the next one. Once the opening page loads, the reader prepares one painting ahead as usual. The server also sends the reader stylesheet URL in an HTTP Link header. This lets the browser fetch it before parsing the HTML. The original stylesheet link remains in the page for browsers that ignore the hint.

## What readers saw

The [24 Ardia visits](benchmarks/v3-cold-ardia.json) compare the prior image delivery build with the current working tree. All figures in the table are medians of six fresh browser contexts per build per route.

| Local production build | Before | After |
| --- | ---: | ---: |
| Genesis 1:1 first content | 1,118 ms | 734 ms |
| Genesis 1:1 full painting | 2,992 ms | 2,600 ms |
| Genesis 1:1 DOMContentLoaded | 2,089.5 ms | 2,088.5 ms |
| John 1:5 first content | 1,086 ms | 836 ms |
| John 1:5 DOMContentLoaded | 1,848.5 ms | 1,844.5 ms |
| Genesis 1:1 encoded bytes through idle | 494,275 | 494,309 |
| John 1:5 encoded bytes through idle | 249,659 | 249,708 |

Genesis 1:1 shows the full 184,132-byte original. The next 66,934-byte painting used to start downloading alongside it. In all six updated visits that request started 6–19 ms after the first transfer finished. The next image still downloads even if the reader stays on verse 1. John 1:5 shows chapter text. Both pages fetched the 18,357-byte stylesheet exactly once per visit.

The median opening improved. The slowest Genesis painting took 3,196 ms after the change and 3,124 ms before. The host was under substantial, varying load. The maximum measured layout shift was 0.00255 on the updated John route. Six samples per route and build cannot establish a reliable worst case. DOMContentLoaded was similar, and this test does not measure time to hydration.

## The first turn

Waiting for the opening page can cost an impatient reader time. In a separate probe that sent the right arrow as soon as the load and first image checks finished, the two original turns took 88 and 85 ms. The updated turns took 348 and 79 ms. After 800 ms of reading, the original turns took 87 and 80 ms and the updated turns took 81 and 79 ms. These are individual observations. If a reader turns while a picture is still in flight, the remaining transfer can delay its display.

The main benchmark waits for network idle before turning. Its median first-turn time on Genesis went from 101 to 90 ms and on John from 112 to 90.5 ms. Each turn had to reach the correct URL and heading. The Genesis check also waited for the next painting to decode and remain attached with positive width on the following animation frame.

## Method and scope

- The local Next production servers ran the standalone reader with warm server caches. Each sequence visited the prior build, the updated build twice and the prior build again. At each step a new Ardia context opened each of Genesis 1:1 and John 1:5 directly. Three sequences gave 24 observations. Separate immediate and 800 ms first-turn probes used one such sequence apiece on Genesis.
- The viewport was 390 × 844 with touch, reduced motion, 4× CPU slowdown, 100 ms latency, 200,000 bytes/s down and 93,750 bytes/s up. Only the guest chat quote used a fixture. Browser paint entries measure first content and largest content. The full painting was the largest element on every Genesis visit. Bytes include automatic requests through idle, excluding headers.
- Cold means an empty browser cache. These measurements exclude server process startup, the root redirect, production infrastructure and connected Convex latency. A separate HTTP check followed the home redirect to Genesis 1:1 and confirmed the original verse and painting. Production HTML advertised the exact stylesheet URL. Next data responses had no stylesheet hint.
- The [source counts](benchmarks/v3-cold.json) use the unchanged prior scope. The change added 22 application lines and 37 lines including tests, 171 emitted JavaScript tokens and no additional repeated sequences. Seven initial reader scripts grew from 142,473 to 142,519 gzip bytes. HTML grew from 10,321 to 10,324 gzip bytes on the John 1:6 budget route.
- The ignored local archive `output/cold-probes.tar.gz` contains the measurement scripts. Extract it under `output/` in a temporary copy of V3. Set TMPV to a writable directory. With the prior production build on 3221 and updated build on 3220, run `node_modules/.bin/tsx output/probes/paired.mts paired 3221 3220 3220 3221 3221 3220 3220 3221 3221 3220 3220 3221`. For the first-turn probes use `early.mts` with either `immediate` or `reading` and one set of four ports. The launch helper uses a fresh temporary Ardia profile on this Mac.

## Verification

- All 1,823 tests passed across 163 files. Production build, TypeScript, source size, bundle size, work hashes and whitespace checks passed. Lint reported `✖ 5 problems (0 errors, 5 warnings)`.
- Ardia passed all four reader sizes, question and follow-up, image retry, map, history, offline chapter and book boundaries, failed preload fallback, account and simulated payment checks. The deliberate media abort and missing verse produced `Failed to load resource: net::ERR_FAILED` and `Failed to load resource: the server responded with a status of 404 (Not Found)`.
- All 88 local public image responses matched the expected verse and hash. Two recorded Google Ultra cases matched offline. No paid provider or live payment was used.
- The regression test initially reported `AssertionError: expected '<link rel="preload" as="image" href="…' not to contain 'genesis-1-2.webp'`. The initial header probe returned `actual: null`. Both passed after the changes.
- An exploratory heading locator returned `locator.waitFor: Timeout 7000ms exceeded.` before the paired experiment. The final probe uses the visible reader journey's URL and exact heading text checks on both builds. During server startup the readiness check saw `curl: (7) Failed to connect to 127.0.0.1 port 3220 after 0 ms: Couldn't connect to server`. The server was ready before measurement. Temporary benchmark processes were stopped intentionally after their checks (exit 143).
