/* Iolite library sync: copies library metadata, summaries and extracted text to Firestore.
   Originals, images and aliases never leave the device.
   Public API: window.ioliteLibSync = { syncNow, remove, status }. */

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const CHUNK_BYTES = 600000;
const FILE_TEXT_MAX = 6 * 1024 * 1024;
const PULL_GAP = 10 * 60 * 1000;
const COL = 'lib', SUB = 't', VER = 1;
const LS_TOMB = 'iolite_lib_tomb', LS_UPD = 'iolite_lib_remote_upd', LS_BYTES = 'iolite_lib_cloud_bytes';
// Worker address from `wrangler deploy`, no trailing slash. Empty = original-file sync off.
const FILES_URL = 'https://iolite-files.nigreseyervin38.workers.dev';
const LS_OWN = 'iolite_lib_owner', LS_ORIG = 'iolite_lib_orig';
const TE = new TextEncoder(), TD = new TextDecoder();
const bsz = s => TE.encode(s).length;

function cutBytes(s, max) {
  const buf = TE.encode(s);
  if (buf.length <= max) return s;
  let end = max;
  while (end > 0 && (buf[end] & 0xC0) === 0x80) end--;
  return TD.decode(buf.slice(0, end));
}

function chunkPages(pages, maxBytes) {
  const cap = Number(maxBytes) > 0 ? Number(maxBytes) : CHUNK_BYTES;
  const list = Array.isArray(pages) ? pages.map(p => String(p == null ? '' : p)) : [];
  if (bsz(JSON.stringify(list)) > FILE_TEXT_MAX) return { skip: true };
  const chunks = [];
  let cur = [], from = 1;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (bsz(JSON.stringify([p])) > cap) {
      if (cur.length) { chunks.push({ from, pages: cur }); cur = []; }
      chunks.push({ from: i + 1, pages: [cutBytes(p, cap)], truncated: true });
      from = i + 2;
      continue;
    }
    const next = cur.concat([p]);
    if (cur.length && bsz(JSON.stringify(next)) > cap) { chunks.push({ from, pages: cur }); cur = [p]; from = i + 1; }
    else cur = next;
  }
  if (cur.length) chunks.push({ from, pages: cur });
  return { chunks, truncated: chunks.some(c => c.truncated === true) };
}

function mergeParts(local, remote) {
  const a = Array.isArray(local) ? local : [], b = Array.isArray(remote) ? remote : [];
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const l = a[i], r = b[i];
    if (!l) { out.push(r); continue; }
    if (!r) { out.push(l); continue; }
    const ld = l.st === 'done', rd = r.st === 'done';
    if (ld && rd) out.push(Number(r.at) > Number(l.at) ? r : l);
    else if (ld) out.push(l);
    else if (rd) out.push(r);
    else out.push(l);
  }
  return out;
}

function decide(local, remote) {
  if (!remote) return 'push';
  if (!local) return 'pull';
  if ((Number(local.upd) || 0) > (Number(remote.upd) || 0)) return 'push';
  if ((Number(remote.upd) || 0) > (Number(local.upd) || 0)) return 'pull';
  return 'none';
}

export const _t = { chunkPages, mergeParts, decide };

function start() {
  const S = () => window.ioliteStore;
  const uidOf = () => (window.ioliteUser && window.ioliteUser.uid) || null;
  const readJ = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  const writeJ = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const clone = v => { try { return JSON.parse(JSON.stringify(v == null ? null : v)); } catch (e) { return null; } };
  const mb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : Math.max(0, Math.round(n)) + ' B';
  const sameJ = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
  const updOf = f => Math.max(Number(f.added) || 0, Number(f.roleAt) || 0, ...(Array.isArray(f.parts) ? f.parts : []).map(p => Number((p && p.at) || 0)));
  const isQuota = e => /full|quota/i.test((e && e.message) || '');
  const mine = uid => { try { const o = localStorage.getItem(LS_OWN); if (!o) localStorage.setItem(LS_OWN, uid); return !o || o === uid; } catch (e) { return true; } };
  const forget = h => { const o = readJ(LS_ORIG, {}); delete o[h]; writeJ(LS_ORIG, o); };
  const api = async (method, h, body) => fetch(FILES_URL + '/f/' + h, { method, body, headers: { Authorization: 'Bearer ' + await window.ioliteUser.getIdToken() } });
  const tried = new Set();
  let backing = false;
  async function backup(F, uid) {
    if (!FILES_URL || backing) return '';
    backing = true;
    try {
      for (const f of await S().listFiles()) {
        const h = f && f.hash;
        if (!h || f.noBlob || tried.has(h) || readJ(LS_ORIG, {})[h] || !(h in readJ(LS_UPD, {}))) continue;
        const d = await F.getDoc(docOf(F, uid, h));
        if (!d.exists() || d.data().del) continue;
        const blob = await S().getBlob(h);
        if (!blob || (await S().hash(blob)) !== h) continue;
        tried.add(h);
        const r = await api('PUT', h, blob);
        if (r.status === 200 || r.status === 201) { const o = readJ(LS_ORIG, {}); o[h] = 1; writeJ(LS_ORIG, o); }
        else if (r.status === 507) return 'Cloud file space is full.';
        else if (r.status === 429) return 'Upload limit reached. Try again later.';
      }
      return '';
    } catch (e) { return 'Some files were not uploaded.'; }
    finally { backing = false; }
  }

  let state = 'idle', msg = 'Cloud library: sign in to sync', busy = false, lastRun = 0, db = null, fnsP = null;

  const setStatus = (s, m) => {
    state = s;
    if (typeof m === 'string') msg = m;
    try { window.dispatchEvent(new CustomEvent('iolite-lib-sync-status', { detail: { state, msg, at: Date.now() } })); } catch (e) {}
  };

  const sdk = () => {
    if (fnsP) return fnsP;
    fnsP = Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-firestore.js')]).then(([A, F]) => {
      db = F.getFirestore(A.getApp());
      return { collection: F.collection, doc: F.doc, setDoc: F.setDoc, getDoc: F.getDoc, getDocs: F.getDocs, deleteDoc: F.deleteDoc, writeBatch: F.writeBatch };
    });
    fnsP.catch(() => { fnsP = null; });
    return fnsP;
  };

  const docOf = (F, uid, h) => F.doc(db, 'users', uid, COL, h);
  const chunkOf = (F, uid, h, n) => F.doc(db, 'users', uid, COL, h, SUB, String(n));
  const colOf = (F, uid) => F.collection(db, 'users', uid, COL);

  const addTomb = h => { const t = readJ(LS_TOMB, []); if (t.indexOf(h) < 0) t.push(h); writeJ(LS_TOMB, t); };
  const dropTomb = h => writeJ(LS_TOMB, readJ(LS_TOMB, []).filter(x => x !== h));

  async function delCloud(F, uid, h) {
    if (FILES_URL) { const r = await api('DELETE', h); if (!r.ok) throw new Error('File delete failed'); }
    const cs = await F.getDocs(F.collection(db, 'users', uid, COL, h, SUB));
    const refs = [];
    cs.forEach(d => refs.push(d.ref));
    for (const r of refs) await F.deleteDoc(r);
    await F.setDoc(docOf(F, uid, h), { del: Date.now() });
    forget(h);
  }

  async function pushFile(F, uid, f, remoteMeta) {
    const pages = (await S().getText(f.hash)) || [];
    const ch = chunkPages(pages);
    if (ch.skip) return { bytes: 0, skipped: true };
    const n = ch.chunks.length, old = Math.max(0, Number(remoteMeta && remoteMeta.nChunks) || 0);
    const b = F.writeBatch(db);
    let bytes = 0;
    for (let i = 0; i < n; i++) {
      b.set(chunkOf(F, uid, f.hash, i + 1), { from: ch.chunks[i].from, pages: ch.chunks[i].pages });
      bytes += bsz(JSON.stringify(ch.chunks[i].pages));
    }
    for (let i = n; i < old; i++) b.delete(chunkOf(F, uid, f.hash, i + 1));
    if (n || old) await b.commit();
    await F.setDoc(docOf(F, uid, f.hash), {
      name: String(f.name || 'Library file'), kind: String(f.kind || 'txt'), role: f.role === 'exam' ? 'exam' : 'notes', course: String(f.course || ''),
      pages: Number(f.pages) || 0, srcUrl: String(f.srcUrl || ''), scan: clone(f.scan), pageNotes: clone(f.pageNotes) || {},
      parts: clone(f.parts) || [], size: Number(f.size) || 0, added: Number(f.added) || 0, upd: updOf(f),
      nChunks: n, truncated: ch.truncated === true, v: VER
    });
    return { bytes, skipped: false };
  }

  async function pullFile(F, uid, h, meta) {
    const cap = Number(meta && meta.nChunks) || 0;
    const cs = await F.getDocs(F.collection(db, 'users', uid, COL, h, SUB));
    const rows = [];
    cs.forEach(d => { const i = Number(d.id) || 0; if (i && (!cap || i <= cap)) rows.push([i, d.data() || {}]); });
    rows.sort((a, b) => a[0] - b[0]);
    const pages = [];
    let bytes = 0;
    rows.forEach(([, v]) => { if (Array.isArray(v.pages)) { pages.push(...v.pages.map(p => String(p == null ? '' : p))); bytes += bsz(JSON.stringify(v.pages)); } });
    const S1 = S();
    const local = await S1.getFile(h);
    const parts = mergeParts(local ? local.parts : [], clone(meta.parts) || []);
    const role = meta.role === 'exam' ? 'exam' : 'notes';
    if (!local) {
      await S1.putFile({
        hash: h, name: String(meta.name || 'Library file'), kind: String(meta.kind || 'txt'), role,
        course: String(meta.course || ''), srcUrl: String(meta.srcUrl || ''), pages: Number(meta.pages) || pages.length,
        parts, scan: clone(meta.scan), pageNotes: clone(meta.pageNotes) || {}, added: Number(meta.added) || Date.now(),
        aliases: [], noBlob: true, size: Number(meta.size) || 0
      }, null, pages);
    } else if (!sameJ(parts, local.parts) || local.role !== role) {
      await S1.patchFile(h, m => { m.parts = parts; m.role = role; });
    }
    return bytes;
  }

  async function syncAll(opts) {
    const manual = !!(opts && opts.manual);
    if (busy) return;
    const uid = uidOf();
    if (!uid) { setStatus('signedout', 'Cloud library: sign in to sync'); return; }
    if (!mine(uid)) { setStatus('error', "This device's library is linked to another account."); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { setStatus('offline', 'Cloud library: offline. It will sync when you are back online.'); return; }
    if (!manual && lastRun && Date.now() - lastRun < PULL_GAP) return;
    busy = true;
    setStatus('syncing', 'Syncing library…');
    let bytes = Number(readJ(LS_BYTES, 0)) || 0, skipped = 0, stopped = '';
    try {
      const F = await sdk();
      const S1 = S();
      const map = readJ(LS_UPD, {});
      for (const h of readJ(LS_TOMB, []).slice()) {
        try { if (await S1.getFile(h)) { dropTomb(h); continue; } await delCloud(F, uid, h); dropTomb(h); } catch (e) {}
      }
      const snap = await F.getDocs(colOf(F, uid));
      const remote = new Map(), tomb = readJ(LS_TOMB, []);
      snap.forEach(d => { if (tomb.indexOf(d.id) < 0) remote.set(d.id, d.data() || {}); });
      const files = await S1.listFiles();
      for (const f of files) {
        if (!f || !f.hash) continue;
        let r = remote.get(f.hash) || null;
        if (r && r.del) {
          remote.delete(f.hash);
          if ((Number(f.added) || 0) <= r.del) { await S1.delFile(f.hash, true); forget(f.hash); continue; }
          r = null;
        }
        if (decide({ upd: updOf(f) }, r ? { upd: Number(r.upd) || 0 } : null) !== 'push') continue;
        const out = await pushFile(F, uid, f, r);
        remote.delete(f.hash);
        if (out.skipped) { skipped++; continue; }
        bytes += out.bytes;
        map[f.hash] = updOf(f);
        writeJ(LS_UPD, map);
      }
      for (const entry of remote) {
        const h = entry[0], meta = entry[1] || {};
        if (meta.del) continue;
        const local = files.find(x => x && x.hash === h) || null;
        if (local && decide({ upd: updOf(local) }, { upd: Number(meta.upd) || 0 }) !== 'pull') continue;
        try {
          bytes += await pullFile(F, uid, h, meta);
          map[h] = Number(meta.upd) || 0;
          writeJ(LS_UPD, map);
        } catch (e) {
          if (!isQuota(e)) throw e;
          stopped = 'Device storage is full. Library sync stopped.';
          break;
        }
      }
      writeJ(LS_BYTES, bytes);
      const full = await backup(F, uid);
      if (stopped || full) setStatus('error', stopped || full);
      else if (skipped) setStatus('idle', 'Cloud library: ' + skipped + ' file(s) too large to sync. ' + mb(bytes) + ' of text synced.');
      else setStatus('idle', 'Cloud library: synced. ' + mb(bytes) + ' of text.');
      try { if (typeof window.libRender === 'function') window.libRender(); } catch (e) {}
    } catch (e) {
      if (isQuota(e)) setStatus('error', 'Device storage is full. Library sync stopped.');
      else setStatus('error', 'Library sync failed: ' + String((e && e.message) || 'unknown error').slice(0, 120));
    } finally {
      busy = false;
      lastRun = Date.now();
    }
  }

  const check = (() => {
    let timer;
    return () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const uid = uidOf();
          if (!uid || !mine(uid) || busy || !window.ioliteStore) return;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
          const F = await sdk();
          const map = readJ(LS_UPD, {});
          let bytes = Number(readJ(LS_BYTES, 0)) || 0, moved = false;
          for (const f of await window.ioliteStore.listFiles()) {
            if (!f || !f.hash) continue;
            const u = updOf(f);
            if (!u || u <= (Number(map[f.hash]) || 0)) continue;
            const d = await F.getDoc(docOf(F, uid, f.hash));
            if (d.exists() && d.data().del >= (Number(f.added) || 0)) continue;
            const out = await pushFile(F, uid, f, null);
            if (out.skipped) continue;
            bytes += out.bytes;
            map[f.hash] = u;
            writeJ(LS_UPD, map);
            moved = true;
          }
          if (moved) { writeJ(LS_BYTES, bytes); setStatus('idle', 'Cloud library: synced. ' + mb(bytes) + ' of text.'); }
          const full = await backup(F, uid);
          if (full) setStatus('error', full);
        } catch (e) {}
      }, 3000);
    };
  })();

  function wire() {
    try {
      const r = window.libRender;
      if (typeof r === 'function' && r.__libsync !== true) {
        const w = function () { try { return r.apply(this, arguments); } finally { check(); } };
        w.__libsync = true;
        window.libRender = w;
      }
    } catch (e) {}
    try {
      if (window.ioliteDigest && typeof window.ioliteDigest.onChange === 'function') window.ioliteDigest.onChange(() => check());
    } catch (e) {}
  }

  window.ioliteLibSync = {
    syncNow: () => syncAll({ manual: true }),
    remove: async h => {
      try {
        if (!h) return;
        const uid = uidOf();
        if (uid && !mine(uid)) return;
        addTomb(h);
        if (!uid) return;
        const F = await sdk();
        await delCloud(F, uid, h);
        dropTomb(h);
      } catch (e) {}
    },
    fetchOriginal: async h => {
      if (!FILES_URL || !uidOf() || !navigator.onLine) return false;
      const f = await S().getFile(h);
      if (!f || !f.noBlob) return false;
      if (!(await S().canStore(f.size || 0))) throw new Error('Not enough device storage.');
      const r = await api('GET', h);
      if (!r.ok) return false;
      const blob = await r.blob();
      if ((await S().hash(blob)) !== h) throw new Error('Download was incomplete. Try again.');
      await S().restoreBlob(h, blob);
      try { await window.ioliteIngest.reimage(h); } catch (e) {}
      return true;
    },
    status: () => ({ state, msg, at: lastRun, bytes: Number(readJ(LS_BYTES, 0)) || 0 })
  };

  window.addEventListener('iolite-auth', () => {
    try { if (uidOf()) syncAll({}); else setStatus('signedout', 'Cloud library: sign in to sync'); } catch (e) {}
  });
  window.addEventListener('online', () => { try { syncAll({}); } catch (e) {} });
  window.addEventListener('iolite-lib-sync', () => { try { syncAll({}); } catch (e) {} });
  document.addEventListener('visibilitychange', () => { try { if (!document.hidden) syncAll({}); } catch (e) {} });
  document.addEventListener('DOMContentLoaded', () => {
    try {
      wire();
      if (uidOf()) syncAll({});
    } catch (e) {}
  }, { once: true });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  try { start(); } catch (e) {
    try { window.dispatchEvent(new CustomEvent('iolite-lib-sync-status', { detail: { state: 'error', msg: 'Library sync could not start.', at: Date.now() } })); } catch (e2) {}
  }
}
