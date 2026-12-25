# Phase 0: audit and baseline

Recorded 25 December 2026 against the December 23 prototype and tanmark `5f15930`.

## Baseline

- `glyphs.json` is identical to the data embedded in the prototype: 70 characters, three samples for each lowercase letter.
- Rebuilding with GEOS 3.14.1 reproduces the published TTF and WOFF2: 72 glyphs, same outlines, metrics and character map.
- Preview geometry agrees with the TTF. The worst shape differs by 1.96% of its area (the colon), and advances differ by at most 0.5 units because the font rounds them.
- `tests/fixtures/baseline.json` holds the prototype's output for every glyph and sample under seven settings, plus local edits.

## Structure

- `src/engine.ts`: geometry, metrics and layout. No DOM.
- `src/project.ts`: file format, validation, undo history and drafts. No DOM.
- `src/page.ts`: the writing page. Ink is painted on a canvas that covers the visible part of the page, so long texts stay quick. The caret, selection and keyboard are handled here.
- `src/canvas.ts`: one letter drawn large, with the Reshape, Draw and Erase tools.
- `src/panel.ts`: the settings panel, for the shared style or one letter.
- `src/files.ts`: saving to a chosen file, opening, downloads and pictures.
- `src/ui.ts`: small helpers for elements, the menu and messages.
- `src/app.ts`: state, and the wiring between the parts.
- `src/index.html`: markup and styles.
- `build.mjs` bundles these into the standalone `index.html`. There is no UI framework.

The version 1 project format is unchanged. A self-contained version 2 belongs to phase 3.

## Fixed

- Reloading the local server's page discarded unpublished edits.
- The server did not load saved preview text or ink, so publishing could overwrite them with defaults.
- Preview text and ink were lost on reload.
- Undo recorded steps where nothing changed. There was no redo.
- Projects with invalid samples or empty strokes were accepted and then broke rendering.
- `studio.py` refused clones of the renamed `tanmark` repository.
- Dragging a point moved one source point, which smoothing mostly cancelled: a 30 px drag moved the ink 7 px. Dragging now bends the stroke under the pointer by the distance dragged, and Shift moves the whole stroke.
- Uppercase previewed as lowercase without saying so. The page now says so under the text.
- Publishing always sent the page text to the public repository. It is now left out unless chosen.

## Open issues

- Phase 2: `build.py` repeats the engine's math in Python. Change both together until export has a single source.
- Phase 3: the font builder supports only Round. The editor says so wherever another brush is chosen, and will not publish until every letter uses Round.
- Phase 5: font family, filenames and interface text still say Tanuj Hand.
- `npm test` covers the engine and the project format. The interface was checked in Chromium and WebKit with scripts kept outside the repository, so those checks do not run with `npm test`.
- Not yet tried by hand: the file dialogs of a desktop browser, Firefox, and a real phone.
