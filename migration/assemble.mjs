// Generate only a local candidate. No deployment, service credentials or changes
// to the two input trees. Run build-pwa on the destination AFTER inserting the gate.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {firstVisit} from './first-visit.mjs';
import {MARK,TO,LOCK} from './transfer.mjs';

const [runtime,output]=process.argv.slice(2).map(p=>path.resolve(p));
assert(runtime && output && !fs.existsSync(output));
assert(!output.startsWith(runtime+path.sep));
const guardsSource=fs.readFileSync(path.join(runtime,'js/save.js'),'utf8');
assert.match(guardsSource,/^const SAVE_SCHEMA_VERSION = 4;$/m);
// Extract only the published pure validation helpers, never execute game init
// or start a new profile on either side during a transfer.
const helpers=['isSaveObject','saveHash','classifySaveSchemaVersion','saveIntegrityProblems'];
// Current saveIntegrityProblems also checks the roster. Older release pins
// predate that helper and must still assemble if a rollback is needed.
if(guardsSource.includes('function hasSaveRoster('))helpers.push('hasSaveRoster');
const pure=helpers.map(name=>{
  const start=guardsSource.indexOf('function '+name+'(');
  assert(start>=0,name);
  const end=guardsSource.indexOf('\nfunction ',start);
  assert(end>start,name);
  const chunk=guardsSource.slice(start,end);
  assert(!/localStorage|sessionStorage|document|window|fetch\(/.test(chunk),name);
  return chunk;
});
const guardModule=['const SAVE_SCHEMA_VERSION = 4;',...pure,
  `export function validSave(data) {
    const info=classifySaveSchemaVersion(data);
    return info.kind==='known' && info.version===SAVE_SCHEMA_VERSION &&
      typeof data.saveMeta?.integrityHash==='string' && !saveIntegrityProblems(data,info).length;
  }`].join('\n');
const from=path.join(output,'from'),to=path.join(output,'to');
fs.mkdirSync(output);
fs.cpSync(runtime,to,{recursive:true});
for (const dir of [from,path.join(output,'receiver')]) {
  const move=path.join(dir,'move');
  fs.mkdirSync(move,{recursive:true});
  for (const name of ['index.html','screen.mjs','transfer.mjs']) {
    fs.copyFileSync(new URL(name,import.meta.url),path.join(move,name));
  }
  fs.writeFileSync(path.join(move,'guards.mjs'),guardModule);
}
// Keep normal startup untouched for new/imported saves. Inert template
// contents cannot run even the earliest profile and title-art writes.
for(const name of ['index.html','life-quest/index.html','english/index.html']){
  const file=path.join(to,name);
  let html=fs.readFileSync(file,'utf8');
  const root=name==='index.html';
  const gate=`<script>
{
  let destination='';
  if(location.origin!==${JSON.stringify(TO)})destination=${JSON.stringify(TO)}+'/';
  else try{
    const started=['imported','new'].includes(localStorage.getItem(${JSON.stringify(MARK)}));
    if(!started){
      if(localStorage.length!==0)destination='/move/';
      else if(!${root})destination='/';
      else window.fcFirstVisit=true;
    }
  }catch{destination='/move/';}
  if(destination){window.stop();location.replace(destination);}
}
</script>`;
  assert.equal(html.split('<head>').length,2);
  html=html.replace('<head>','<head>'+gate);
  if(root){
    const start=html.indexOf('<script src="js/diagnostics.js?');
    assert(start>html.indexOf('id="titleScreen"')&&start>0);
    const tail=html.slice(start);
    const audio=tail.match(/<script src="js\/game-audio\.js\?[^"]+"><\/script>/)?.[0];
    assert(audio&&tail.includes('src="js/init.js?'));
    assert.deepEqual(tail.match(/<script>[^<]*<\/script>/g),['<script>initGachaUI();</script>']);
    // Only a first visit opens the template, synchronously during parsing.
    // Its unmatched end tag is ignored during an ordinary game startup.
    const before=`<a id="fcTransfer" hidden href="/move/" style="position:fixed;z-index:10001;bottom:env(safe-area-inset-bottom,0px);left:50%;transform:translateX(-50%);color:#ffe7a3;background:#0c172be6;border-radius:12px;padding:0 14px;line-height:44px;white-space:nowrap;font-size:14px">旧URLからのデータ移行</a>
<script>if(window.fcFirstVisit)document.write('<template id="fcDeferred">');</script>`;
    const after=`</template>
<script>if(window.fcFirstVisit)document.write(${JSON.stringify(audio).replace('</script>', '<\\/script>')});</script>
<script>(${firstVisit.toString()})(${JSON.stringify(LOCK)},${JSON.stringify(MARK)});</script>`;
    html=html.slice(0,start)+before+tail.replace('</body>',()=>after+'</body>');
  }
  fs.writeFileSync(file,html);
}
