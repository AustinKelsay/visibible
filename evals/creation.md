# Creation reading continuity

Run `npm run benchmark:creation` from a clean, committed checkout with dependencies installed. The command builds the app, starts a temporary production server on loopback, and drives Ardia with a new profile on macOS. The build needs the usual Next.js build inputs. The browser journey uses local assets, blocks external and API requests, and exercises the World English Bible fallback. It makes no production analytics calls.

The score is the number of turns without a gap, out of 34 on each of desktop (1440×900) and phone (390×844). From the cover through Genesis 2:3, the browser holds each requested painting until at least 250 ms after its turn, even if the app tried to prefetch it. The cover itself loads normally. The reader can still show the previous painting until the requested one decodes.

At each animation frame from the click through two frame callbacks after decode, the probe checks for an image with a current source, intrinsic width, rendered height and nonzero opacity. It checks both turn buttons for visibility, viewport fit and a reachable center point. This DOM readiness check can miss an image hidden with CSS `visibility` and cannot certify every pixel presented by the compositor. Check CSS visibility separately with `img.checkVisibility({ opacityProperty: true, visibilityProperty: true })` and inspect the waiting screenshot and the 34 settled screenshots per viewport.

A run fails on any gap, inaccessible navigation, missing sample, wrong image path, wrong reference link, mismatched imported verse text, missing completion, page error, failed HTTP response or refused request. The user-facing story remains usable if a painting fails, but a missing painting fails this benchmark.

- `npm run benchmark:creation -- validate` runs calibration offline.
- `npm run benchmark:creation -- resume` reuses completed viewports for the same commit, environment and suite.
- `npm run benchmark:creation -- compare evals/results/creation/<before>/run.json evals/results/creation/<after>/run.json` checks the suite, environment and both sets of samples before printing scores. Results and screenshots stay local.

## Measured results

| Revision | Desktop clean turns | Phone clean turns | Frames missing loaded art, desktop / phone | Hidden controls |
| --- | ---: | ---: | ---: | ---: |
| b775a1f8, original reader | 0/34 | 0/34 | 1,101 / 1,164 | 0 |
| b17e2924, reused image element, reverted | 0/34 | 0/34 | 1,213 / 1,131 | 0 |
| 4ca21f50, retained decoded painting | 34/34 | 34/34 | 0 / 0 | 0 |
| a863d4f0, final merged reader (short-screen sky + broken-cover guard) | 34/34 | 34/34 | 0 / 0 | 0 |

The first attempt retained pixels in a waiting screenshot, but the image element lost its loaded source. Keeping the decoded element mounted until replacement passed the same test. Frame counts depend on the display and timing, so compare clean turns. The portrait review covered all 34 scenes. Widening the sky keeps both lights visible in Genesis 1:16. Moving the crop toward the figures keeps both people visible in Genesis 1:27–29.

This test simulates a full reading. Measure real starts, resumes, finishes and shares separately using [client analytics](../llm/context/ANALYTICS.md).
