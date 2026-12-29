"""Prepare the canonical Pages release from the checked GitHub Pages artifact."""
import hashlib
import json
import runpy
import shutil
import subprocess
import sys
from pathlib import Path

base = Path(__file__).resolve().parents[1]
cf = runpy.run_path(str(base / 'scripts/stage-cloudflare.py'))
require = cf['require']
service = 'https://monster-battle-records.kanki-doi-2.chatgpt.site'
site, candidate, live = map(Path, ('site', 'candidate', 'live'))
entries = {'index.html', 'english/index.html', 'life-quest/index.html'}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def prepare(archive):
    site.mkdir()
    seen = cf['unpack'](archive, site, keep_sender=True)
    # Validate the source inventory fully BEFORE making any destination changes.
    check = Path('checked')
    shutil.copytree(site, check)
    cf['adapt_offline_routes'](check, seen)
    shutil.rmtree(check)
    require(all((site / name).is_file() for name in cf['SENDER']), 'No verified sender')
    (site/'move').rename('published-sender')
    subprocess.run(['node', str(base/'migration/assemble.mjs'), str(site), str(candidate)], check=True)
    subprocess.run(['node', str(base/'migration/test-core.mjs'), str(candidate)], check=True)
    for name in cf['SENDER']:
        require(sha(Path('published-sender') / Path(name).name) == sha(candidate/'from'/name),
                'Sender differs from published release')
    Path('published-sender').rename(site/'move')
    # Only the three startup pages gained the gate. Keep every other original
    # hash; adapt_offline_routes verifies every file and computes the new version.
    (candidate/'to').rename(live)
    path = live/'pwa-assets.js'
    spec = json.loads(path.read_text().strip()[16:-1])
    found = set()
    for row in spec['rows']:
        if row['p'] in entries:
            f = live / row['p']
            require(not row['lazy'] and sha(f) != row['h'], 'Missing onboarding gate')
            row.update(n=f.stat().st_size, h=sha(f))
            found.add(row['p'])
    require(found == entries, 'Incomplete offline startup inventory')
    spec['initial'] = sum(r['n'] for r in spec['rows'] if not r['lazy'])
    spec['total'] = sum(r['n'] for r in spec['rows'])
    path.write_text('self.PWA_ASSETS='+json.dumps(spec,ensure_ascii=False,separators=(',',':'))+';\n')
    cf['adapt_offline_routes'](live, seen)
    shutil.copytree(candidate/'receiver/move', live/'move')
    for file in ('analytics.js','feedback.js','personal-gifts.js'):
        require(service+'/api/' in (live/'js'/file).read_text(), 'Review service URL for '+file)
    (live/'_headers').write_text(
        "/*\n  Referrer-Policy: no-referrer\n"
        "  Content-Security-Policy: connect-src 'self' " + service + "; form-action 'self'; frame-ancestors 'none'\n"
        "/sw.js\n  Cache-Control: no-cache\n/pwa-assets.js\n  Cache-Control: no-cache\n"
        "/move/*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow\n")
    worker = base/'scripts/relay.mjs'
    subprocess.run(['node', '--check', str(worker)], check=True)
    shutil.copyfile(worker, live/'_worker.js')
    (live/'_routes.json').write_text(json.dumps({
        'version': 1, 'include': ['/api/events','/api/feedback','/api/gifts/pending','/api/gifts/claimed'],
        'exclude': []})+'\n')
    files = [p for p in live.rglob('*') if p.is_file()]
    require(len(files) <= cf['MAX_FILES'] and max(f.stat().st_size for f in files) <= cf['MAX_BYTES'],
            'Pages Free limits exceeded')
    print('Cloudflare production ready:', len(files), 'files,', len(spec['rows']), 'verified offline assets')


if __name__ == '__main__':
    prepare(Path(sys.argv[1]))
