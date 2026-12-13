# V3 image delivery

The reader keeps chapter pictures subscribed across verse turns while resetting verse controls. It prepares just the next full painting at low priority, including a bundled painting across a chapter boundary. An unpainted destination gets no new image hint. For saved artwork, the thumbnail mounts only while the full image is incomplete. The browser can decode pictures asynchronously.

Public files under `/paintings/` can be served from cache for one hour. Replacing a file in place can leave a reader with the older edition for that hour. Private Convex storage and generation settings are unchanged.

## What changed for a reader

These runs compare local V3 immediately after the generation and credits changes with this working tree. The [browser measurements](benchmarks/v3-delivery-ardia.json) cover two different workloads.

| Standalone production build | Before | After |
| --- | ---: | ---: |
| Median time to the next painting across 16 paced turns | 422 ms | 19.5 ms |
| Slowest paced turn | 874 ms | 23 ms |
| Image bytes per trip through Genesis 1:9 | 1,332,681 | 1,510,415 |
| Image network responses on returning to the start | 1 | 0 |
| Median time across 180 immediate forward and reverse turns | 29 ms | 14 ms |
| Image network responses across those 180 turns | 167 | 32 |
| HTTP 304 responses in that count | 136 | 0 |
| Image bytes across those 180 turns | 6,464,025 | 6,570,211 |

The gain depends on reading time. Stopping at verse 9 downloaded the next painting for an extra 177,734 bytes. The rapid run also transferred more image bytes despite fewer network responses. No initial page load time or public deployment speed was measured.

| Connected development reader, 180 immediate turns | Before | After |
| --- | ---: | ---: |
| Median time to a stable picture | 32 ms | 12 ms |
| Picture checks that had to restart after decode | 100 | 0 |
| Image network responses | 64 | 35 |
| JS heap after the final collection | 10.87 MB | 10.74 MB |

The connected reader used to drop the picture while the direct query caught up. A previously ready element would disappear between checks. The new reader kept it in place throughout this run. Network counts include responses later cancelled. They cannot establish connected bandwidth savings.

After each 60-turn lap, the new connected reader had 374 DOM nodes, 484 listeners and one mounted image. Its post-collection JavaScript heap measured 9.55 MB at the start and 10.41, 10.55 and 10.74 MB after the laps. The final standalone heap was 5.25 MB. These small samples do not establish lower memory usage or rule out a leak. They exclude GPU memory and the browser's decoded image cache.

## How to interpret the measurements

- Ardia used a fresh 390 × 844 context per run with reduced motion. Each visit started at Genesis 1:1 and waited for the first image to decode and the network to settle. The chat quote endpoint returned a fixture in both versions. Artwork came from the real local archive or local Convex storage.
- For the paced runs, the order was before, after, after, before. After the start, the browser emulated 80 ms latency, 500,000 bytes/s down and 150,000 bytes/s up. It waited 800 ms before each right arrow through verse 9, then 850 ms before counting all media including the lookahead. A second visit to verse 1 used the same context. Each build contributed two sets of eight turns.
- Timings start with a synthetic arrow key and require the target heading and picture label, a complete image with positive natural width, full opacity and a visible, attached image after a decode attempt and another animation frame. The check retries if the element disappears. Standalone runs also check each full image URL. This measures browser readiness, without a physical display or input latency measurement.
- For the rapid runs, each lap went from verse 1 to 31 and back without throttling or reading pauses. The browser waited 350 ms at each lap end, collected garbage and sampled its heap and DOM. Connected before and after samples were taken separately on the same local dev service. Network counts use response status events. Bytes use encoded lengths for finished media requests.
- Local reproduction files are in the ignored `output/delivery-probes.tar.gz` archive. Extract it under `output/` in a temporary copy of the project. With a writable TMPV and local servers, run `node_modules/.bin/tsx output/delivery/measure.mts turns paired 3221 3220 3220 3221` and `node_modules/.bin/tsx output/delivery/measure.mts memory stress 3221 3220 3219`. The two standalone ports refer to the prior and updated production builds respectively. Port 3219 is connected. Run its memory case on each revision separately. The temporary production servers were stopped after measurement.

## Size and checks

The [same source counter](benchmarks/v3-delivery.json) reports 29,131 → 29,145 application lines and 65,645 → 65,688 lines including tests, scripts and Next configuration. Emitted logic rose by 109 tokens. Repeated tokens stayed at 777. Initial reader JavaScript rose by 104 gzip bytes to 142,473 across seven scripts. HTML fell by six gzip bytes to 10,321.

- All 1,822 tests in 163 files passed. Production build, typecheck, source and bundle budgets, work hashes, offline chapter navigation, local verification and account journeys passed. Lint reported `✖ 5 problems (0 errors, 5 warnings)`.
- All 88 public paintings and 88 thumbnails matched their original SHA-256 hashes with positive cache lifetimes. The connected public API matched all 88 paintings to their verses. Holding back a full image showed a decoded thumbnail. Releasing it removed the thumbnail. Whole-picture view survived a turn and closed with Escape.
- The reader passed all four layouts, Ask and follow-up, map, image retry, chapter and history navigation. The first invalid-verse visit produced `page.goto: Timeout 6000ms exceeded.` on /john/1/999. The route returned 404 on direct inspection and the unchanged suite passed on retry. The deliberate media abort and missing verse logged `Failed to load resource: net::ERR_FAILED` and `Failed to load resource: the server responded with a status of 404 (Not Found)`.
- A typecheck during Next regeneration reported `error TS6053: File '/Users/plebdev/Desktop/Projects/visibible-v3/.next/types/app/read/page.ts' not found.` among missing generated types. Both TypeScript projects passed after the build. The early browser probe stopped at `page.evaluate: Error: Image did not remain visible`. The paired runs use the same retry and count rule on both versions. Temporary setup errors included `zsh:9: command not found: ln` and `page.evaluate: ReferenceError: __name is not defined`. Both were corrected before measurement.
- The two recorded Google Ultra cases matched their prompts, settings, reference hashes and images offline. No live generation or real payment was attempted.
