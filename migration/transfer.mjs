// V1 is deliberately confined to a single pair of origins and a single game.
// Source storage is read-only. Nothing here reads cookies, outboxes or other apps.
export const FROM = 'https://pactforge-studio.github.io';
export const TO = 'https://fools-code.pages.dev';
export const OLD = '/monster-rpg-ver8/';
export const LOCK = 'fc-save-onboarding-v1';
export const MARK = 'fc_save_onboarding_v1';
const META = 'mb_profiles_v1';
const slots = ['mb_v95c', 'mb_v95c_profile2'];
const suffixes = ['', '_lastKnownGood', '_corrupt', '_heldOriginals_v1',
  '_replacement_recovery_v1', '_soulContractRecovery_v1', '_soulContractRecovery_v1_archived'];
const requireValid = check => { if (!check) throw Error('invalid'); };
const object = x => x && typeof x === 'object' && !Array.isArray(x);
function profile(raw) {
  const data = JSON.parse(raw);
  requireValid(data?.version === 1 && [1,2].includes(data.selected) &&
    Array.isArray(data.profiles) && data.profiles.length === 2 &&
    data.profiles.every((p,i) => p?.slot === i+1 && typeof p.id === 'string' &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(p.id) && typeof p.token === 'string' && p.token.length > 0) &&
    data.profiles[0].id !== data.profiles[1].id);
  return data;
}
function keys(raw) {
  const allowed = [META, 'mb_notice_last_seen_v1', 'mb_title_last_map_v7', 'monster_game_audio_v1'];
  for (const s of slots) for (const suffix of suffixes) allowed.push(s + suffix);
  if (raw !== null) profile(raw).profiles.forEach(({id}, i) => {
    const identity = slots[i] + ':' + id;
    allowed.push('mb_analytics_enabled_' + id, 'mb_party_view_v1:' + identity,
      'mb_roster_view_v1:' + identity, 'story-face-page:' + identity);
  });
  return allowed;
}
export function validate(packet, validSave) {
  requireValid(packet?.version === 1 && object(packet.entries));
  const e = packet.entries;
  const allowed = new Set(keys(e[META] ?? null));
  for (const [key,value] of Object.entries(e)) {
    requireValid(allowed.has(key) && typeof value === 'string');
  }
  requireValid(JSON.stringify(e).length <= 8000000);
  if (!slots.some(s => Object.hasOwn(e,s))) throw Error('empty');
  for (const s of slots) {
    // Never silently switch to a blank profile when the primary is missing.
    if (!Object.hasOwn(e,s)) {
      requireValid(!suffixes.some(suffix => Object.hasOwn(e,s+suffix)));
      continue;
    }
    const data = JSON.parse(e[s]);
    requireValid(object(data) && validSave(data));
    const contract = e[s+'_soulContractRecovery_v1'];
    const archive = e[s+'_soulContractRecovery_v1_archived'];
    const journal = e[s+'_replacement_recovery_v1'];
    if (contract !== undefined) requireValid(['committed','baseline'].includes(JSON.parse(contract)?.status));
    if (archive !== undefined) {
      const a = JSON.parse(archive);
      requireValid(a?.version===1 && Array.isArray(a.records) && !a.pending);
    }
    if (journal !== undefined) requireValid(['completed','acknowledged'].includes(JSON.parse(journal)?.status));
  }
  return packet;
}
export function snapshot(storage, validSave) {
  const entries = {};
  const meta = storage.getItem(META);
  for (const key of keys(meta)) {
    const raw = storage.getItem(key);
    if (raw!==null) entries[key]=raw;
  }
  requireValid(meta===(entries[META]??null));
  return validate({version:1,entries},validSave);
}
export function inspect(storage) {
  const state=storage.getItem(MARK);
  if (state==='imported' || state==='new') return 'active';
  if (state?.startsWith('pending:')) return 'pending';
  return storage.length===0?'empty':'existing';
}
export function startFresh(storage) {
  if (inspect(storage)!=='empty') throw Error('existing');
  storage.setItem(MARK,'new');
  requireValid(storage.getItem(MARK)==='new');
}
// Caller holds the same exclusive Web Lock used to choose a new game.
// The pending marker enables a crash retry only for exactly the same snapshot.
export async function install(storage, packet, validSave, confirmCurrent) {
  const serialized=JSON.stringify(validate(packet, validSave));
  const entries=JSON.parse(serialized).entries;
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized));
  const pending='pending:'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  const check=()=>{
    if (storage.length===0) return;
    if (storage.getItem(MARK)!==pending) throw Error('existing');
    for (let i=0;i<storage.length;i++) {
      const key=storage.key(i);
      if (key!==MARK && (!Object.hasOwn(entries,key)||storage.getItem(key)!==entries[key])) throw Error('existing');
    }
  };
  check();
  if (!(await confirmCurrent())) throw Error('changed');
  check();
  const fresh=storage.length===0, inserted=[];
  try {
    if (fresh) storage.setItem(MARK,pending);
    requireValid(storage.getItem(MARK)===pending);
    for (const [key,value] of Object.entries(entries)) {
      if (storage.getItem(key)===null) {
        storage.setItem(key,value);
        inserted.push(key);
      }
      requireValid(storage.getItem(key)===value);
    }
    check();
    requireValid(storage.length===Object.keys(entries).length+1);
    storage.setItem(MARK,'imported');
    requireValid(storage.getItem(MARK)==='imported');
  } catch (error) {
    // Never delete any pre-existing or concurrently changed entry.
    if (storage.getItem(MARK)===pending) {
      for (const key of inserted.reverse()) {
        if (storage.getItem(key)===entries[key]) storage.removeItem(key);
      }
      if (fresh && storage.length===1) storage.removeItem(MARK);
    }
    throw error;
  }
}
