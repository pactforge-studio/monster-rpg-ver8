// Disposable Chrome contexts only. No analytics, feedback, web sockets, gift requests or service workers.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {FROM, OLD, TO, MARK} from './transfer.mjs';
const old=FROM+OLD, target=TO+'/', source=old+'move/';
const browser=await chromium.launch({channel:'chrome'});
async function isolated(){
  const ctx=await browser.newContext({serviceWorkers:'block',isMobile:true,hasTouch:true,viewport:{width:384,height:800}});
  ctx.setDefaultTimeout(30000);
  await ctx.routeWebSocket('**/*',s=>s.close());
  await ctx.route('**/*',r=>{
    const req=r.request(),url=req.url();
    if(req.method()!=='GET'||(!url.startsWith(old)&&!url.startsWith(target)))return r.abort();
    if(url.includes('/move/') && (url.includes('?')||url.includes('#')))return r.abort();
    return r.continue();
  });
  return ctx;
}
const ready=p=>p.waitForFunction(()=>typeof save!=='undefined' && !!document.querySelector('#saveImportInput'));
const state=p=>p.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));
const choice=async p=>{
  await p.goto(target,{waitUntil:'commit'}).catch(e=>{if(!e.message.includes('ERR_ABORTED'))throw e;});
  await p.getByText('初めて遊ぶ',{exact:true}).waitFor();
  assert.equal(p.url(),target+'move/');
  assert.equal(await p.locator('#link').getAttribute('href'),source);
  assert.equal(Object.keys(await state(p)).length,0);
};
try{
  const first=await isolated(), fresh=await first.newPage();
  await choice(fresh);
  fresh.once('dialog',d=>d.accept());
  await fresh.locator('#action').tap();
  await fresh.waitForURL(target,{waitUntil:'domcontentloaded'});await ready(fresh);
  assert.ok(await fresh.evaluate(k=>localStorage.getItem(k)==='new',MARK));
  await first.close();
  console.log('PASS: new game from the production URL');
  const ctx=await isolated(),p=await ctx.newPage();
  await choice(p);
  await p.locator('#link').tap();
  await p.getByText('見つかりません',{exact:false}).first().waitFor();
  assert.equal(p.url(),source);
  for(const slot of [1,2]){
    await p.evaluate(i=>sessionStorage.setItem('mb_profile_tab_v1',String(i)),slot);
    await p.goto(old,{waitUntil:'domcontentloaded'});await ready(p);
    assert.ok(await p.evaluate(i=>{
      if(!MonsterProfiles.rename('試験枠'+i))return false;
      save.coins=36100+i;return saveGame()&&saveGame();
    },slot));
  }
  await p.evaluate(()=>{
    const meta=JSON.parse(localStorage.mb_profiles_v1);
    meta.selected=2;localStorage.mb_profiles_v1=JSON.stringify(meta);
  });
  await p.goto(source,{waitUntil:'domcontentloaded'});
  const before=await state(p);
  const next=ctx.waitForEvent('page');
  await p.locator('#action').tap();
  const dest=await next;
  await p.getByText('引き継ぎが完了しました',{exact:false}).first().waitFor();
  await dest.waitForURL(target,{waitUntil:'domcontentloaded'});await ready(dest);
  const after=await state(dest);
  assert.ok(after[MARK]==='imported'&&after.mb_profiles_v1===before.mb_profiles_v1);
  assert.ok(JSON.stringify(await state(p))===JSON.stringify(before),'old storage changed');
  for(const slot of [2,1]){
    if(slot===1){
      await dest.evaluate(()=>sessionStorage.setItem('mb_profile_tab_v1','1'));
      await dest.reload({waitUntil:'domcontentloaded'});await ready(dest);
    }
    assert.ok(await dest.evaluate(i=>MonsterProfiles.slot()===i && save.coins===36100+i && !saveHoldActive(),slot));
  }
  console.log('PASS: live cross-origin handoff, both synthetic slots, original intact, persistence after reload');
  await ctx.close();
}finally{await browser.close();}
