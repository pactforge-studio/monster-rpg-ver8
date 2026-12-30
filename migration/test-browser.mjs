// Browser rehearsal: all game origins are synthetic routes, never network requests.
import {rehearseRecovery} from './test-recovery.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {resolve,sep} from 'node:path';
import {existsSync} from 'node:fs';
import {FROM,TO,OLD,MARK} from './transfer.mjs';
const [site,fixture,preview]=process.argv.slice(2).map(p=>resolve(p));
const source=FROM+OLD+'move/', target=TO+'/move/';
const trial='https://migration.fools-code.pages.dev';
const browser=await chromium.launch({channel:'chrome',executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
const context=await browser.newContext({serviceWorkers:'block',viewport:{width:384,height:800},hasTouch:true,isMobile:true});
context.setDefaultTimeout(18000);
const errors=[], urls=[];
let interrupt=false;
await context.routeWebSocket('**/*',ws=>ws.close());
await context.route('**/*',route=>{
  const request=route.request(), url=new URL(request.url());
  if(url.hostname.endsWith('.chatgpt.site'))errors.push('legacy endpoint requested');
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
  await fresh.goto(TO+'/');
  assert.equal(fresh.url(),TO+'/');
  assert(await fresh.isVisible('#titleScreen'));
  assert.equal(urls.length,0);
  assert.deepEqual(await entries(fresh),{});
  await fresh.tap('#titleScreen');
  assert.deepEqual(await entries(fresh),{});
  await fresh.tap('#fcTransfer');
  await fresh.waitForURL(target);
  await ui(fresh,'元のサイトから引き継ぐ');
  assert.equal(await fresh.locator('#link').getAttribute('href'),source);
  assert.deepEqual(await entries(fresh),{});
  await fresh.tap('#action');
  await fresh.waitForURL(TO+'/');
  const staleTitle=await context.newPage();
  await staleTitle.goto(TO+'/');await staleTitle.tap('#titleScreen');
  await fresh.tap('#titleScreen');
  await fresh.tap('#titleScreen');
  await ready(fresh);await fresh.waitForSelector('#titleScreen',{state:'detached'});
  assert.equal((await entries(fresh))[MARK],'new');
  await staleTitle.tap('#titleScreen');
  await ui(staleTitle,'保存状態を確認');
  assert.equal(await staleTitle.evaluate(()=>typeof save),'undefined');
  assert.equal((await entries(staleTitle))[MARK],'new');
  await staleTitle.close();
  await fresh.reload();await ready(fresh);
  assert.equal(await fresh.locator('#fcTransfer:visible').count(),0);
  // Discard only this isolated test origin before rehearsing a real transfer.
  await fresh.goto(target);await ui(fresh,'ゲームを開始済み');
  await fresh.evaluate(()=>localStorage.clear());
  for(const [key,value,copy] of [[MARK,'pending:fixture','途中で止まりました'],['unrelated','fixture','上書きしていません']]){
    await fresh.evaluate(([k,v])=>localStorage.setItem(k,v),[key,value]);
    await fresh.goto(TO+'/',{waitUntil:'commit'}).catch(e=>{if(!e.message.includes('ERR_ABORTED'))throw e;});
    await fresh.waitForURL(target);await ui(fresh,copy);
    assert.deepEqual(await entries(fresh),{[key]:value});
    await fresh.evaluate(k=>localStorage.removeItem(k),key);
  }
  await fresh.close();
  console.log('PASS: direct title, optional migration before play, no dialog, new game, reload, concurrent start and preserved pending/unknown data');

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
  // A preview opener is not a sender, even with a correctly shaped message and port.
  const denied=context.waitForEvent('page');
  await testPage.evaluate(url=>{window.receiver=window.open(url,'_blank');},target);
  const stranger=await denied;
  await ui(stranger,'元の画面と接続');
  await stranger.evaluate(()=>{
    // A test event delivered by the actual preview window below must be ignored.
    window.notified=false;
    window.addEventListener('message',()=>window.notified=true);
  });
  await testPage.evaluate(to=>{
    const pair=new MessageChannel();
    window.reply='none';pair.port1.onmessage=()=>window.reply='leaked';
    window.receiver.postMessage({type:'fc:offer:1',packet:{}},to,[pair.port2]);
  },TO);
  await stranger.waitForFunction(()=>window.notified);
  await ui(stranger,'元の画面と接続');
  assert.deepEqual(await entries(stranger),{});
  assert.equal(await testPage.evaluate(()=>window.reply),'none');
  await stranger.close();await testPage.close();
  await src.evaluate(()=>{window.savedOpen=window.open;window.open=()=>null;});
  await src.locator('#action').tap();await ui(src,'ポップアップを許可');
  await src.evaluate(()=>window.open=window.savedOpen);
  assert.deepEqual(await entries(src),before);
  interrupt=true;
  const lost=await clickMove(src);
  await ui(lost,'offline');await lost.close();
  assert.deepEqual(await entries(src),before);await src.reload();
  const offline=await clickMove(src);
  await ui(offline,'offline');assert.deepEqual(await entries(offline),{});
  // Same allowed origin, but this second window is not the one the player opened.
  const wrongWindow=context.waitForEvent('page');
  await src.evaluate(url=>{window.open(url,'_blank');},target);
  const wrong=await wrongWindow;
  await ui(wrong,'offline');
  await src.evaluate(()=>{
    window.sawWrong=false;
    window.addEventListener('message',e=>{if(e.data==='fc:ready:1')window.sawWrong=true;});
  });
  await wrong.evaluate(from=>opener.postMessage('fc:ready:1',from),FROM);
  await src.waitForFunction(()=>window.sawWrong);
  await wrong.close();
  // Only the intended window can get a port. Change the fixture before commit.
  await offline.evaluate(from=>{
    window.addEventListener('message',e=>{if(e.data?.type==='fc:offer:1')window.port=e.ports[0];});
    opener.postMessage('fc:ready:1',from);
  },FROM);
  await offline.waitForFunction(()=>!!window.port);
  await src.evaluate(()=>localStorage.setItem('mb_notice_last_seen_v1','changed-by-test'));
  await offline.evaluate(()=>window.port.postMessage('check'));
  await ui(src,'元のセーブが更新されたため');
  assert.deepEqual(await entries(offline),{});
  await src.evaluate(value=>{
    if(value===undefined)localStorage.removeItem('mb_notice_last_seen_v1');
    else localStorage.setItem('mb_notice_last_seen_v1',value);
  },before.mb_notice_last_seen_v1);
  await offline.close();
  assert.deepEqual(await entries(src),before);
  console.log('PASS: reject wrong sender origin and wrong receiver window; stale handoff cancelled');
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
  await repeat.close();
  await rehearseRecovery({context,src,dest,entries,ready,before});
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
