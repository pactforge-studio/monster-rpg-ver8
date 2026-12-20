// Build a completely separate two-origin exercise. No real save keys, no game,
// no reporting endpoint. Reuse the candidate screen, transfer and save validators.
import fs from 'node:fs';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {FROM,TO,OLD} from './transfer.mjs';
const [candidate,out,mode]=process.argv.slice(2);
assert(['emulator','preview'].includes(mode) && !fs.existsSync(out));
const [from,to]=mode==='preview' ?
 ['https://phone-start-1220.fools-code.pages.dev','https://phone-finish-1220.fools-code.pages.dev'] :
 ['http://localhost:8132','http://localhost:8133'];
const src=resolve(candidate,'from/move');
const get=name=>fs.readFileSync(join(src,name),'utf8');
const replace=(s,a,b)=>{assert.equal(s.split(a).length,2,a);return s.replace(a,()=>b);};
let core=replace(replace(replace(get('transfer.mjs'),FROM,from),TO,to),OLD,'/');
let screen=get('screen.mjs').replaceAll('localStorage','trial');
screen="import {trial,seed,allowed} from './fixture.mjs';\n"+screen;
screen=replace(screen,"go(FROM+OLD+'?legacy=1','元のゲームに戻る');","seed();");
screen=replace(screen,"if(e.origin!==FROM||", "if(!allowed(e.data?.packet)||e.origin!==FROM||");
screen=screen.replace(/show\('2つの枠.*?です。'\);/,"show('練習用のセーブを2枠用意しました。下のボタンを押すと、新しいタブで引き継ぎと復旧を自動で確認します。');")
  .replace("新しい画面に引き継ぐ","テストを開始")
  .replace("引き継ぎが完了しました。今後は新しいサイトで遊んでください。元の画面での変更は同期されません。","送信しました。新しいタブで結果を確認してください。")
  .replaceAll('新しいゲームを開く','テスト結果を開く')
  .replaceAll('元のサイトから引き継ぐ','テストの最初に戻る')
  .replaceAll('移転先のゲームを開く','前回のテスト結果を開く')
  .replace('引き継ぎが完了しました。ゲームを開きます。','受け取りました。結果を確認します。');
screen=screen.slice(0,screen.indexOf('  if(!opener){'))+
  "  if(!opener){show('送信側のテストページから開始してください。');return;}\n"+
  screen.slice(screen.indexOf("  show('元の画面と接続しています"));
assert(!screen.includes('localStorage') && !screen.includes('fools-code.pages.dev') && screen.includes('if(!allowed('));
const html=get('index.html').replace('FOOL’S CODE','FOOL’S CODE　/　TEST')
  .replace('セーブの引き継ぎ</h1>','引き継ぎテスト</h1>')
  .replace(/<small>.*?<\/small>/,'<small>テスト専用です。本編のセーブは使いません。結果はこの端末だけに表示されます。AndroidではChromeで開いてください。</small>');
const guards=get('guards.mjs');
const fixture=`import {FROM,TO,MARK} from './transfer.mjs';
import {sample} from './guards.mjs';
const prefix='fc_trial_1220:';
const meta=JSON.stringify({version:1,selected:2,profiles:[1,2].map(slot=>({id:'demo-'+slot,slot,token:'sample-'+slot,name:'練習'+slot}))});
export const fixed={mb_profiles_v1:meta,mb_v95c:sample(1101),mb_v95c_lastKnownGood:sample(1100),
 mb_v95c_profile2:sample(2202),mb_v95c_profile2_lastKnownGood:sample(2200)};
const keys=[...Object.keys(fixed),MARK];
const full=k=>{if(!keys.includes(k))throw Error('Unexpected fixture field');return prefix+k;};
const present=()=>keys.filter(k=>localStorage.getItem(full(k))!==null);
export const trial={
 get length(){return present().length;},key:i=>present()[i]??null,
 getItem:k=>keys.includes(k)?localStorage.getItem(full(k)):null,
 setItem:(k,v)=>{if(k!==MARK&&v!==fixed[k])throw Error('Not a fixture');localStorage.setItem(full(k),v);},
 removeItem:k=>localStorage.removeItem(full(k))
};
export function seed(){
 if(location.origin!==FROM)throw Error('Disabled');
 for(const [k,v] of Object.entries(fixed))trial.setItem(k,v);
}
export function allowed(p){
 return location.origin===TO&&p?.version===1&&p.entries&&typeof p.entries==='object'&&
   Object.keys(p.entries).length===Object.keys(fixed).length&&Object.entries(fixed).every(([k,v])=>p.entries[k]===v);
}
export function reset(){for(const k of keys)trial.removeItem(k);}
`;
const report=`import {trial,fixed,reset} from './move/fixture.mjs';
import {FROM,TO,MARK,install,inspect} from './move/transfer.mjs';
import {validSave} from './move/guards.mjs';
const action=document.querySelector('#action'), state=document.querySelector('#state'), title=document.querySelector('h1');
const packet={version:1,entries:fixed};
const verify=test=>{if(!test)throw Error('check');};
try{
 verify(location.origin===TO&&top===window);
 verify(trial.getItem(MARK)==='imported'&&inspect(trial)==='active');
 verify(Object.entries(fixed).every(([k,v])=>trial.getItem(k)===v));
 for(const k of ['mb_v95c','mb_v95c_profile2'])verify(validSave(JSON.parse(trial.getItem(k))));
 let refused=false;
 await navigator.locks.request('fc-trial-report',async()=>{
   try{await install(trial,packet,validSave,()=>true);}catch(e){refused=e.message==='existing';}
 });
 verify(refused);
 // Simulate a full storage area separately, never clear or rewrite the incoming copy.
 const map=new Map();let fail=true;
 const fake={get length(){return map.size;},key:i=>[...map.keys()][i],getItem:k=>map.get(k)??null,
 setItem:(k,v)=>{if(fail&&map.size===3)throw Error('quota');map.set(k,v);},removeItem:k=>map.delete(k)};
 try{await install(fake,packet,validSave,()=>true);}catch(e){verify(e.message==='quota');}
 verify(map.size===0);fail=false;
 await install(fake,packet,validSave,()=>true);
 verify(inspect(fake)==='active'&&Object.entries(fixed).every(([k,v])=>map.get(k)===v));
 title.textContent='テスト成功';
 state.textContent='✓ 2枠とバックアップの引き継ぎ\\n✓ 新しい画面での再読み込み\\n✓ 既存セーブの上書き防止\\n✓ 保存失敗後の復旧（模擬）\\n\\nこのタブを閉じて大丈夫です。';
 action.textContent='もう一度テストする';action.hidden=false;
 action.onclick=()=>{reset();location.replace(FROM+'/move/');};
}catch{
 title.textContent='テスト未完了';
 state.textContent='元のテスト画面からもう一度お試しください。ゲームのデータは変更されていません。';
 const link=document.querySelector('#link');link.href=FROM+'/move/';link.textContent='テスト画面へ';link.hidden=false;
}
`;
for(const role of ['start','finish']){
 const folder=join(out,role);
 fs.mkdirSync(join(folder,'move'),{recursive:true});
 const files={
  'move/index.html':html,'move/transfer.mjs':core,'move/screen.mjs':screen,'move/fixture.mjs':fixture,
  'move/guards.mjs':guards+`\nexport function sample(coins){
    const data={schemaVersion:4,coins,instances:[],party:[],caught:[],items:{potion:3},progress:{},saveMeta:{}};
    data.saveMeta.integrityHash=saveHash(data);return JSON.stringify(data);
  }\n`,
  '_headers':"/*\n  X-Robots-Tag: noindex, nofollow\n  X-Frame-Options: DENY\n  Cache-Control: no-store\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'\n"
 };
 if(role==='finish'){
   files['index.html']=html.replace('./screen.mjs','./result.mjs');files['result.mjs']=report;
 }else files['index.html']='<!DOCTYPE html><html lang="ja"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=./move/"><a href="./move/">引き継ぎテスト</a></html>';
 for(const [name,value] of Object.entries(files)){
   assert(!value.includes(FROM)&&!value.includes(TO)&&!value.includes('migration.fools-code.pages.dev'));
   fs.writeFileSync(join(folder,name),value);
 }
}
