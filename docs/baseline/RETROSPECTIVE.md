# Visibible v2 • 11 December 2026

**Give me a Bible I want to keep turning the pages of.** Let me see the story, ask a side question, and get straight back to the words. Make the places someone has painted easy to find. When I paint the next chapter, make the people and places feel like they belong to the same story.

That is my interpretation of the requests, with the most weight on what happened when you actually read Genesis and Acts. The strongest evidence for the picture book is your November redesign decision. The strongest evidence for painting is that you were doing it yourself, one chapter at a time.

## What changed my mind

A design made for a fully painted Bible optimizes for **0.28%** of the text today. The public [book index](https://visibible.com/api/public/images/books) listed two books. Following every chapter in that index returned these latest pictures on December 11.

| Chapter | Verses with pictures | Verses in text | What it tests |
| --- | ---: | ---: | --- |
| [Genesis 1](https://visibible.com/api/public/images/chapters/genesis/1) | 31 | 31 | A whole picture book in miniature |
| [Genesis 2](https://visibible.com/api/public/images/chapters/genesis/2) | 1 | 25 | The first page turn into an unpainted verse |
| [Acts 13](https://visibible.com/api/public/images/chapters/acts/13) | 28 | 52 | A speech, then a mid-chapter gap |
| [Acts 14](https://visibible.com/api/public/images/chapters/acts/14) | 28 | 28 | Picking up the pictures again |
| Remaining 1,185 chapters | 0 listed | 30,966 | The ordinary reading experience |
| Total | 88 | 31,102 | 31,014 verses without a listed picture |

All 88 latest records were Classical. I downloaded all 88 JPEGs, checked the file signatures, found 88 distinct SHA-256 digests, and matched each reference and page address against the imported text. The originals total 72,636,920 bytes. This measures publicly discoverable coverage at one point in time. It does not count older paintings, private styles or videos. It says nothing about how often readers choose these chapters. [API snapshot](chapters.json) · [File sizes and hashes](checksums.json)

**The smallest honest demo starts at [Genesis 1:31](https://visibible.com/genesis/1/31).** Turn twice. The first turn crosses a chapter. The next runs out of art. If the result feels like a broken gallery or a checkout prompt, the product failed in three pages.

## Five decisions worth challenging, in order

1. **What does an unpainted page offer?** Give the reader the surrounding text, with the current verse clearly marked. Keep one verse address and the same page turns. Never pass off the previous verse’s picture as this one. Offer painting as a deliberate action.
2. **How does someone find a story with pictures?** Keep the gold marks you asked for. Also put all illustrated chapters together in Contents, with the actual number of paintings. Someone in John can reach Acts 13 without guessing the book. Count from the very same records the page displays.
3. **Does reading need an account session?** V1 wraps the page in five providers, including sign-in, credits and bulk work. Make the text render from the verified local edition before any remote work. A session outage should cost a reader no words.
4. **Is the generation pipeline the biggest simplification left?** V1 already makes one image call. Its earlier planner was removed. Preserve the independent verse identity, surrounding text, canon and references until an isolated comparison earns a further cut. Keep the shared library and the option to contribute to it.
5. **How much belongs in the reader?** Side questions are part of reading. Model choices, invoices and batch recovery serve different decisions. Give those operations their own place. A paid action still needs its price, consent, durable receipt and recovery. Removing that work from the reading screen does not eliminate it.

## Where the evidence is thin

- **Missing.** There is no direct cross-book list of illustrated chapters in the described v1 Contents flow. An uncovered verse has a paint action but little adjacent context. There is no evidence here of how many people finish a chapter.
- **Assumed.** Four public style choices do not mean four illustrated editions. A selected style can fall back to another. The latest-image endpoint cannot establish how many alternatives exist.
- **Weak.** The current text can come from a remote WEB response or the imported edition. Ten sampled public descriptions matched the import after whitespace normalization. Two had different line breaks. Unifying the default source is practical. Preserve explicit translation choice separately.
- **Blind spots.** A visual benchmark cannot measure whether someone keeps reading. The November 25 holdout improved overall from 36/49 to 39/49 at its launch threshold, while Bible examples went from 24/27 to 23/27. Keep reporting these separately. A one-picture success can still produce a monotonous sequence, as you saw with Paul’s speech.

## Five directions

| Direction | Best argument | Cost |
| --- | --- | --- |
| Trim v1 in place | Quick access to all existing operations | Fails the request for a separate version |
| Reproduce every feature in a fork | Preserves familiar capabilities | Copies the current coupling before testing its value |
| Publish curated illustrated stories only | Every turn can be beautiful | A reader cannot open any passage |
| Make continuous chapter text the whole product | Good context and graceful gaps | Loses the picture-book rhythm you chose |
| **Build an independent reader with an optional illustration at each verse** | Preserves the page turn, supports every verse and lets readers find painted chapters | Requires explicit choices about which creation tools to bring across and how |

I recommend the last. Borrow adjacent context from the continuous reader and direct discovery from the curated edition. Keep one address in all views. Treat an explicitly opened question like a bookmark in a conversation. Closing it should return to the exact verse. [BibleProject](https://help.bibleproject.com/hc/en-us/articles/4478975400727-I-m-new-to-the-app-How-do-I-get-started) is a useful precedent for attaching context to a passage. [W3C’s controls guidance](https://www.w3.org/WAI/tutorials/carousels/controls/) supports retaining named previous and next controls alongside touch gestures.

## What to measure before calling this simpler

| Reading path | V1 baseline | Proposed v2 test |
| --- | --- | --- |
| Default text sources | 2, remote WEB plus local fallback | 1 verified local WEB edition, zero external text calls |
| App-level providers surrounding the reader | 5 | 0 required to display a verse |
| Finding illustrated chapters from any verse | Book and chapter drill-down with dots | Open Contents and choose any painted chapter in two actions |
| Blank or misnumbered verses | 0 in imported text | 0 across 31,102 addresses, with all four source notes |
| Existing latest picture associations | 88 at capture | Every captured association survives, plus a deliberately missing image exercise |
| Server work to turn a page within a loaded chapter | V1 uses route navigation and prefetch | No new text request within the chapter |

The v1 spread folder contains 36 non-test TypeScript files and 6,323 lines at e77c43f7. This includes maps, generation, video and settings. Comparing that total to a reader that delegates those functions would exaggerate savings. Compare the same journeys and record any delegated behavior separately. No speedup or reduction in total product complexity has been demonstrated yet.

## Evidence and limits

I retrieved message histories for 42 earlier user-created Visibible conversations visible in the current T3 project, from October 13 through December 6. Their 11,912 message records include inherited copies and 448 distinct strings marked as user input, including short confirmations and quoted material. I also scanned 54 earlier local Codex archives. I reviewed relevant original requests and decisions, with special attention to the November 9 simplification, November 15 redesign, and November 24–27 reading sessions. This was not a line-by-line human review of every transcript, attachment or tool trace. Private transcripts and credentials stay out of this packet.

I compared the local checkout at 83b80fa5 to cached origin/main at e77c43f7. The Bible input and structure are unchanged across them. The imported 66 books match all 1,189 chapter counts and every sequential verse number. Luke 17:36, Acts 8:37, Acts 15:34 and Acts 24:7 have source notes. Sampling included all four, Romans 16:27, Genesis 1:1 and 2:2, John 1:5, Psalm 119:176 and Acts 13:21. One initial Luke request returned “curl: (28) Connection timed out after 10005 milliseconds”. All ten requests succeeded on the subsequent run.

Repository evidence includes the [one-call decision](https://github.com/AustinKelsay/visibible/blob/e77c43f7/docs/adr/0012-one-image-call-from-the-text.md), [holdout results](https://github.com/AustinKelsay/visibible/blob/e77c43f7/llm/releases/2026-11-25-lean-v10-check/README.md), [reader behavior](https://github.com/AustinKelsay/visibible/blob/e77c43f7/llm/context/NAVIGATION.md) and [analytics limits](https://github.com/AustinKelsay/visibible/blob/e77c43f7/llm/context/ANALYTICS.md). The approach follows [Gabriel’s retrospective](https://x.com/gabriel1/status/2130749150522114306). Historical scores are evidence from v1. No new image model was run.
