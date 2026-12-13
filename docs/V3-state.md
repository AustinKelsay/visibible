# V3 sessions, reader preferences and chapter painting

This compares two local V3 builds, starting with the [menu and startup pass](V3-menu.md). The most consequential fix was a delayed response that could start painting after the reader had dismissed a job. The reproduction caught a single mocked image request. The same test now observes zero.

## What changed

- The standalone reader skips guest session requests on focus as well as on mount. The connected reader shares overlapping refreshes and checks the wallet identity once. One dialog state tracks whether the welcome step or credits panel is open.
- One preferences record merges early choices with saved settings. Restoring a saved preference can no longer reverse an immediate opt-out of automatic painting or reset an early translation or text size change. The translation stays in its cookie. Unrelated saved fields survive.
- Pause, resume and cancel share the same response handling. Done releases waiting workers and invalidates earlier replies. A late automatic pause cannot restore a dismissed error. A late creation reply cannot start a dismissed job. New jobs read the current Advanced settings at creation. The runner retains its existing parallel workers, cross-tab ownership, engine binding, retries and credit accounting.

Seven new tests failed on the earlier implementation and passed after the fixes. They cover the standalone refresh, early preferences, three delayed manual actions, a delayed automatic pause and delayed job creation. The job tests use controlled Convex responses and mock generation requests. They do not establish whether a provider can cancel work already submitted.

## Measurements

| Metric | Before | After | Change |
| --- | ---: | ---: | ---: |
| Standalone session requests on focus, missing session fixture | 2 | 0 | −2 |
| Initial JavaScript transferred in Ardia | 123,654 B | 123,612 B | −42 B |
| Initial scripts compressed separately by the budget check | 123,638 B | 123,596 B | −42 B |
| Application source | 29,186 lines | 29,046 lines | −140 lines |
| Application bytes | 1,646,555 | 1,640,542 | −6,013 |
| Source with tests, scripts and Next configuration | 65,785 lines | 65,729 lines | −56 lines |
| Bytes with tests, scripts and Next configuration | 3,599,818 | 3,597,904 | −1,914 |
| Emitted JavaScript tokens | 258,217 | 257,470 | −747 |
| Repeated windows | 777 | 777 | 0 |

The [source comparison](benchmarks/v3-state.json) checks the starting figures against the previous report. Application counts exclude tests and generated bindings. The five changed application files went from 1,180 to 1,040 lines. The three test files grew by 84 lines. No benchmark threshold changed.

The [focus probe](benchmarks/v3-state-focus.json) opened Genesis 1:1 in a fresh Ardia context for each standalone production build. Both were idle with no session traffic before a synthetic focus event. During the next 500 ms, the earlier build sent a GET then a POST to the session fixture. The updated build sent neither. With an existing session the earlier build could have needed only a GET. A separate connected local run sent one successful GET and no POST across two overlapping focus events, preserving an unsent question. The 42-byte change is too small to support a page speed claim. This pass did not benchmark chapter latency.

## Verification on this working tree

- Production build, type checks for app and Convex, source and reader budgets passed. Vitest passed 1,832 tests across 163 files. Lint exited successfully with four existing warnings in recovery, credits, paid chat and verse generation.
- Source checks validated 31,102 Bible verses, 2,527 Holmes units and 789 Alice units. All 88 archived images matched their verse and hash. Two saved Google AI Ultra results passed offline checks. No live image provider was called.
- Ardia passed offline chapter and book transitions, reverse navigation, history, Contents and failed-preload fallback. Four viewport sizes passed. Keyboard, chapter links, history, dock and map checks required no verse request. Advanced needed no additional scripts after the menu settled. The connected reader preserved the question through model search, feedback, Contents and picture controls. Guest and admin access, simulated payment and feedback checks passed.
- The reader intentionally exercised failed image requests and an invalid verse, logging `Failed to load resource: net::ERR_FAILED` three times and `Failed to load resource: the server responded with a status of 404 (Not Found)` once.
- The first baseline probe reported `locator.waitFor: Timeout 30000ms exceeded.` Its exact accessible-name locator did not match the split heading. Checking the article heading text instead exposed `AssertionError [ERR_ASSERTION]: Returning to a standalone chapter tried to open a guest session` on the earlier build. The same assertion passed on the updated build.
- One connected run reported `Error: Extension context invalidated.` from an Ardia extension content script. The same probe passed on retry with the error assertion intact. The two temporary production servers were intentionally stopped with SIGTERM (exit 143) after checks. The local development reader and Convex stayed available.
