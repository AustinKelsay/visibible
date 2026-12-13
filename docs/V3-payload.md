# V3 reader JavaScript

The first reader visit downloaded 16,167 fewer bytes of JavaScript (11.3%) in both measured chapters. All seven startup scripts are counted through network idle. The savings come from loading painting controls, the chapter job runner and three Advanced sections when needed. Returning to an active job still starts recovery automatically.

## Reader results

Each cell is the median of six visits to a local production build. The comparison starts at the [cold startup version](V3-cold.md).

| Measurement | Before | After |
| --- | ---: | ---: |
| JavaScript on either route | 142,535 B | 126,368 B |
| Genesis 1:1 total download | 494,309 B | 478,144 B |
| Genesis 1:1 first content | 900 ms | 844 ms |
| Genesis 1:1 full painting | 2,662 ms | 2,566 ms |
| Genesis 1:1 DOMContentLoaded | 2,107.5 ms | 1,999.5 ms |
| Genesis first turn after idle | 80 ms | 79 ms |
| John 1:5 total download | 249,708 B | 233,542 B |
| John 1:5 first content | 798 ms | 900 ms |
| John 1:5 DOMContentLoaded | 1,838.5 ms | 1,747.5 ms |
| John first turn after idle | 103 ms | 103 ms |

Genesis transferred 3.3% fewer bytes in total and John transferred 6.5% fewer. The first text on John appeared 102 ms later at the median. Its slowest first content went from 1,088 to 1,476 ms. The slowest Genesis painting went from 3,968 to 3,460 ms. Server response times ranged as high as 1,549 ms before and 889 ms after. Maximum observed layout shift was below 0.004 for both builds. The byte savings were consistent. The timing results vary too much to claim a universal speedup.

## Cost of opening Advanced

In [eight additional visits](benchmarks/v3-payload-menu.json) on Genesis 1:1, the first expansion fetched 10,670 bytes of JavaScript. The updated reader had then loaded 137,038 bytes, still 5,497 fewer than the previous build. There is a real wait on first use.

| Time to show all three sections | Before | After |
| --- | ---: | ---: |
| First expansion | 54.5 ms | 277 ms |
| Reopen in the same visit | 32 ms | 36.5 ms |

These are medians of four visits per build with the same throttling. The probe opened the corner menu after network idle, then timed a programmatic click on Advanced until the frame after all three section headings had width. Empty model catalogs were fixtures. It measures panel availability, excluding live model retrieval. Connected readers who need painting or job recovery will download more code. The standalone savings do not predict their total session cost.

## Source cost

The [same source counter](benchmarks/v3-payload.json) measured 29,167 → 29,223 application lines (+56), 1,645,997 → 1,649,042 source bytes (+3,045) and 65,725 → 65,802 lines including tests, scripts and Next configuration (+77). Emitted JavaScript grew from 258,069 to 258,544 tokens. Repeated token windows remained at 777. This change reduces initial transfer and adds a small amount of application code.

## What moved

- The reader still checks for an active chapter job on startup. A job loads the worker immediately, even with Contents closed. Otherwise the worker loads when the chapter controls need it. It stays mounted as the reader moves on. An automated recovery test checks that a job can resume without losing an unsent question.
- The connected reader can show chapter text while the single-picture controls load. The alternate-style prompt uses the same module. Quotes and purchase authorization stay separate from the display catalog.
- Saved settings still apply before expansion. Opening Advanced loads image settings, the answering model and Bible passage details. Appearance, Welcome and feedback controls remain available while they load. Prose keeps its smaller set of choices.
- Session, wallet and saved-picture state are still available on entry. No billing rules, provider routes, artwork, verse content or prefetch distances changed.

## Measurements

The [24 visits](benchmarks/v3-payload-ardia.json) used two warmed local Next production servers, each running the standalone reader. A sequence of old, new, new, old ran three times. Each step opened Genesis 1:1 and John 1:5 in separate, fresh Ardia contexts. The viewport was 390 × 844 with touch, reduced motion, 4× CPU slowdown, 100 ms latency, 200,000 bytes/s down and 93,750 bytes/s up. The guest chat quote was a fixture. No samples were discarded.

Browser bytes count encoded bodies through network idle, including automatically requested scripts and the next painting. They exclude headers. The unchanged script budget recompresses files locally, giving 142,519 and 126,352 bytes. The visitor measurements include 16 additional bytes in each build. The Genesis largest contentful paint had to be the full illustration, which also had to decode. John had to show chapter navigation. Every turn had to reach the correct heading and URL. The next Genesis picture also had to decode and remain visible on the next frame.

These short local runs exclude the root redirect, server startup, CDN behavior and connected Convex latency. DOMContentLoaded does not establish hydration time. The connected development check separately visited a saved picture, opened Advanced, Contents and the picture menu, checked the unsent question, navigated to an unpainted verse and returned. It checked that no image or video generation request was submitted. The account journeys use simulated billing, and the Ultra check reads recorded Google outputs. This pass did not exercise a live paid provider.

## Verification notes

The final suite reported `163 passed (163)` files and `1824 passed (1824)` tests. Production build, typecheck, chapter, reader, local account, source and script checks passed. Lint reported `4 problems (0 errors, 4 warnings)` in recovery, buying credits, paid chat and automatic generation. The data checks validated all 31,102 Bible units, both prose works and 88 archive responses against their verses and hashes. Both recorded Ultra cases matched.

The original script scan failed on single-picture generation, then the chapter worker and then pricing. The final build passed all three checks and the unchanged 150,000-byte script budget. The 30,000-line source budget is also unchanged.

The first bulk run reported `9 failed (9)`, including `Error: Chapter painting is loading`. An early full run reported `1 failed | 1823 passed (1824)` in the video test. The first Advanced run reported `4 failed | 34 passed (38)`. Those tests inspected the page before the newly deferred components had loaded. They now wait for the imports and retain the existing assertions. The prose test then reached a fixture with a missing model name and reported `TypeError: Cannot read properties of undefined (reading 'replace')` on both focused and full runs. The fixture now includes the name and provider from the model contract. A new assertion checks the displayed name. The focused rerun reported `83 passed (83)`.

The first connected probe flagged the video configuration GET. The probe now checks the request method so it can distinguish configuration from generation. Another attempt reported `Extension context invalidated.` The final connected run passed with browser errors checked. The reader journey deliberately interrupts an image transfer and requests an invalid verse. Its console included `Failed to load resource: net::ERR_FAILED` three times and `Failed to load resource: the server responded with a status of 404 (Not Found)`. The journey passed on four layouts. Both temporary benchmark servers exited with status 143 after intentional shutdown.

## Reproduction

The ignored local archives [earlier source](../output/v3-before-payload.tar.gz) and [probes](../output/payload-probes.tar.gz) preserve the two inputs. Use two temporary copies of this project with the same dependencies, public files and imported works. In the earlier copy replace the source directories and configuration with the snapshot contents. Build both with the public Convex and local Ask URLs unset for standalone mode. Start the earlier build on 3221 and the updated build on 3220. Warm both routes on each build. Extract the probes under the updated copy's output directory and set TMPV to a writable directory. The capture helper uses a new temporary Ardia profile on this Mac.

```sh
node output/probes/inspect.mjs 3220
node_modules/.bin/tsx output/probes/paired.mts final 3221 3220 3220 3221 3221 3220 3220 3221 3221 3220 3220 3221
python3 output/probes/stats-final
node_modules/.bin/tsx output/probes/advanced.mts menu 3221 3220 3220 3221 3221 3220 3220 3221
```

The stats script writes the 24-visit file in the temporary copy. The Advanced probe writes menu.json in TMPV. The separate connected probe needs the local development reader on 3219 with its seeded database.
