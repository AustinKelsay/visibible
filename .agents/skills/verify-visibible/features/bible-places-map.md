# Bible places map

For verses with a geographical setting, Visibible offers an interactive inline map in place of the picture, letting users toggle between ancient (`Then`) and modern (`Today`) overlays, zoom across `Here` / `The land` / `The Bible world`, inspect debated or pinned site markers, and return to the picture.

## Sub-features

- `map-open-close` opens the map from `See where this happened` and closes via `Back to the picture`, `Close the map`, or `Escape`.
- `map-views` toggles between `Then` (ancient land) and `Today` (modern borders and cities).
- `map-zoom` switches zoom frames (`Here`, `The land`, `The Bible world`, plus `Zoom in` / `Zoom out`).
- `map-debated-markers` displays debated-site rings and opens a place card when a marker button is clicked (e.g., `/exodus/14/2`).

## How to get to it (user POV)

- Navigate to a verse with a geographical setting (such as `/john/1/28` for Bethany and the Jordan, or `/exodus/14/2` for debated Exodus encampment sites).
- Click `See where this happened` below the verse text on the words page.
- Inside the map, click `Then` / `Today`, click zoom buttons (`Here`, `The land`, `The Bible world`, `Zoom in`, `Zoom out`), or click a map pin/ring marker to open its card.
- Click `Back to the picture`, `Close the map`, or press `Escape` to leave the map.

## Driving it with verify-visibible

Preconditions:

- Visibible standalone server is healthy at `http://127.0.0.1:3229` and `doctor` returns `ok: true`.

- **Open map, switch Then/Today, zoom, and close on `/john/1/28`.** Open `/john/1/28`, click `See where this happened`, wait for `Map of ...`, switch to `Today`, switch zoom to `The Bible world`, capture snapshots, and close via `Back to the picture`. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature bible-places-map --entry john-1-28-map --viewport desktop --step "goto:/john/1/28" --step "waitfor:heading:John 1:28" --step "click:role:button:See where this happened" --step "waitfor:role:group:/Map of/" --step "assert:no-overflow" --step "snapshot:map-then" --step "click:role:button:Today" --step "assert:attr:[aria-label=\"Map\"] button[aria-pressed=\"true\"]:aria-pressed:true" --step "click:role:button:The Bible world" --step "snapshot:map-today-world" --step "click:role:button:Back to the picture" --step "waitfor:role:button:See where this happened" --step "snapshot:map-closed"`
  The map opens with Bethany and the Jordan, toggles cleanly to `Today` and `The Bible world`, and restores `See where this happened` on close.
- **Debated sites and Escape close on `/exodus/14/2`.** Open `/exodus/14/2`, open the map, verify debated-site rings render (`[data-rings]`), click the first marker, verify the site note mentions `debated`, and press `Escape` to close. Run:
  `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation ./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive --feature bible-places-map --entry exodus-14-2-debated --viewport desktop --step "goto:/exodus/14/2" --step "click:role:button:See where this happened" --step "waitfor:role:group:/Map of/" --step "waitfor:css:[data-rings]" --step "waitfor:text:/debated/i" --step "click:css:[data-marker]" --step "snapshot:map-debated-card" --step "press:Escape" --step "waitfor:role:button:See where this happened"`
  Debated rings appear, clicking a marker opens its card, and `Escape` closes the map cleanly.

## Gotchas

- `See where this happened` only appears on verses with geographical data (for example `/john/1/28` and `/exodus/14/2`); verses without a setting (like `/genesis/1/1`) do not render the button.
- Map mode persists across page turns within the same tab so readers can follow a journey verse by verse, and resets on full page reload.
- In compact viewports (narrow windows / phones), the zoom buttons shorten to `Here`, `Land`, and `World`, and the `Zoom in` / `Zoom out` buttons hide.
- The map thumbnail shortcut (`Back to the picture of <Reference>`) only renders when connected to Convex with a saved painting; in standalone mode, close via `Back to the picture` on the words page, `Close the map`, or `Escape`.
