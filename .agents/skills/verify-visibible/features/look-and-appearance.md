# Look & appearance preferences

Look lets a reader pick art style, Bible translation, and text size, while Advanced inside the Visibible corner menu controls Dark, Light, or System appearance; choices update the spread immediately and persist in browser storage across reloads.

## Sub-features

- `look-open-dock` opens the `Look` dialog from the dock `Look` button (desktop or phone).
- `look-open-translation` opens the `Look` dialog from the translation footer button (`World English Bible, Look`).
- `look-text-size` switches `Text size` (`Small`, `Medium`, `Large`), updating `article[data-text-size]` and persisting across reload.
- `look-art-style` switches `Art style` radio options (`Classical`, `Watercolor`, `Fresco`, `Storybook`).
- `appearance-persist` switches `Appearance` (`Dark`, `Light`, `Follow the system`) in `Visibible menu` → `Advanced`, updating `html[data-reader-appearance]` and surviving a full page reload.

## How to get to it (user POV)

- Click `Look` in the bottom dock (desktop) or tap `Aa` (`Look`) in the phone reader pill.
- Click the translation name in the words-page footer (`World English Bible, Look`).
- Click `Visibible menu` in the top-left corner, expand `Advanced`, and choose `Dark`, `Light`, or `Follow the system` in the `Appearance` radio group.

## Driving it with verify-visibible

Preconditions:

- Visibible standalone server is healthy at `http://127.0.0.1:3229` and `doctor` returns `ok: true`.

- **Text size & art style via Look, verified across reload.** Open `/genesis/1/1`, open `Look` from the dock, select `Large` text size and `Watercolor` art style, verify `article[data-text-size="large"]`, close `Look`, reload the page, and confirm `data-text-size="large"` persists. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature look-and-appearance --entry look-text-size-and-style --viewport desktop --step "goto:/genesis/1/1" --step "click:role:button:Look" --step "waitfor:role:dialog:Look" --step "snapshot:look-open" --step "click:css:input[type=\"radio\"][aria-label=\"Large\"]" --step "assert:attr:article:data-text-size:large" --step "click:css:input[type=\"radio\"][aria-label=\"Watercolor\"]" --step "snapshot:look-large-watercolor" --step "press:Escape" --step "waitfor:hidden:role:dialog:Look" --step "reload" --step "waitfor:heading:Genesis 1:1" --step "assert:attr:article:data-text-size:large" --step "snapshot:after-reload-large"`
  `article[data-text-size]` changes to `large` immediately and remains `large` after a full reload.
- **Open Look from translation footer button.** Open `/genesis/1/1`, click `World English Bible, Look` in the footer, verify the `Look` dialog opens with the `Translation` combobox visible. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature look-and-appearance --entry translation-footer-button --viewport desktop --step "goto:/genesis/1/1" --step "click:role:button:World English Bible, Look" --step "waitfor:role:dialog:Look" --step "waitfor:role:combobox:Translation" --step "snapshot:look-via-translation-button"`
  The `Look` dialog opens and exposes the `Translation` selector.
- **Light appearance persistence via Visibible menu → Advanced.** Open `/genesis/1/3`, open `Visibible menu`, expand `Advanced`, choose `Light`, confirm `html[data-reader-appearance="light"]` and `localStorage["visibible-reader-settings"]`, reload, and confirm `light` persists. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature look-and-appearance --entry advanced-light-appearance --viewport phone --step "goto:/genesis/1/3" --step "click:role:button:Visibible menu" --step "waitfor:role:dialog:Visibible menu" --step "click:role:button:Advanced" --step "click:role:radio:Light" --step "assert:attr:html:data-reader-appearance:light" --step "assert:localstorage:visibible-reader-settings:\"light\"" --step "snapshot:light-before-reload" --step "reload" --step "waitfor:heading:Genesis 1:3" --step "assert:attr:html:data-reader-appearance:light" --step "assert:no-overflow" --step "snapshot:light-after-reload"`
  Light appearance activates immediately, writes `visibible-reader-settings` in `localStorage`, and renders in light mode after reload with zero overflow.

## Gotchas

- `Art style` and `Text size` radios in `Look` use `sr-only` native `<input type="radio">` inside `<label>` elements; clicking the `<input>` by CSS attribute (`input[type="radio"][aria-label="Large"]`) or clicking its parent label is more reliable than clicking an obscured role target if focus rings overlap.
- Switching `Translation` away from `World English Bible` (`web`) causes the server's `/api/reader` route to fetch from `https://bible-api.com`. In an offline environment with no internet access on the server host, non-WEB translations return `503` (WEB always works offline via `works/bible-web/work.json`).
- Whole-picture view intentionally forces dark chrome (`reader-dark`) even when `Light` appearance is active.
