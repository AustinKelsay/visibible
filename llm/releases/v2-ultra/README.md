# Direct Gemini image experiment

This was a two-case development check using the Classical style, the November 10 frozen reference snapshot and the lean one-call prompt. The Google AI Ultra account was checked in AI Studio for eligible monthly developer credits before execution. The evaluation key is kept outside the repository.

| Verse | References | Time | Estimated list price from returned usage |
| --- | ---: | ---: | ---: |
| [Genesis 1:3](../../../evals/images/runs/v2-ultra/images/genesis-1-3-light__classical__a1.jpg) | 1 | 13.475 s | $0.0460785 |
| [Daniel 6:22](../../../evals/images/runs/v2-ultra/images/daniel-6-22-lions__classical__a1.jpg) | 2 | 17.338 s | $0.0557520 |

Both direct Google requests returned images. Total estimated usage was $0.1018305 at [Google’s published rate](https://ai.google.dev/gemini-api/docs/pricing). This is usage accounting. The provider response does not show final credit attribution or a cash charge. The two images remain outside the public reader. Neither constitutes a scored release benchmark.

[Recorded provider and commit](run-started.json) · [Prompts and image hashes](results.ndjson) · [Usage ledger](ledger.json) · [Outcome](run-finished.json)

The evidence belongs to the commit in run-started.json. Subsequent changes restricted the runner to direct Google and removed ambient credential selection. The following command rehearses the same input cases locally without calling any service.

```sh
npm run evals:lean -- run --run v2-ultra --offline
```
