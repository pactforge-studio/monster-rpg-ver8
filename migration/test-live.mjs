// Disposable Chrome contexts only. No analytics, feedback, web sockets, gift requests or service workers.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {FROM, OLD, TO, MARK} from './transfer.mjs';
const old=FROM+OLD, target=TO+'/', source=old+'move/';
const preview='https://migration.fools-code.pages.dev/';
let legacyRequests=0;
const browser=await chromium.launch({channel:'chrome',executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
async function isolated(){
  const ctx=await browser.newContext({serviceWorkers:'block',isMobile:true,hasTouch:true,viewport:{width:384,height:800}});
  ctx.setDefaultTimeout(30000);
  await ctx.routeWebSocket('**/*',s=>s.close());
  await ctx.route('**/*',r=>{
    const req=r.request(),url=req.url();
    if(/(^|\.)chatgpt\.site$/i.test(new URL(url).hostname))legacyRequests++;
    if(req.method()!=='GET'||![old,target,preview].some(base=>url.startsWith(base)))return r.abort();
    if(url.includes('/move/') && (url.includes('?')||url.includes('#')))return r.abort();
    return r.continue();
  });
  return ctx;
}
// Verify the client scripts actually loaded, without sending records to the relay.
function observeClients(page,base){
  const responses=new Map();
  page.on('response',r=>responses.set(r.url().split('?')[0],r));
  return async ()=>{
    for(const [file,path] of [['analytics','events'],['feedback','feedback'],['personal-gifts','gifts/']]){
      const r=responses.get(base+'js/'+file+'.js');
      assert.equal(r?.status(),200,file);
      const code=await r.text();
      assert.ok(code.includes(target+'api/'+path),file);
      assert.doesNotMatch(code,/chatgpt\.site/i);
    }
    assert.equal(legacyRequests,0);
    console.log('PASS: three relay clients, no legacy domain requests on '+base);
  };
}
const ready=p=>p.waitForFunction(()=>typeof save!=='undefined' && !!document.querySelector('#saveImportInput'));
const state=p=>p.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));
const choice=async p=>{
  await p.goto(target);
  assert.equal(p.url(),target);
  await p.locator('#fcTransfer').waitFor();
  assert.equal(Object.keys(await state(p)).length,0);
};
try{
  const first=await isolated(), fresh=await first.newPage();
  const checkProduction=observeClients(fresh,target);
  const dialogs=[];
  fresh.on('dialog',d=>{dialogs.push(d.type());return d.dismiss();});
  await choice(fresh);
  await fresh.tap('#titleScreen');
  assert.equal(Object.keys(await state(fresh)).length,0);
  await fresh.tap('#titleScreen');
  await ready(fresh);await fresh.waitForSelector('#titleScreen',{state:'detached'});
  assert.deepEqual(dialogs,[]);
  assert.ok(await fresh.evaluate(k=>localStorage.getItem(k)==='new',MARK));
  await checkProduction();
  await first.close();
  console.log('PASS: new game from the production URL');
  const ctx=await isolated(),p=await ctx.newPage();
  await choice(p);
  await p.tap('#fcTransfer');
  await p.waitForURL(target+'move/');
  await p.locator('#link').waitFor();
  assert.equal(await p.locator('#link').getAttribute('href'),source);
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
  const trial=await isolated(),page=await trial.newPage();
  const checkPreview=observeClients(page,preview);
  await page.goto(preview);
  await ready(page);
  await checkPreview();
  await trial.close();
}finally{await browser.close();}
