// Run only in an ephemeral CI browser. Never use a player's profile or save.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const live = 'https://pactforge-studio.github.io/monster-rpg-ver8/';
const preview = 'https://migration.fools-code.pages.dev/';
const browser = await chromium.launch({channel:'chrome'});
try {
  const context = await browser.newContext({
    serviceWorkers:'block', acceptDownloads:true, viewport:{width:412,height:880}
  });
  // Only static reads. No analytics, feedback, gifts, or external requests.
  await context.route('**/*', route => {
    const req = route.request(), url = req.url();
    const allowed = (url.startsWith(live) || url.startsWith(preview)) &&
      req.method() === 'GET' && !['ping','websocket','eventsource'].includes(req.resourceType());
    return allowed ? route.continue() : route.abort();
  });
  await context.routeWebSocket('**/*', ws => ws.close());
  const read = (page,key) => page.evaluate(k => localStorage.getItem(k), key);
  const keys = ['mb_v95c','mb_v95c_profile2'];
  const errors = [];
  async function open(url,slot) {
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.name));
    page.on('dialog', dialog => {
      if (dialog.type() === 'confirm' && dialog.message().startsWith('セーブデータを読み込みますか？')) {
        return dialog.accept();
      }
      errors.push('Unexpected '+dialog.type());
      return dialog.dismiss();
    });
    await page.addInitScript(n => sessionStorage.setItem('mb_profile_tab_v1',String(n)),slot);
    const response = await page.goto(url,{waitUntil:'domcontentloaded',timeout:90000});
    assert.equal(response.status(),200);
    assert.equal(page.url(),url);
    if (url === preview) {
      assert.match(response.headers()['x-robots-tag'] || '', /noindex/i);
      assert.match(response.headers()['content-security-policy'] || '', /connect-src 'self'/);
    }
    await page.waitForFunction(() => !!document.querySelector('#saveImportInput') &&
      typeof save !== 'undefined' && MonsterProfiles.available());
    assert.equal(await page.evaluate(()=>MonsterProfiles.slot()),slot);
    return page;
  }
  for (const slot of [1,2]) {
    const key = keys[slot-1], other = keys[2-slot];
    const src = await open(live,slot);
    const amt = 35200 + slot;
    const download = src.waitForEvent('download');
    await src.evaluate(n => {
      save.coins=n;
      save.items.potion=n-35190;
      document.querySelector('button[onclick="exportSaveData()"]').click();
    }, amt);
    const buffer = await readFile(await (await download).path());
    const exported = JSON.parse(buffer.toString());
    assert.equal(exported.coins,amt);
    const original = await read(src,key);
    assert.deepEqual(JSON.parse(original),exported);
    const dest = await open(preview,slot);
    const before = await read(dest,key), untouched = await read(dest,other);
    assert.notEqual(JSON.parse(before).coins,amt);
    const profiles = await read(dest,'mb_profiles_v1');
    const reloaded = dest.waitForEvent('domcontentloaded',{timeout:60000});
    await dest.locator('#saveImportInput').setInputFiles({
      name:'synthetic-save.json',mimeType:'application/json',buffer
    });
    await reloaded;
    assert.equal(await dest.evaluate(()=>MonsterProfiles.slot()),slot);
    const restored = JSON.parse(await read(dest,key));
    assert.equal(restored.coins,amt);
    assert.equal(restored.items.potion,exported.items.potion);
    for (const field of ['instances','party','progress','caught','skillCards','equippedSkills']) {
      assert.deepEqual(restored[field],exported[field],field+' changed');
    }
    assert.ok(await dest.evaluate(() => !saveHoldActive() && save.saveMeta.integrityHash===saveHash(save)));
    assert.ok(await dest.evaluate(old => {
      const record = readReplacementRecovery().record;
      return record?.status==='completed' && record.before===old;
    },before));
    assert.equal(await read(src,key),original);
    assert.equal(await read(dest,other),untouched);
    assert.equal(await read(dest,'mb_profiles_v1'),profiles);
    console.log('Slot',slot,'verified export, import, reload, integrity, recovery record, source and other slot.');
    await src.close();
    await dest.close();
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
}
