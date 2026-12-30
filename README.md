# Hand Studio

A local editor for Tanuj Hand. [Tanmark](https://github.com/Tanujp106/tanmark) owns the glyph sources, approved settings, build script and font releases. This repository contains the MIT editor and a snapshot of the public glyphs in `glyphs.js` under [SIL OFL 1.1](OFL.txt).

## Start with the current font

Use Python 3.10+ and a trusted Tanmark checkout. Linux needs GEOS C 3.10+ (`libgeos-dev` on Debian). On macOS the requirements include a Shapely wheel for GEOS when a system copy is unavailable.

```sh
git clone https://github.com/Tanujp106/tanmark.git
git clone https://github.com/Tanujp106/hand-studio.git
cd hand-studio
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python studio.py ../tanmark
```

Open [Hand Studio on this computer](http://127.0.0.1:8765). This reads both `glyphs.json` and `Tanuj-Hand.json`. Font downloads run the checkout’s `build.py` in a temporary folder. The default server never writes to the checkout.

For offline editing, open **index.html** in a current browser with the other files alongside it. **Open** the release’s `Tanuj-Hand.json` to apply its approved samples and overrides to the bundled glyphs. Standalone mode supports JSON, SVG and image references. PDF needs the local server and font downloads need the Tanmark checkout.

## Edit and save

- Select a glyph and sample. **Only** changes that glyph. **All glyphs** changes defaults. Individual overrides win until you choose **Use global**. **Reset scope** restores the starting global settings or the selected character’s original samples and settings.
- **Edit points** exposes handles. Drag a point or Shift-drag a handle to translate its stroke. Focus the canvas and press `[` or `]` to select any point. Arrow keys move it and Shift + arrows move its stroke. **Draw** adds a stroke.
- Type in the proof. Capitals share lowercase shapes. The editor lists unsupported characters and skips them in proof SVG. **Original scan** compares the selected sample’s unedited outline. The Scan brush renders the underlying outline and ignores point edits.
- **Save JSON** downloads a reusable project. Cmd/Ctrl + S uses a file picker where available. The draft, including preview text, ink and original SVGs, autosaves in this browser when storage permits. Use one tab per draft. **Reset project** returns to the starting font. Undo and redo stay in the current tab.

## Import and export

Drop one file onto the editor or choose **Import**.

| Input | Result |
| --- | --- |
| Studio JSON | Reopen settings, alternate choices, strokes, text and colour. Keep the matching font source alongside the project. |
| SVG | Fits paths and basic shapes into the current sample. Curves are sampled as editable strokes. Filled shapes become contour strokes. Expand text and instances, flatten masks and use geometry transforms first. CSS styling is ignored. **Source SVG** downloads the retained input. |
| PNG, JPEG, WebP, PDF | Temporary tracing reference. PDFs render page one locally. Choose **Trace over** and draw the first mark to replace the sample. Only drawn strokes are saved. |

**Export** downloads a proof or one glyph as vector artwork without handles, references or guides. Keep JSON for exact editing round trips. Imported SVG geometry is fitted again on reimport. TTF and WOFF2 require Round on every glyph. Square, Chisel and Scan are SVG-only. The font builder keeps the existing character set and uses the same stroke edits and settings as the proof.

## Optional publishing for the font owner

Only `python studio.py ../tanmark --publish` enables the public push control. It requires Git write access, a clean main matching origin, and the canonical Tanujp106/tanmark remote over HTTPS or SSH. The legacy tanuj-hand URL is accepted. Confirming publishes edited strokes, settings, **preview text**, TTF and WOFF2 to public main. Original upload attachments are excluded. Check git status before retrying any failed publish.

## Tests

```sh
node --test tests/model.test.js
TANMARK=../tanmark python -m unittest discover -s tests -v
```

The release check compares rebuilt glyph coordinates, metrics and character mappings with the checkout’s TTF. It skips when TANMARK is unset.
