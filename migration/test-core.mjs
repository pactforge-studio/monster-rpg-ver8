import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {snapshot,install,MARK,inspect,startFresh,validate} from './transfer.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const guards=resolve(process.argv[2],'from/move/guards.mjs');
const {validSave}=await import(guards);
const hash=vm.runInNewContext(readFileSync(guards,'utf8').split('export function validSave')[0]+'\nsaveHash');
class Store {
  constructor(entries={}){ this.data=new Map(Object.entries(entries));this.writes=0; }
  get length(){return this.data.size;}
  key(i){return [...this.data.keys()][i]??null;}
  getItem(k){return this.data.get(k)??null;}
  setItem(k,v){if(++this.writes===this.stop)throw Error('quota');this.data.set(k,v);}
  removeItem(k){this.data.delete(k);}
}
function save(coins){
  const row={schemaVersion:4,coins,instances:[],party:[],caught:[],progress:{},items:{potion:2},saveMeta:{}};
  row.saveMeta.integrityHash=hash(row);
  return JSON.stringify(row);
}
const seed={
  mb_profiles_v1:JSON.stringify({version:1,selected:2,profiles:[1,2].map(slot=>({id:'synthetic-'+slot,slot,token:'fixture-'+slot}))}),
  mb_v95c:save(901),mb_v95c_profile2:save(902),mb_v95c_lastKnownGood:save(900),
  mb_v95c_profile2_lastKnownGood:save(899),mb_v95c_corrupt:'original',mb_v95c_profile2_heldOriginals_v1:'[]',
  mb_v95c_replacement_recovery_v1:'{"status":"completed"}',mb_v95c_profile2_soulContractRecovery_v1:'{"status":"committed"}',
  mb_v95c_soulContractRecovery_v1_archived:'{"version":1,"records":[]}',
  'mb_analytics_enabled_synthetic-2':'off','mb_party_view_v1:mb_v95c:synthetic-1':'{}',monster_game_audio_v1:'{}'
};
const src=new Store({...seed,unrelated:'x',mb_feedback_v1_other:'private',mb_analytics_queue_other:'private',
  mb_url_migration_pactforge_v1:'complete','lifequest.v1':'private',mb_english_v1:'private'});
const original=[...src.data],packet=snapshot(src,validSave);
assert.deepEqual(packet.entries,seed);
const put=(dest,p=packet,check=()=>true)=>install(dest,p,validSave,check);
const target=new Store();
await put(target);
assert.deepEqual(Object.fromEntries(target.data),{...seed,[MARK]:'imported'});
assert.deepEqual([...src.data],original);
target.setItem('mb_v95c',save(999));
await assert.rejects(put(target),/existing/);
assert.equal(target.getItem('mb_v95c'),save(999));
assert.throws(()=>startFresh(target));
for(const k of [...Object.keys(seed),'unrelated',MARK]){
  const data={[k]:'already there'},existing=new Store(data);
  await assert.rejects(put(existing),/existing/);
  assert.deepEqual(Object.fromEntries(existing.data),data);
}
for(const change of [{evil:'1'},{mb_v95c:'{}'},{mb_v95c:save(901).replace('901','911')},
  {mb_v95c:'{"schemaVersion":5}'},{mb_v95c_profile2:'broken'},{mb_profiles_v1:'null'},
  {mb_v95c_soulContractRecovery_v1:'{"status":"prepared"}'},
  {mb_v95c_replacement_recovery_v1:'{"status":"pending"}'},
  {mb_v95c_soulContractRecovery_v1_archived:'{"version":1,"records":[],"pending":{}}'}]){
  const dest=new Store();
  await assert.rejects(put(dest,{version:1,entries:{...seed,...change}}));
  assert.equal(dest.length,0);
}
assert.throws(()=>snapshot(new Store(),validSave),/empty/);
assert.throws(()=>validate({version:1,entries:{mb_v95c_lastKnownGood:save(1),mb_v95c_profile2:save(2)}},validSave));
assert.deepEqual(snapshot(new Store({mb_v95c_profile2:save(2)}),validSave).entries,{mb_v95c_profile2:save(2)});
const cancelled=new Store();
await assert.rejects(put(cancelled,packet,()=>false),/changed/);
assert.equal(cancelled.length,0);
const raced=new Store();
await assert.rejects(put(raced,packet,()=>{startFresh(raced);return true;}),/existing/);
assert.equal(raced.getItem(MARK),'new');
for(let stop=1;stop<=Object.keys(seed).length+2;stop++){
  const dest=new Store();dest.stop=stop;
  await assert.rejects(put(dest),/quota/);
  assert.equal(dest.length,0);
}
const crash=new Store();crash.stop=6;crash.removeItem=()=>{throw Error('interrupted')};
await assert.rejects(put(crash),/interrupted/);
assert.equal(inspect(crash),'pending');assert.throws(()=>startFresh(crash));
const partial=[...crash.data];
await assert.rejects(put(crash,{version:1,entries:{...seed,mb_v95c:save(912)}}),/existing/);
assert.deepEqual([...crash.data],partial);
await put(crash);
assert.deepEqual(Object.fromEntries(crash.data),{...seed,[MARK]:'imported'});
console.log('PASS: both slots, backups, selection, opt-out, exclusions, invalid and pending records, concurrent start, cancellation, all quota failures, crash resume and replay.');
