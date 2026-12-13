# V3 menu and reader startup

Opening the Visibible menu prepares the Advanced panels. The model catalogs are requested only when Advanced expands. Prose prepares only its image settings. A separate browser check verified that after the menu settled, expansion needed no additional scripts and requested both Bible catalogs. The previous build still needed three scripts at that point.

## Menu timing and transfer

Medians of four visits per build and interaction, under the conditions below.

| Genesis 1:1 | Before | After |
| --- | ---: | ---: |
| Expand immediately after opening the menu | 237.5 ms | 204 ms |
| Expand after 350 ms in the menu | 249 ms | 38 ms |
| Reopen, immediate group | 40.5 ms | 31.5 ms |
| Reopen, 350 ms group | 39 ms | 30 ms |
| Initial JavaScript | 126,368 B | 123,654 B |
| JavaScript with menu open for 350 ms, still collapsed | 126,368 B | 134,346 B |
| JavaScript through first expansion | 137,038 B | 134,346 B |

The updated menu used 10,692 bytes to prepare Advanced, even if the reader never expanded it. A menu-only visit therefore transferred 7,978 bytes more JavaScript than before. The updated reader saved 2,714 bytes on entry and 2,692 bytes through expansion. The slowest immediate expansion took 354 ms, compared with 252 ms before. With the pause, all four updated expansions took 36–46 ms. Opening Advanced instantly under all network conditions remains out of reach.

## Code and behavior

Image options now share a radio button implementation. Chat search filters and groups its models in one pass through the display logic. The feedback form and optional prompt load separately from the initial reader. A single record now supplies both the displayed picture and its feedback context. Previously, feedback could see no picture while a verse lookup was pending, even though the reader already showed the correctly styled picture from the chapter. A regression test reproduces that case.

The [source measurements](benchmarks/v3-menu.json) use the previous scope. Application source shrank by 37 lines and 2,487 bytes to 29,186 lines and 1,646,555 bytes. Including tests, scripts and Next configuration the net change was −17 lines and −1,053 bytes. Emitted JavaScript went from 258,544 to 258,217 tokens. The repeated-token count stayed at 777.

## Cold reader results

Medians of six visits per route per build. These small differences do not establish a consistent change in perceived page speed.

| Reading | Before | After |
| --- | ---: | ---: |
| Genesis 1:1 total download | 478,144 B | 475,427 B |
| Genesis first content | 736 ms | 748 ms |
| Genesis full painting | 2,444 ms | 2,432 ms |
| Genesis DOMContentLoaded | 1,739.5 ms | 1,714 ms |
| Genesis first turn after idle | 35.5 ms | 32.5 ms |
| John 1:5 total download | 233,542 B | 230,827 B |
| John first content | 732 ms | 720 ms |
| John DOMContentLoaded | 1,460 ms | 1,439.5 ms |
| John first turn after idle | 44 ms | 45.5 ms |

## How to interpret the numbers

Both local Next production builds ran the standalone reader with warm server caches. Each visit started with an empty browser cache in a fresh Ardia context with touch, reduced motion, a 390 × 844 viewport, 4× CPU slowdown, 100 ms latency, 200,000 bytes/s down and 93,750 bytes/s up. The earlier build is the [previous V3 reader](V3-payload.md). Neither build used production services.

- The [menu probe](benchmarks/v3-menu-advanced.json) ran an old, new, new, old sequence twice. Each build visit used two separate Genesis 1:1 contexts. One expanded Advanced immediately after the corner menu click and the other waited 350 ms. The pause is a test condition, not an estimate of typical reader behavior. Measurements begin at the expansion click and end on the animation frame after the headings for image settings, answering model and passage details have layout. The probe then collapsed and reopened Advanced. The quote and empty model catalogs were fixtures. This measures the panels, excluding retrieval of live model data.
- The [reader probe](benchmarks/v3-menu-ardia.json) ran the same order three times, visiting both Genesis 1:1 and John 1:5 in separate contexts at each step. Only the guest chat quote was a fixture. The full Genesis painting had to be the largest element and decode successfully. A first turn after idle had to reach the expected heading and URL. The next illustrated verse also had to decode and remain visible on the following frame.
- Bytes are encoded response bodies through idle, excluding headers. The seven startup scripts recompress locally to 126,352 and 123,638 bytes in the unchanged budget check. Browser measurements include another 16 bytes on both sides. The standalone reader has no connected wallet or feedback action. The first use of feedback on a connected reader now downloads its code. Readers who enabled the optional prompt will fetch its code on entry. These cases were checked for functionality separately, outside the timing comparison.
- Medians use all samples. The runs do not measure CDN behavior, Convex latency, the home redirect, real model response times or a representative population of devices.

## Verification

The initial readiness probe sampled catalog calls too soon and reported `actual: []`. Waiting for the catalog result exposed the baseline failure, `Expanding Advanced still depends on downloading JavaScript after the menu is ready` with `10 !== 7` scripts. Both development and production readers then reported `new scripts on expansion 0`. The feedback regression first failed to find the watercolor picture. The corrected reader showed it even with the individual query still pending. The original startup check reported `Feedback and its optional prompt are still downloaded on every verse` and passed after the change. The two separate Pages chunks recompressed locally to 2,902 bytes for feedback and 1,480 bytes for the optional prompt.

The connected development probe verified model search with a fixture including both a suggested and a regular model. It checked the empty result, picture context, feedback focus, return focus, unsent question, chapter painting control, picture menu, unpainted verse and Back. It made no generation submission. Both temporary benchmark servers were intentionally stopped after use and exited with status 143. The development reader and local backend were left running.

The reader's image retry and invalid-verse tests deliberately produced `Failed to load resource: net::ERR_FAILED` three times and `Failed to load resource: the server responded with a status of 404 (Not Found)`. Billing was simulated. The Ultra checks used two recorded Google outputs. The tests made no live paid image request.

Final checks passed in 163 files with 1,825 tests. The production build, type check, source and script budgets, four reader layouts, offline chapters, book boundaries, payment simulation and account checks passed. The data checks validated 31,102 Bible verses, both prose works and 88 original image responses with verse and file hashes. Lint reported `4 problems (0 errors, 4 warnings)` in recovery, the credits modal, paid chat and automatic generation.

## Reproduction

The ignored [previous source snapshot](../output/v3-before-menu.tar.gz) and [browser probes](../output/menu-probes.tar.gz) are local to this checkout. Use two temporary copies with the same public assets, imported works and dependencies. In the first copy replace the source directories and configuration with the snapshot. Use the [standalone build instructions](V3-performance.md) in each, serving the earlier copy on 3221 and updated copy on 3220. Warm both routes before measuring. Extract the probes under the updated copy's output directory and export TMPV pointing to a writable temporary directory.

```sh
node output/probes/inspect.mjs 3220
node_modules/.bin/tsx output/probes/ready.mts 3220
node_modules/.bin/tsx output/probes/advanced.mts menu 3221 3220 3220 3221 3221 3220 3220 3221
python3 output/probes/menu-stats
node_modules/.bin/tsx output/probes/paired.mts final 3221 3220 3220 3221 3221 3220 3220 3221 3221 3220 3220 3221
python3 output/probes/stats-final
```

The stats scripts write measurements in the temporary copy. The connected probe separately needs the seeded local reader on 3219. All probes use the project's isolated Ardia launcher on this Mac.
