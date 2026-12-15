# Contents drawer

Contents presents the current chapter as a wall of verse tiles alongside quick shortcuts to illustrated chapters, a horizontal chapter picker, and a searchable book picker so the user can jump anywhere in Scripture.

## Sub-features

- `contents-open-close` opens the `Contents` dialog from the desktop or phone dock and closes via `Close contents` or `Escape`.
- `contents-shortcuts` jumps directly to an illustrated chapter (such as `Acts 13, 28 pictures`) from the `Illustrated chapters` strip.
- `contents-book-filter` opens the book picker, filters books with `Find a book`, and selects a matching book.
- `contents-chapter-verse-jump` switches chapters in the `Chapter` group and navigates to a specific verse tile (e.g., John 3:16).

## How to get to it (user POV)

- On desktop, click the reference button in the bottom dock (`<Reference>, Contents`, e.g., `Genesis 1:1, Contents`).
- On a phone, tap the book icon button (`Contents`) in the bottom reader pill.
- Inside Contents, click an `Illustrated chapters` shortcut, pick a chapter number button (`Chapter <N>`), click `<Book>, choose a book` to open and search the book list, or click any verse tile (`Verse <N>`).

## Driving it with verify-visibible

Preconditions:

- Visibible standalone server is healthy at `http://127.0.0.1:3229` and `doctor` returns `ok: true`.
- Standalone bundled paintings include `Acts 13` (28 pictures), `Acts 14` (28 pictures), `Genesis 1` (31 pictures), and `Genesis 2` (1 picture).

- **Shortcut jump to an illustrated chapter.** Open `/genesis/1/1`, open Contents via `Genesis 1:1, Contents`, verify `Illustrated chapters` is visible, and click `Acts 13, 28 pictures`. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature contents-drawer --entry desktop-shortcut --viewport desktop --step "goto:/genesis/1/1" --step "click:role:button:Genesis 1:1, Contents" --step "waitfor:role:dialog:Contents" --step "waitfor:role:navigation:Illustrated chapters" --step "snapshot:contents-open" --step "click:role:link:/Acts 13, 28 pictures/" --step "waitfor:url:/acts/13/1" --step "waitfor:heading:Acts 13:1" --step "assert:img-loaded:Picture of Acts 13:1" --step "snapshot:after-shortcut-acts-13-1"`
  Contents closes, the URL changes to `/acts/13/1`, and the Acts 13:1 painting loads.
- **Book search, chapter pick, and verse jump.** From `/genesis/1/1`, open Contents, click `Genesis, choose a book`, type `John` into `Find a book`, select `John`, pick `Chapter 3`, and click the `/john/3/16` tile (`Verse 16, not painted yet`). Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature contents-drawer --entry book-search-and-verse-jump --viewport desktop --step "goto:/genesis/1/1" --step "click:role:button:Genesis 1:1, Contents" --step "waitfor:role:dialog:Contents" --step "click:role:button:Genesis, choose a book" --step "fill:label:Find a book:John" --step "snapshot:book-filter-john" --step "click:role:button:John" --step "click:role:button:/^Chapter 3(,|$)/" --step "waitfor:css:a[href=\"/john/3/16\"]" --step "snapshot:john-chapter-3-wall" --step "click:css:a[href=\"/john/3/16\"]" --step "waitfor:url:/john/3/16" --step "waitfor:heading:John 3:16" --step "waitfor:text:/God so loved the world/i" --step "snapshot:after-jump-john-3-16"`
  The reader navigates to `/john/3/16` and displays John 3:16 text with zero `pageErrors`.
- **Phone Contents open and close.** On a phone viewport (`390x844`), open Contents from the `Contents` button and close it with `Close contents`. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature contents-drawer --entry phone-open-close --viewport phone --step "goto:/genesis/1/1" --step "click:role:button:Contents" --step "waitfor:role:dialog:Contents" --step "assert:no-overflow" --step "snapshot:phone-contents" --step "click:role:button:Close contents" --step "waitfor:hidden:role:dialog:Contents"`
  The full-screen phone Contents dialog opens without overflow and closes cleanly.

## Gotchas

- Pressing `ArrowLeft` or `ArrowRight` while Contents is open is intentionally stopped so arrow keys never turn the spread underneath.
- In standalone mode (without local Convex), `Paint the chapter` controls do not render; verifying bulk chapter painting requires `--connected` mode (and/or the `priced` stub in `npm run capture:reader -- --only paint-chapter`).
- Chapter buttons for chapters that have pictures include `, has pictures` in their accessible name (e.g., `Chapter 1, has pictures`); match chapters with `/^Chapter <N>(,|$)/`.
