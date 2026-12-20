// Browser rehearsal: all game origins are synthetic routes, never network requests.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {resolve,sep} from 'node:path';
import {existsSync} from 'node:fs';
import {FROM,TO,OLD,MARK} from './transfer.mjs';
const [site,fixture,preview]=process.argv.slice(2).map(p=>resolve(p));
const source=FROM+OLD+'move/', target=TO+'/move/';
const trial='https://migration.fools-code.pages.dev';
const browser=await chromium.launch({channel:'chrome'});
const context=await browser.newContext({serviceWorkers:'block',viewport:{width:384,height:800},hasTouch:true,isMobile:true});
context.setDefaultTimeout(18000);
const errors=[], urls=[];
let interrupt=false;
await context.routeWebSocket('**/*',ws=>ws.close());
await context.route('**/*',route=>{
  const request=route.request(), url=new URL(request.url());
  // No route falls through to a live service.
  if(request.method()!=='GET'||![FROM,TO,trial].includes(url.origin))return route.abort();
  if([source,target].some(prefix=>url.href.startsWith(prefix)))urls.push(url.href);
  const old=url.origin===FROM;
  if(old&&!url.pathname.startsWith(OLD))return route.abort();
  let file=decodeURIComponent(url.pathname.slice(old?OLD.length:1));
  if(!file||file.endsWith('/'))file+='index.html';
  let dir=old?site:preview;
  if(file.startsWith('move/'))dir=resolve(fixture,old?'from':'receiver');
  if(interrupt&&url.origin===TO&&file==='move/index.html'){
    return route.fulfill({contentType:'text/html',body:'<!doctype html><p id="offline">offline</p>'});
  }
  const path=resolve(dir,file);
  if(!path.startsWith(dir+sep)||!existsSync(path))return route.fulfill({status:404,body:'missing'});
  return route.fulfill({path,...(/\.m?js$/.test(path)?{contentType:'text/javascript'}:{})});
});
context.on('page',p=>{
  p.on('pageerror',err=>errors.push(err.name+': '+err.message.slice(0,120)));
  p.on('dialog',d=>{errors.push('unexpected '+d.type());return d.dismiss();});
});
const entries=p=>p.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));
const ui=(p,text)=>p.getByText(text,{exact:false}).first().waitFor({state:'visible'});
const ready=p=>p.waitForFunction(()=>typeof save!=='undefined'&&!!document.querySelector('#saveImportInput'));
async function clickMove(p){
  const popup=context.waitForEvent('page');
  await p.locator('#action').tap();
  return popup;
}
try{
  const fresh=await context.newPage();
  await fresh.goto(TO+'/',{waitUntil:'commit'}).catch(e=>{if(!e.message.includes('ERR_ABORTED'))throw e;});
  await ui(fresh,'初めて遊ぶ');
  assert.equal(fresh.url(),target);assert.deepEqual(await entries(fresh),{});
  await fresh.close();
  console.log('PASS: direct first visit offers transfer before game initialization');

  const src=await context.newPage();
  await src.goto(source);await ui(src,'見つかりません');
  assert.deepEqual(await entries(src),{});
  for(const slot of [1,2]){
    await src.evaluate(slot=>sessionStorage.setItem('mb_profile_tab_v1',String(slot)),slot);
    await src.goto(FROM+OLD,{waitUntil:'domcontentloaded'});await ready(src);
    assert.ok(await src.evaluate(slot=>{
      if(!MonsterProfiles.rename('試験枠'+slot))return false;
      save.coins=36100+slot;save.items.potion=slot+11;
      return saveGame()&&saveGame();
    },slot));
  }
  await src.evaluate(()=>{
    const info=JSON.parse(localStorage.mb_profiles_v1);info.selected=2;
    localStorage.mb_profiles_v1=JSON.stringify(info);
    localStorage['mb_analytics_enabled_'+info.profiles[1].id]='off';
    localStorage.mb_url_migration_pactforge_v1='complete';
    localStorage.unrelated='SYNTHETIC_UNRELATED';
  });
  await src.goto(source);
  const before=await entries(src);
  assert.equal(await src.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const testPage=await context.newPage();
  await testPage.goto(trial+'/move/');await ui(testPage,'このアドレスでは');
  assert.deepEqual(await entries(testPage),{});
  await testPage.close();
  await src.evaluate(()=>{window.savedOpen=window.open;window.open=()=>null;});
  await src.locator('#action').tap();await ui(src,'ポップアップを許可');
  await src.evaluate(()=>window.open=window.savedOpen);
  assert.deepEqual(await entries(src),before);
  interrupt=true;
  const offline=await clickMove(src);
  await ui(offline,'offline');assert.deepEqual(await entries(offline),{});
  await offline.close();
  assert.deepEqual(await entries(src),before);
  interrupt=false;await src.reload();
  console.log('PASS: preview host disabled, popup blocked, interrupted navigation, source preserved');

  const dest=await clickMove(src);
  await ui(src,'引き継ぎが完了しました');
  await dest.waitForURL(TO+'/',{waitUntil:'domcontentloaded'});await ready(dest);
  assert.deepEqual(await entries(src),before);
  assert.equal(await dest.evaluate(()=>window.opener===null),true);
  const imported=await entries(dest);
  assert.equal(imported[MARK],'imported');
  assert.equal(imported.mb_profiles_v1,before.mb_profiles_v1);
  assert.equal(imported.mb_url_migration_pactforge_v1,undefined);
  assert.equal(imported.unrelated,undefined);
  const info=JSON.parse(before.mb_profiles_v1);
  assert.equal(imported['mb_analytics_enabled_'+info.profiles[1].id],'off');
  for (const s of [2,1]) {
    if(s===1){
      await dest.evaluate(()=>sessionStorage.setItem('mb_profile_tab_v1','1'));
      await dest.reload({waitUntil:'domcontentloaded'});await ready(dest);
    }
    const key=s===1?'mb_v95c':'mb_v95c_profile2';
    const original=JSON.parse(before[key]),current=JSON.parse((await entries(dest))[key]);
    for(const field of ['coins','items','instances','party','progress','caught','skillCards','equippedSkills']){
      assert.deepEqual(current[field],original[field],'Slot '+s+' / '+field);
    }
    assert.equal(current.coins,36100+s);
    assert.ok(await dest.evaluate(n=>MonsterProfiles.slot()===n&&!saveHoldActive()&&saveHash(save)===save.saveMeta.integrityHash,s));
  }
  console.log('PASS: one user tap, two actual game slots, active slot, profile metadata, preferences, progress and reload');
  await dest.evaluate(()=>{save.coins=53535;if(!saveGame())throw Error('save failure');});
  const protectedData=await entries(dest);
  await src.reload();const repeat=await clickMove(src);
  await ui(repeat,'上書きしていません');await ui(src,'上書きしていません');
  assert.deepEqual(await entries(dest),protectedData);
  assert.deepEqual(await entries(src),before);
  assert.ok(urls.every(u=>!new URL(u).search&&!new URL(u).hash));
  assert.deepEqual(errors,[]);
  console.log('PASS: replay preserves newer data and exact original; no query or fragment used for transfer');
}finally{await browser.close();}
