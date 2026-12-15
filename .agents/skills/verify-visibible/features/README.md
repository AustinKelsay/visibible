# Visibible verification map

This directory is the maintained source for verifying the user-facing behavior of Visibible. Read this index before driving the app, then follow the matching feature file as the recipe.

## Baseline preconditions

- Dependencies are installed (`npm ci --ignore-scripts`) and imported works exist (`works/bible-web/work.json`, bootstrapped automatically by `launch` via `npm run works:import`).
- Launch Visibible at `http://127.0.0.1:3229` in standalone mode with `./.agents/skills/verify-visibible/scripts/verify-visibible.mjs launch --port 3229`.
- Export `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation` on macOS so every browser launch uses Ardia with a disposable profile (never Google Chrome).
- Bundled standalone artwork covers Genesis 1:1–31, Genesis 2:1, Acts 13:1–28, and Acts 14:1–28 (`src/data/paintings.json`). All 66 Bible books and chapters are readable offline in World English Bible (`web`).
- Run `./.agents/skills/verify-visibible/scripts/verify-visibible.mjs doctor` and require `ok: true`, `portOwnedByRun: true`, `spendingDisabled: true`, and `genesisChapter1Verses: 31`.
- Never drive a server instance that was not started by the current verification run.

## Driving conventions

- Start every recipe from the baseline standalone state unless its preconditions explicitly call for `--connected` local Convex.
- Prefer ARIA roles and accessible names over CSS selectors or DOM position.
- Treat every command as literal. Keep quoted labels, paths, and step strings unchanged.
- Run every browser journey through `./.agents/skills/verify-visibible/scripts/verify-visibible.mjs drive` with `CHROME_BIN=/Users/plebdev/.local/bin/ardia-automation`.
- Run `./.agents/skills/verify-visibible/scripts/verify-visibible.mjs cleanup` after every run (including failed runs). Cleanup removes server processes and `$TMPDIR` scratch state but never removes `output/verify/<RUN_ID>/`.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot (`*.aria.txt`), a screenshot (`*.png`), and the structured step/network log (`*.proof.json`) with app identity (`Visibible`) and passage reference visible.
- Preference and persistence proofs include a `reload` followed by a read-back assertion on the rendered attribute/state and `localStorage`.
- Record the `--feature` ID and `--entry` name on every `drive` call.
- Report any unreachable or connected-only path with the attempted command and the unmet precondition.
- Never report a skipped entry point (such as phone dock vs desktop dock, or connected mode vs standalone) as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify-visibible` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Reader navigation & whole-picture spread](./reader-navigation.md) covers illustrated spreads, whole-picture toggle, keyboard/dock/history turns, offline chapter and book boundaries, and unpainted chapter-text context.
- [Contents drawer](./contents-drawer.md) covers opening Contents, jumping via illustrated chapter shortcuts, switching chapters and books with search filtering, and opening verse tiles.
- [Look & appearance preferences](./look-and-appearance.md) covers opening Look from the dock or translation label, changing art style, text size, translation, and persisting Dark/Light appearance through Advanced across reloads.
- [Bible places map](./bible-places-map.md) covers opening the inline geography map from verses with known or debated sites, switching Then/Today views, zooming, inspecting markers, and returning to the picture.
- [Ask & account surfaces](./ask-and-account.md) covers the Ask composer and question topics on desktop and phone, Visibible corner menu pages (`/about`, `/api-docs`, `/recover`), and the connected-stack preconditions for live Local Ask, credits, feedback, and admin sign-in.
