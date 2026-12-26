# Bible text and translations

[The API client](../../src/lib/bible-api.ts) fetches chapter text from `https://bible-api.com/data/{translation}/{bookId}/{chapter}`. `getVerse()` selects a verse from that chapter. `getVerseByReference()` uses the reference endpoint; image and video requests use it only for a reference that is not in the app's own form (see below).

- `TRANSLATIONS` defines selectable translations; `DEFAULT_TRANSLATION` is WEB. A selectable translation does not guarantee upstream coverage for every verse.
- [Static structure](../../src/data/bible-structure.ts) supplies book slugs and chapter/verse counts for navigation. URL validation uses this structure, not an upstream text lookup.
- Completed chapter responses use the existing Next.js fetch cache with 30-day revalidation and book/chapter/translation tags. There is no process-local completed-response cache. A table of at most 256 active lookups coalesces concurrent readers by book/chapter/translation; entries disappear on success, missing text, failure or the 10-second fetch deadline. Requests beyond that active capacity fail as retryable before another fetch starts. `clearBibleApiCache()` only clears active lookup bookkeeping (used by tests); it does not invalidate Next.js cache entries.
- The small active table remains because the installed Next.js `dedupe-fetch` bypasses React memoization for requests with an explicit abort signal, and image HTTP handlers are outside the React render tree. Successful response lifetime belongs to Next; the optional 256-completed-entry/24-hour process cache from the spec is unnecessary.
- Invalid static chapter/verse locations, HTTP 404 and absent verses return `null`. Chapter network, timeout, invalid-payload and other HTTP failures raise a retryable `BibleApiLookupError`; unsuccessful lookups are removed from the active table. Reference lookup returns `null` for HTTP 400/404 and raises with upstream status for other HTTP failures, including 401/403, as well as network errors. Both endpoints have a 10-second timeout.
- The chapter endpoint has nested `translation.identifier`/`translation.name` metadata and verse `book` fields; the reference endpoint uses `translation_id`/`translation_name` and `book_name`. The adapter validates chapter identity and maps canonical book names from the static structure. See the [provider endpoint](https://bible-api.com/data/web/JHN/3) and [implementation](https://github.com/seven1m/bible_api/blob/master/app.rb).
- Reader failures stay at the requested URL with retry and translation controls. For WEB they are reached only when the imported text is also unreadable. Invalid URLs use the not-found screen. The page's adjacent chat context uses only the loaded chapter; image generation resolves its own neighbors ([Image generation](IMAGE-GENERATION.md)), and navigation still crosses book boundaries.
- [The translation helper](../../src/lib/get-translation.ts) reads the translation cookie and accepts only own keys of `TRANSLATIONS`, falling back to the default.

## Default translation: imported text as stand-in

Server code reads chapters through [Scripture](../../src/lib/scripture.ts), not the client above. For every translation but the default it calls the client unchanged. For WEB it uses the service's chapter only when it arrives within 2 seconds and holds exactly the verses the static structure counts, in order. Otherwise it serves the same chapter from the [imported World English Bible](WORK-INPUT.md) (`works/bible-web/work.json`, traced into the reader, illustrated story, chat and video routes in [next.config.ts](../../next.config.ts)). That covers four cases:

- **Slow.** The reader stops waiting after 2 seconds. The lookup is not cancelled, so a late answer can still fill the fetch cache.
- **Failed.** Network errors, non-404 statuses and rejected payloads. The service returns a blank verse in Luke 17, Acts 8, Acts 15, Acts 24 and Romans 16, which the client rejects for the whole chapter; before this stand-in those five chapters showed "temporarily unavailable" in the default translation.
- **Missing.** HTTP 404 or no verses.
- **Different verses.** The service prints the closing doxology at Romans 14:24–26 where the app counts 23 verses.

The imported text is the 2020 classic edition the images are drawn from; the service's WEB is an older edition, so wording differs slightly between the two, psalm titles are part of verse 1, and Psalm 119's Hebrew letter headings sit inside the verse text. Each affected chapter is logged once per server instance (`Scripture service <reason> for <book> <chapter>`). If the imported file cannot be read, the service's own answer or error stands, as before. Other translations never use it.

## References in image and video requests

[`resolveGenerationPassage()`](../../src/lib/generation-passage.ts) reads a reference in the app's own form (a full book name, a chapter and one verse, such as "Romans 16:26"; case and spacing are ignored) against the app's static verse list, with no call to the service. The reader always sends this form, so a request from the reader needs only the chapter, which the stand-in above covers for the default translation. That includes Romans 16:26–27, which the service does not have. A known book with a chapter or verse the app does not count is refused without any lookup.

Any other form, such as "Rom 16:25" or "1 Jn 4:8", is identified by the service's reference endpoint, which has no stand-in: it fails when the service does, and is refused when the service names several verses, none, or one the app does not count. Either way the verse text and its neighbours come from the selected translation's chapter.

[The verse page](../../src/app/[book]/[chapter]/[verse]/page.tsx) assembles text and adjacent context. Preference persistence is documented in [Preferences](PREFERENCES.md).

[Imported reference works](WORK-INPUT.md) provide a separate offline WEB input, the generic image engine's text source. Its importer preserves the 31,102 navigation IDs, normalizes WEB's Romans doxology placement, and explicitly attributes four readings taken from WEB footnotes where its main text is blank. The reader's selected translation is still fetched from the service, with that import standing in for a WEB chapter the service cannot supply (above). The image is always drawn from the imported text, never from the selected translation; the passage check before admission reads the selected translation through the same stand-in.

## Translation coverage evidence

The [coverage snapshot](../../tests/fixtures/scripture-coverage.json) records the provider book listings and Genesis 1 / Revelation 22 responses for all 16 selectable translations, sampled on 2026-09-08 UTC. All returned Revelation 22. Genesis 1 returned 404 for Cherokee, YLT, OEB-CW and OEB-US. Cherokee listed 27 books; the others listed 66, which demonstrates that a book listing alone cannot establish chapter coverage. The [provider documentation](https://bible-api.com/) also describes YLT as NT only.

These are representative samples, not a whole-corpus audit or a permanent availability guarantee. Static navigation retains the existing 66-book structure and verse counts; differing versification is not remapped. A statically valid but absent verse shows unavailable translation text. Do not infer other chapter coverage from these samples or bulk-download the provider to fill gaps.
