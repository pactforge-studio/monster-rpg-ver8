// Generate only a local candidate. No deployment, service credentials or changes
// to the two input trees. Run build-pwa on the destination AFTER inserting the gate.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {MARK,TO} from './transfer.mjs';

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
// Run before any scripts in a fresh production copy. Until a committed
// choice is present, don't initialize default profiles or rotate backups.
const gate=`<script>
if(location.origin!==${JSON.stringify(TO)}){
  window.stop(); location.replace(${JSON.stringify(TO)}+'/');
}else{
  let started=false;
  try{started=['imported','new'].includes(localStorage.getItem(${JSON.stringify(MARK)}));}catch{}
  if(!started){ window.stop(); location.replace('/move/'); }
}
</script>`;
for(const name of ['index.html','life-quest/index.html','english/index.html']){
  const file=path.join(to,name);
  const html=fs.readFileSync(file,'utf8');
  assert.equal(html.split('<head>').length,2);
  fs.writeFileSync(file,html.replace('<head>','<head>'+gate));
}
