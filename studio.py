"""Loopback Hand Studio. A trusted Tanmark checkout supplies the Round builder."""
import argparse
import ctypes.util
import io
import json
import os
import secrets
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
ORIGIN = 'http://127.0.0.1:8765'
PROJECT = 'Tanuj-Hand.json'
FONTS = {'/ttf': 'Tanuj-Hand.ttf', '/woff2': 'Tanuj-Hand.woff2'}
ASSETS = {'/': 'index.html', '/glyphs.js': 'glyphs.js', '/studio.css': 'studio.css',
          '/editor.js': 'editor.js', '/imports.js': 'imports.js', '/model.js': 'model.js'}
TOKEN = secrets.token_urlsafe()


def allowed_remote(url):
    return url in {base + name + suffix
                   for base in ('https://github.com/Tanujp106/', 'git@github.com:Tanujp106/')
                   for name in ('tanmark', 'tanuj-hand') for suffix in ('', '.git')}


def git(repo, *args):
    return subprocess.check_output(['git', *args], cwd=repo, text=True).strip()


def check_remote(repo):
    for flag in ([], ['--push']):
        urls = git(repo, 'remote', 'get-url', *flag, '--all', 'origin').splitlines()
        if len(urls) != 1 or not allowed_remote(urls[0]):
            raise ValueError('Expected a single Tanujp106/tanmark origin.')


def build(repo, body):
    project = json.loads(body)
    if project.get('studio') != 1 or not isinstance(project.get('S'), dict):
        raise ValueError('Invalid project.')
    state = project['S']
    data = (repo / 'glyphs.json').read_bytes()
    for char in json.loads(data):
        if state['letters'].get(char, {}).get('pen', state['global']['pen']) != 'Round':
            raise ValueError('Choose Round for every character before building.')
    with TemporaryDirectory() as folder:
        tmp = Path(folder)
        (tmp / 'build.py').write_bytes((repo / 'build.py').read_bytes())
        (tmp / 'glyphs.json').write_bytes(data)
        (tmp / PROJECT).write_bytes(body)
        env = os.environ.copy()
        if sys.platform == 'darwin' and not ctypes.util.find_library('geos_c'):
            # Make the wheel's versioned GEOS discoverable by the unchanged builder.
            import shapely
            libs = Path(shapely.__file__).parent / '.dylibs'
            (tmp / 'libgeos_c.dylib').symlink_to(next(libs.glob('libgeos_c.*.dylib')))
            env['DYLD_FALLBACK_LIBRARY_PATH'] = folder
        subprocess.run([sys.executable, 'build.py'], cwd=tmp, env=env, check=True, timeout=60)
        return {name: (tmp / name).read_bytes() for name in FONTS.values()}


def publish(repo, body):
    check_remote(repo)
    if git(repo, 'branch', '--show-current') != 'main' or git(repo, 'status', '--porcelain'):
        raise ValueError('Start with a clean main branch.')
    git(repo, 'fetch', 'origin', 'main')
    if git(repo, 'rev-parse', 'HEAD') != git(repo, 'rev-parse', 'FETCH_HEAD'):
        raise ValueError('Local and remote main differ. Sync in Git first.')
    files = {PROJECT: body, **build(repo, body)}
    for name, content in files.items():
        (repo / name).write_bytes(content)
    git(repo, 'add', '--', *files)
    git(repo, 'commit', '-m', 'Update handwriting from Hand Studio', '--', *files)
    git(repo, 'push', 'origin', 'HEAD:main')
    return 'Published ' + git(repo, 'rev-parse', '--short', 'HEAD')


def pdf_reference(body):
    import pypdfium2 as pdf
    try:
        with pdf.PdfDocument(body) as doc:
            page = doc[0]
            scale = 1600 / max(page.get_size())
            bitmap = page.render(scale=scale)
            out = io.BytesIO()
            bitmap.to_pil().save(out, format='PNG')
            return out.getvalue()
    except Exception as exc:
        raise ValueError('Cannot render page one. Try an unlocked PDF or a PNG.') from exc


class Studio(BaseHTTPRequestHandler):
    def reply(self, status, data, mime='text/plain'):
        if isinstance(data, str):
            data = data.encode()
            mime += '; charset=utf-8'
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Frame-Options', 'DENY')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get('Host') != ORIGIN[7:] or self.path not in ASSETS:
            return self.reply(404, 'Missing')
        file = ROOT / ASSETS[self.path]
        text = file.read_text()
        if self.path == '/':
            config = dict(token=TOKEN, publish=self.server.publish)
            if self.server.repo:
                config['initial'] = json.loads((self.server.repo / PROJECT).read_bytes())
            text = text.replace('/*CONFIG*/', 'window.studio=' + json.dumps(config).replace('<', r'\u003c'))
        elif self.path == '/glyphs.js' and self.server.repo:
            data = json.loads((self.server.repo / 'glyphs.json').read_bytes())
            text = 'const D=' + json.dumps(data, separators=(',', ':'))
        mime = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript'}
        self.reply(200, text, mime[file.suffix])

    def do_POST(self):
        if (self.headers.get('Host') != ORIGIN[7:] or self.headers.get('Origin') != ORIGIN
                or self.headers.get('X-Studio') != TOKEN):
            return self.reply(403, 'Denied')
        try:
            size = int(self.headers.get('Content-Length', 0))
            if not 0 < size <= (10_000_000 if self.path == '/pdf' else 2_000_000):
                raise ValueError('File too large or empty.')
            body = self.rfile.read(size)
            if self.path == '/pdf':
                return self.reply(200, pdf_reference(body), 'image/png')
            if self.server.repo and self.path in FONTS:
                files = build(self.server.repo, body)
                return self.reply(200, files[FONTS[self.path]], 'font' + self.path)
            if self.server.publish and self.path == '/publish':
                return self.reply(200, publish(self.server.repo, body))
            self.reply(403, 'Unavailable in this session.')
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            self.reply(400, str(exc) if isinstance(exc, ValueError) else 'Invalid input.')
        except Exception as exc:
            print(exc)
            self.reply(500, 'Check the terminal and installed dependencies. For publishing, check git status.')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, nargs='?', help='Trusted local Tanmark checkout')
    parser.add_argument('--publish', action='store_true', help='Enable public Git publishing')
    args = parser.parse_args()
    if args.publish:
        if not args.source:
            parser.error('--publish requires a Tanmark checkout')
        check_remote(args.source)
    server = HTTPServer(('127.0.0.1', 8765), Studio)
    server.repo = args.source.resolve() if args.source else None
    server.publish = args.publish
    print(ORIGIN, flush=True)
    server.serve_forever()
