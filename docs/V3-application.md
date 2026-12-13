# V3 purchase and generation fixes

This pass starts from the [chapter reader](V3-chapters.md). Four cases failed in tests against the previous behavior.

* After cancelling one invoice and starting another, a late response for the first could display “Payment Received!” on the second. The dialog now checks one payment at a time, discards obsolete responses and pairs the QR image with its Lightning request. Closing the dialog still allows a pending payment to resume. The dialog resets when the guest changes. A success message in this test concerns the browser only. There was no evidence of a duplicate credit.
* A changed image price could be replaced by another automatic quote after 400 ms. The offer stays attached to its confirmation while the guest, balance, passage and settings remain the same. The server still validates each acceptance. A matching expired price can retry once under the same request ID.
* A failed video pricing request left the reader without a way to retry. The picture menu now offers Reload video pricing without starting a job.
* Switching guests in an open picture menu could show the previous guest's unconfirmed video request. The menu now restores the request for the guest and passage being viewed. Returning to the previous guest restores their pending retry when browser storage is available.

## Shared rules

The image request owns its cancellation and completion. Its error handling has one place to update the display and report a sanitized category. Authentication, account recovery, image generation, bulk jobs and video requests use the same browser cookie reader. Login still validates the origin, session, CSRF token, body size and rate limits. It compares fixed-size HMAC digests.

The quote schema and the quote operations use the same terms. Direct image cost records and retries use one validated event shape. A test registers the local cost component, records a cost and then replays the same generation through the retry queue. It checks that the original record is reused and that the queued payload excludes the server secret and the reason for the retry. This covers sequential redelivery. Concurrent writes and third-party billing remain outside that test.

## Size

| Measure | Before | After |
| --- | ---: | ---: |
| Emitted application JS tokens | 260,774 | 259,640 |
| Tokens in repeated runs of at least 60 | 1,146 | 840 |
| Application source lines | 29,519 | 29,373 |
| Application source bytes | 1,664,355 | 1,656,903 |
| Lines including scripts, tests and Next configuration | 65,705 | 65,627 |
| Bytes including scripts, tests and Next configuration | 3,594,785 | 3,591,122 |
| Initial reader scripts, gzip bytes | 142,927 | 142,801 |

The 26.7% drop in exact repetition is a subset of the 0.43% drop in total emitted tokens. Both trees use the same counters and file filters. The before and after [source measurements](benchmarks/v3-application.json) include the largest remaining repeated blocks. The ignored local archive `output/v3-before-application.tar.gz` contains the source, test and script baseline. Run `npm run measure:logic` and `npm run test:source` in each tree. The script budget uses local Webpack production builds with the public Convex and Ask variables empty and the same John 1:6 route. This pass did not benchmark turn latency again.

## Verification

The standalone production build retained the same route list. Both TypeScript checks passed. Lint reported `✖ 8 problems (0 errors, 8 warnings)`. The connected local account journey verified the guest balance, simulated Lightning QR, dismissal, resume, cancel, payment polling, feedback draft, appearance after reload and local administrator login. All 88 public image responses matched the archive. The offline chapter journey covered both directions, crossing a book boundary, history, Contents and the normal server fallback when read-ahead fails.

The Google AI Ultra replay checked two recorded requests and original images offline. This pass used no live provider generation, payments or publishing and changed no production deployment.

An initial targeted run reported `Error: Test timed out in 5000ms.` followed by `Error: No button Visibible menu`. The subsequent four-worker run reported `8 failed | 1793 passed (1801)` across the two settings files and a map test, including `AssertionError: expected null not to be null` while waiting for the map. All 26 tests in those files passed together with one worker. Test limits and performance thresholds were unchanged.

The final complete run, `npm test -- run --maxWorkers=2`, passed all 1,801 tests across 163 files. Ardia passed all four layouts, local Ask and follow-up, manuscript notes, history, verse navigation, map context and picture retry. The intentional picture failures logged `Failed to load resource: net::ERR_FAILED` four times. The invalid verse check logged `Failed to load resource: the server responded with a status of 404 (Not Found)` once.
