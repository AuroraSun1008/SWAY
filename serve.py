"""Loopback-only SWAY preview. Run python3 serve.py or use the macOS launcher."""
import argparse
import os
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
os.chdir(ROOT)

class Assets(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map,
                          **{'.wasm': 'application/wasm', '.mjs':'text/javascript',
                             '.m4a':'audio/mp4', '.js':'text/javascript'})
    def list_directory(self, path):
        self.send_error(404)
    def send_head(self):
        loc = Path(self.translate_path(self.path)).resolve()
        if ROOT not in loc.parents and ROOT != loc:
            self.send_error(404)
            return
        if any(p.startswith('.') for p in loc.relative_to(ROOT).parts):
            self.send_error(404)
            return
        return super().send_head()
    def end_headers(self):
        self.send_header('Cache-Control','no-cache')
        self.send_header('Permissions-Policy','microphone=(), camera=(self)')
        super().end_headers()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--no-open',action='store_true')
    args=parser.parse_args()
    try:
        server=ThreadingHTTPServer(('127.0.0.1',8174),Assets)
    except OSError:
        server=ThreadingHTTPServer(('127.0.0.1',0),Assets)
    url=f'http://127.0.0.1:{server.server_port}/'
    print(f'SWAY  {url}\nKeep this window open while performing. Press Control-C to stop.',flush=True)
    with server:
        if not args.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
