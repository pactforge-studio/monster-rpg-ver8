"""Exercise a fresh CI Android emulator only. No account or player data."""
import sys, http.server, functools, mimetypes, re, subprocess, threading, time
import xml.etree.ElementTree as ET
from pathlib import Path

mimetypes.add_type("text/javascript", ".mjs")
def adb(*args):
    return subprocess.check_output(["adb",*args],text=True,timeout=35).strip()
assert adb("shell","getprop","ro.kernel.qemu")=="1", "Only a disposable emulator is supported"
print("Android",adb("shell","getprop","ro.build.version.release"),"SDK",adb("shell","getprop","ro.build.version.sdk"),flush=True)
class Static(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
public=sys.argv[1:]==['--public-trial']
if public:
    start_url="https://phone-start-1220.fools-code.pages.dev/move/"
    assert adb("shell","getprop","ro.build.version.sdk")=="37"
    print("Disposable Android visiting dedicated HTTPS dummy-only trial",flush=True)
else:
    start_url="http://localhost:8132/move/"
    for port,role in [(8132,'start'),(8133,'finish')]:
        root=Path('phone-local',role).resolve(strict=True)
        server=http.server.ThreadingHTTPServer(('127.0.0.1',port),functools.partial(Static,directory=str(root)))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        adb("reverse",f"tcp:{port}",f"tcp:{port}")
app="com.android.chrome"
assert adb("shell","pm","path",app).startswith("package:"),"Chrome not installed in image"
app_info=adb("shell","dumpsys","package",app)
print('Chrome',re.search(r'versionName=(\S+)',app_info)[1],flush=True)
def launch():
    adb('shell','am','start','-W','-a','android.intent.action.VIEW','-d',start_url,'-p',app)
def snapshot():
    response=adb('shell','uiautomator','dump','/sdcard/fc.xml')
    if 'dumped' not in response: return []
    tree=ET.fromstring(adb('exec-out','cat','/sdcard/fc.xml'))
    return [(n.get('text') or n.get('content-desc') or '',n.get('bounds') or '') for n in tree.iter('node') if n.get('text') or n.get('content-desc')]
def tap(bounds):
    x,y,r,b=map(int,re.findall(r'\d+',bounds))
    adb('shell','input','tap',str((x+r)//2),str((y+b)//2))
launch()
clicked=False
relaunches=0
deadline=time.monotonic()+125
last=[]
while time.monotonic()<deadline:
    time.sleep(1)
    try: rows=snapshot()
    except (ET.ParseError,subprocess.SubprocessError):continue
    if not rows:continue
    labels=[text for text,_ in rows]
    if last!=labels:
        print('Emulator UI:',[t[:46] for t in labels[:14]],flush=True)
        last=labels
    if clicked and any('テスト成功' in t for t in labels):
        assert any('上書き防止' in t for t in labels)
        print('PASS: Android Chrome user tap, new tab, two profiles, reload, overwrite protection and recovery',flush=True)
        break
    if clicked and any('テスト未完了' in t for t in labels):raise RuntimeError("device reported failure")
    targets=['Stay signed out','Use without an account','Use without account','No thanks','Not now','Skip','Got it','Don’t allow',"Don't allow",'Continue without an account','Continue as guest','Not interested','Maybe later','Accept & continue','More','OK']
    if not clicked:targets.insert(0,'テストを開始')
    chosen=next(((t,b) for name in targets for t,b in rows if t.lower()==name.lower() and b),None)
    if chosen:
        label,bounds=chosen
        if label=='テストを開始':clicked=True
        tap(bounds)
    elif not clicked and relaunches<3 and (
        ('At a glance' in labels and 'Chrome' in labels) or
        ('New tab' in labels and not any('phone-start-' in t or 'localhost:' in t for t in labels)) or
        'Search or type URL' in labels
    ):
        relaunches+=1
        launch()
else:raise RuntimeError('Android Chrome did not complete the test')
