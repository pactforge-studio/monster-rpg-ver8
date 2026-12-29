"""Only use public static GETs and empty CORS preflight requests."""
from pathlib import Path
import subprocess
import sys
import time

old = 'https://pactforge-studio.github.io/monster-rpg-ver8/'
new = 'https://fools-code.pages.dev/'
service = 'https://monster-battle-records.kanki-doi-2.chatgpt.site'
sender = ['move/index.html','move/screen.mjs','move/transfer.mjs','move/guards.mjs']


def check(url, name, data):
    path = name.removesuffix('index.html')
    for loop in range(18):
        result = subprocess.run(['curl','-fsS','--max-time','20',url+path],capture_output=True)
        if result.returncode == 0 and result.stdout == data:
            return
        time.sleep(5)
    raise ValueError('Published file mismatch: '+name)


def check_service(service):
    for suffix in ('events','feedback','gifts/pending','gifts/claimed'):
        for origin in (old.split('/monster')[0],new.rstrip('/')):
            headers = subprocess.check_output(['curl','-sS','--retry','2','--max-time','30','-X','OPTIONS',
                '-H','Origin: '+origin,'-H','Access-Control-Request-Method: POST',
                '-H','Access-Control-Request-Headers: content-type,authorization',
                '-D','-','-o','/dev/null',service+'/api/'+suffix]).decode().lower()
            if ' 204' not in headers or 'access-control-allow-origin: '+origin not in headers:
                raise ValueError('CORS check failed '+suffix+' '+origin+' '+headers.splitlines()[0])
    print('PASS: both public origins accepted by all four endpoints, no record sent')


if sys.argv[1] == 'service':
    check_service(service)
elif sys.argv[1] == 'old':
    for name in ['index.html','pwa-assets.js','sw.js']+sender:
        check(old,name,(Path('site')/name).read_bytes())
    print('PASS: original release and sender online')
elif sys.argv[1] == 'new':
    for name in ['index.html','pwa-assets.js','sw.js','manifest.webmanifest','english/index.html','life-quest/index.html']+sender:
        check(new,name,(Path('live')/name).read_bytes())
    check_service(new.rstrip('/'))
    print('PASS: canonical game, install files and receiver online')
else:
    raise ValueError('Unknown check')
