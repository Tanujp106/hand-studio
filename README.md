# Hand Studio

A local handwriting editor for [Tanmark](https://github.com/Tanujp106/tanmark). Download this repository and open **index.html** in a browser. No setup needed for editing. The bundled glyph data is licensed under OFL 1.1. Editor code is MIT.

## Write

The editor opens on a page. Click it and type. The text is set in the handwriting as you go, and the Style panel beside it changes every letter at once: drag a slider or type a number. Text size, ink colour, paper and the scan switch are for the page and do not change the font.

Capitals use the lowercase shapes. A character with no shape yet shows as a red box.

## Letters

Letters shows one character large, with the page text under it so a change shows in context. Choose a character from the grid, type it, or Option-click it on the page (Alt-click on Windows and Linux).

- **Reshape**: drag a stroke to bend it. Hold Shift to move the whole stroke.
- **Draw**: add a stroke. Click for a dot.
- **Erase**: click a stroke to remove it.

The panel then holds that letter's own settings: which handwriting sample it uses and anything that should differ from the shared style. A dot marks what a letter has changed, and each change has its own reset.

## Saving

- **Save** (Cmd/Ctrl + S) writes the project as a JSON file. Chrome, Edge and other Chromium browsers ask once where to keep it and then write to that same file each time. Safari and Firefox download a copy instead.
- Work is also kept in the browser as you go, so closing the tab does not lose it. The file is the durable copy.
- **New** starts a blank page with the starting style. **Open** (Cmd/Ctrl + O) loads a project file, and so does dropping one on the window. Both can be undone.
- **Export** saves the page as a PNG or SVG, or the current letter as an SVG. Where the browser can choose a file, Save as (Shift + Cmd/Ctrl + S) is in the same menu.
- Undo and redo (Cmd/Ctrl + Z, Shift + Cmd/Ctrl + Z) cover typing, settings, strokes, New and Open.

Font files are not built in the browser. To change Tanmark by hand, open `Tanuj-Hand.json` from a clone of the font repository, edit, Save, then run `python build.py` there. Only the Round brush can become a font. Square, Chisel and Scan show on the page and in exported pictures.

## Optional GitHub publishing for the font owner

Run the commands below from a folder where you want both projects. Requires Python 3.10+, Git with GitHub write access and GEOS 3.10+ (on macOS run `brew install geos`).

```sh
git clone https://github.com/Tanujp106/tanmark.git
git clone https://github.com/Tanujp106/hand-studio.git
python3 -m venv .venv
source .venv/bin/activate
pip install fonttools brotli
python hand-studio/studio.py tanmark
```

The local app opens at http://127.0.0.1:8765 with the published project loaded. Start it with the last command on subsequent visits in the activated environment.

**Publish** asks first, then rebuilds the Round master and pushes the JSON, TTF and WOFF2 to public main. What is written on the page stays private unless you tick the box to publish it as the sample text. Until you publish, changes are kept in the browser, and the Export menu can revert to the published font.

The specimen image is a static reference. Keep the clone clean and on main, save copies of the project somewhere else, and use one editor tab. If publishing fails, review git status and the terminal before retrying. Only use a trusted clone because its build.py runs locally.

General scan and SVG import are future work.

## Development

`index.html` is generated. Edit `src/`, then rebuild with Node 20+:

```sh
npm install
npm run build
npm run check
npm test
```

See [docs/phase-0.md](docs/phase-0.md) for the structure, recorded baseline and open issues.
