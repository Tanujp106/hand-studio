"""Optional loopback editor with explicit Git push."""
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from tempfile import TemporaryDirectory
import json, subprocess, sys, secrets, webbrowser

page = Path(__file__).with_name('index.html').read_text()
token = secrets.token_urlsafe()
origin = 'http://127.0.0.1:8765'
repo = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else None
files = ['Tanuj-Hand.json','Tanuj-Hand.ttf','Tanuj-Hand.woff2']

def git(*args):
    return subprocess.check_output(['git',*args],cwd=repo,text=True).strip()

def publish(body):
    obj=json.loads(body)
    if obj['studio']!=1 or not isinstance(obj['S'],dict): raise ValueError('Invalid project')
    if git('branch','--show-current')!='main' or git('status','--porcelain','--untracked-files=no'):
        raise ValueError('Start with a clean main branch. Commit or stash local edits first.')
    git('fetch','origin','main')
    if git('rev-parse','HEAD')!=git('rev-parse','FETCH_HEAD'):
        raise ValueError('Local and remote main differ. Sync in Git first.')
    with TemporaryDirectory() as folder:
        tmp=Path(folder)
        for name in ['build.py','glyphs.json']:
            (tmp/name).write_bytes((repo/name).read_bytes())
        (tmp/files[0]).write_bytes(body)
        subprocess.run([sys.executable,str(tmp/'build.py')],check=True,timeout=60)
        for name in files:
            (repo/name).write_bytes((tmp/name).read_bytes())
    git('add','--',*files)
    git('commit','-m','Update handwriting from Hand Studio','--',*files)
    git('push','origin','HEAD:main')
    return 'Published '+git('rev-parse','--short','HEAD')

class Studio(BaseHTTPRequestHandler):
    def reply(self,status,msg,mime='text/plain'):
        self.send_response(status)
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Frame-Options','DENY')
        self.end_headers()
        self.wfile.write(msg.encode())
    def do_GET(self):
        if self.headers.get('Host')!=origin[7:] or self.path!='/':return self.reply(404,'Missing')
        html=page
        if repo:
            html=html.replace('id=publish hidden','id=publish').replace('PUSH_TOKEN',token)
            html=html.replace('/*INITIAL_PROJECT*/','S='+json.dumps(json.loads((repo/files[0]).read_text())['S']).replace('<',r'\u003c')+';')
        self.reply(200,html,'text/html')
    def do_POST(self):
        if not repo or self.path!='/publish' or self.headers.get('Origin')!=origin or self.headers.get('X-Studio')!=token:
            return self.reply(403,'Denied')
        try:
            size=int(self.headers['Content-Length'])
            if not 0<size<2000000:raise ValueError('Invalid project size')
            self.reply(200,publish(self.rfile.read(size)))
        except ValueError as e:self.reply(400,str(e))
        except Exception as e:
            print(e)
            self.reply(500,'Publish failed. Check terminal and git status before retrying. Use Round for all letters.')
if __name__=='__main__':
    if repo:
        assert git('remote','get-url','origin') in [base+suffix for base in ('https://github.com/Tanujp106/tanuj-hand','git@github.com:Tanujp106/tanuj-hand') for suffix in ('','.git')]
    server=HTTPServer(('127.0.0.1',8765),Studio)
    print(origin)
    webbrowser.open(origin)
    server.serve_forever()
