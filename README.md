# Hand Studio

A local handwriting editor for [Tanuj Hand](https://github.com/Tanujp106/tanuj-hand). Download this repository and open **index.html**. No setup needed for editing. The bundled glyph data is licensed under OFL 1.1. Editor code is MIT.

Select a letter, change global or individual stroke settings, and preview a sentence. Save to folder (Cmd/Ctrl + S) uses the browser file picker where supported, with a JSON download fallback. Open reloads saved projects. Export SVG saves artwork.

## Optional GitHub publishing for the font owner

Run the commands below from a folder where you want both projects. Requires Python 3.10+, Git with GitHub write access and GEOS 3.10+ (on macOS run `brew install geos`).

```sh
git clone https://github.com/Tanujp106/tanuj-hand.git
git clone https://github.com/Tanujp106/hand-studio.git
python3 -m venv .venv
source .venv/bin/activate
pip install fonttools brotli
python hand-studio/studio.py tanuj-hand
```

The local app opens at http://127.0.0.1:8765 and loads the cloned project's letter settings. Start it with the last command on subsequent visits in the activated environment. Use **Push to GitHub** to rebuild the Round master and publish JSON (including sample text), TTF and WOFF2 to public main. The specimen image is a static reference. Keep the clone clean, save drafts elsewhere and use one editor tab. If a push fails, review git status and the terminal before retrying. Only use a trusted clone because its build.py runs locally.

The standalone editor stores settings in your browser when available. Download JSON for durable backups. Other pen styles are SVG-only. General scan and SVG import are future work.
