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
    relay = 'https://fools-code.pages.dev'
    files = [live/'js'/name for name in ('analytics.js','feedback.js','personal-gifts.js')]
    extra = ''
    # Allow the previous exact client build during the staged rollout or rollback.
    if [sha(f) for f in files] == [
        '69b8b8517d2f96451123f79f1bb153b913014c6942adcdc8baec9168f243e9eb',
        '399e18f2dca15f214dd19c78fc9873143c322fc09efd452122c3d214c4073ea4',
        'a72ba9068ccca4bbb7efe3e162e6a9d8038f0b5b25184d915365c41f09485481']:
        extra = ' ' + files[0].read_text().split("const ENDPOINT='",1)[1].split('/api/events',1)[0]
    else:
        for f in files:
            require(relay+'/api/' in f.read_text() and '.chatgpt.site' not in f.read_text(), 'Review service URL for '+f.name)
    (live/'_headers').write_text(
        "/*\n  Referrer-Policy: no-referrer\n"
        "  Content-Security-Policy: connect-src 'self'" + extra + "; form-action 'self'; frame-ancestors 'none'\n"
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
