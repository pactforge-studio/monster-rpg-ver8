// Rehearse a service outage, recovery on a separate origin, and undo.
// The caller intercepts all resources and supplies only ephemeral browser profiles.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {FROM,TO,OLD} from './transfer.mjs';

export async function rehearseRecovery({context,src,dest,entries,ready,before}){
  const keys=['mb_v95c','mb_v95c_profile2'];
  const fields=['coins','items','instances','progress','party','caught','skillCards','equippedSkills'];
  const compare=(data,expected)=>{
    for (const key of fields) assert.deepEqual(data[key],expected[key],'Unexpected difference in '+key);
  };
  const switchSlot=async (p,n,url)=>{
    await p.evaluate(n=>sessionStorage.setItem('mb_profile_tab_v1',String(n)),n);
    await p.goto(url,{waitUntil:'domcontentloaded'});await ready(p);
    assert.equal(await p.evaluate(()=>MonsterProfiles.slot()),n);
  };
  const download=async p=>{
    const file=p.waitForEvent('download');
    await p.evaluate(()=>document.querySelector('button[onclick="exportSaveData()"]').click());
    return readFile(await (await file).path());
  };
  const verify=async (p,slot,expected)=>{
    const stored=(await entries(p))[keys[slot-1]];
    compare(JSON.parse(stored),expected);
    assert.ok(await p.evaluate(()=>!saveHoldActive()&&saveHash(save)===save.saveMeta.integrityHash));
  };
  const backups=[];
  for(const n of [1,2]){
    await switchSlot(dest,n,TO+'/');
    assert.ok(await dest.evaluate(n=>{save.items.potion=41+n;save.coins=53500+n;return saveGame();},n));
    const bytes=await download(dest);
    await verify(dest,n,JSON.parse(bytes));
    backups.push(bytes);
  }
  const current=await entries(dest);
  assert.deepEqual(await entries(src),before);
  await dest.close();
  const failure=route=>route.fulfill({status:503,contentType:'text/plain',body:'Simulated outage'});
  await context.route(TO+'/**',failure);
  const outage=await context.newPage();
  assert.equal((await outage.goto(TO+'/')).status(),503);
  // No consumer in this test reads new-site localStorage during the outage.
  await outage.close();
  const resume=FROM+OLD+'?legacy=1';
  for(const n of [1,2]){
    const key=keys[n-1],other=keys[2-n],exported=JSON.parse(backups[n-1]);
    await switchSlot(src,n,resume);
    await verify(src,n,JSON.parse(before[key]));
    const safetyCopy=await download(src);
    const prior=await entries(src);
    assert.notEqual(exported.coins,JSON.parse(safetyCopy).coins);
    const confirmReload=async (prefix,action)=>{
      let accepted=false;
      const listener=d=>{
        if(d.type()==='confirm'&&d.message().startsWith(prefix)){
          accepted=true;return d.accept();
        }
        return d.dismiss();
      };
      const handlers=src.listeners('dialog');
      for(const h of handlers)src.off('dialog',h);
      src.on('dialog',listener);
      try{
        const loaded=src.waitForEvent('domcontentloaded');
        await action();await loaded;await ready(src);
        assert.ok(accepted);
      }finally{
        src.off('dialog',listener);
        for(const h of handlers)src.on('dialog',h);
      }
    };
    await confirmReload('セーブデータを読み込みますか？',()=>src.locator('#saveImportInput').setInputFiles({
      name:'rehearsal-slot-'+n+'.json',mimeType:'application/json',buffer:backups[n-1]
    }));
    await verify(src,n,exported);
    assert.equal((await entries(src))[other],prior[other]);
    assert.ok(await src.evaluate(old=>{
      const r=readReplacementRecovery().record;
      return r?.kind==='import'&&r.status==='completed'&&r.before===old;
    },prior[key]));
    await confirmReload('読込前の状態に戻す',()=>src.evaluate(()=>document.querySelector('#undoSaveReplacement').click()));
    await verify(src,n,JSON.parse(safetyCopy));
    assert.equal((await entries(src))[other],prior[other]);
    assert.equal((await entries(src)).mb_profiles_v1,prior.mb_profiles_v1);
    console.log('PASS: simulated 503, old-site fallback, slot '+n+' backup, import newer progress, undo and sibling preservation');
  }
  await context.unroute(TO+'/**',failure);
  const recovered=await context.newPage();
  await recovered.goto(TO+'/',{waitUntil:'domcontentloaded'});await ready(recovered);
  for(const n of [1,2]){
    await switchSlot(recovered,n,TO+'/');
    await verify(recovered,n,JSON.parse(current[keys[n-1]]));
  }
  assert.equal((await entries(recovered)).mb_profiles_v1,current.mb_profiles_v1);
  console.log('PASS: same-origin restart after service recovery retains both newer saves');
}
