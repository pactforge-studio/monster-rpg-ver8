"""Compare each live Pages file to the pinned distribution. Replay only those bytes locally."""
import argparse
import concurrent.futures
import hashlib
import http.server
import os
from pathlib import Path
import time
import urllib.parse
import urllib.request


def fetch_all(expected, target, base):
    parsed = urllib.parse.urlsplit(base)
    if parsed.scheme != 'https' or parsed.query or parsed.fragment or not parsed.path.endswith('/'):
        raise ValueError('Expected an HTTPS Pages directory')
    paths = sorted(p.relative_to(expected) for p in expected.rglob('*') if p.is_file() and p.name != '.nojekyll')
    if not paths or Path('index.html') not in paths:
        raise ValueError('Missing assembled game')
    def fetch(rel):
        dest = target / parsed.path.strip('/') / rel
        ref = hashlib.sha256((expected / rel).read_bytes()).digest()
        url = base + urllib.parse.quote(rel.as_posix())
        for attempt in range(5):
            try:
                with urllib.request.urlopen(url, timeout=60) as r:
                    if r.status != 200 or r.geturl() != url:
                        raise ValueError('Unexpected status or redirect: ' + url)
                    data = r.read()
                if hashlib.sha256(data).digest() != ref:
                    raise ValueError('Published bytes differ: ' + url)
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(data)
                return len(data)
            except (OSError, ValueError) as error:
                if attempt == 4:
                    raise
                retry = getattr(error, 'headers', None)
                delay = (retry.get('Retry-After', '') if retry else '')
                time.sleep(min(120, int(delay)) if delay.isdigit() else 5 * (2 ** attempt))
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        sizes = list(pool.map(fetch, paths))
    print(f'Verified {len(sizes)} published files, {sum(sizes)} bytes, all SHA-256 match', flush=True)


class Replay(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Gameplay regression cases need independent saves and injected media failures.
        # The separate offline suite exercises the service worker and Range handling.
        self.send_header('Content-Security-Policy', "worker-src 'none'; connect-src 'self'")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['fetch', 'serve'])
    parser.add_argument('directory', type=Path)
    parser.add_argument('--expected', type=Path)
    args = parser.parse_args()
    if args.mode == 'fetch':
        fetch_all(args.expected, args.directory, os.environ['GAME_TEST_URL'].rstrip('/') + '/')
    else:
        os.chdir(args.directory)
        http.server.ThreadingHTTPServer(('127.0.0.1', 4173), Replay).serve_forever()
