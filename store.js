window.ioTitle=n=>String(n||'').replace(/(\s*\(\d+\))?_\d{6}_\d{6}(?=\.\w+$|$)/,'');
/* Iolite on-device library (IndexedDB). Loaded by index.html before sync.js; exposes window.ioliteStore.
   Nothing here is synced. Records are keyed by content hash, so the same file picked on another device re-links to the same record.
   Stores:
   files: { hash, name, kind, size, bytes, noBlob, course, srcUrl, aliases, added, pages, parts: [{ n, from, to, digest, st }] }   metadata + digests
          srcUrl = optional https link to the original (Drive, OneDrive, Dropbox, school site); aliases = other hashes of the same file (re-saved or re-exported copies)
   blobs: { hash, blob }
   text:  { hash, pages: [string] }   raw text, one string per slide/page
   imgs:  { id, blob, size, file, slide, w, h, added }   id = 'i_' + first 16 hex of SHA-256 of the ORIGINAL image bytes (see imgId)
   chats: { id, title, created, updated, hashes: [], only, context, msgs: [{ role, text, show? }] }   local only, cap 50 newest */
(function () {
  'use strict';
  const DB = 'iolite_lib', VER = 2, MAX_FILE = 60 * 1024 * 1024, WARN = .75, HIGH = .9, FULL = .97;
  let dbp = null, told = 0, persisted = false;
  const urls = new Map();
  const nope = () => new Error('Library storage is unavailable in this browser.');
  const fail = e => e && e.name === 'QuotaExceededError' ? new Error('Device storage is full. Remove files you no longer need.') : (e || nope());
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(nope());
      let r; try { r = indexedDB.open(DB, VER); } catch (e) { return rej(nope()); }
      r.onupgradeneeded = () => { const d = r.result; [['files','hash'],['blobs','hash'],['text','hash'],['imgs','id'],['chats','id']].forEach(([n, k]) => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: k }); }); };
      r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; res(d); };
      r.onerror = () => rej(nope());
      r.onblocked = () => rej(new Error('Close other Iolite tabs, then try again.'));
    });
    dbp.catch(() => { dbp = null; });
    return dbp;
  }
  const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(fail(r.error)); });
  const tx = (names, mode, fn) => open().then(d => new Promise((res, rej) => {
    const t = d.transaction(names, mode); let out;
    t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(fail(t.error));
    out = fn(t);
  }));
  const one = (store, key) => open().then(d => rq(d.transaction(store).objectStore(store).get(key)));

  async function hash(x) {
    if (!(window.crypto && crypto.subtle)) throw new Error('Hashing needs a secure (https) page.');
    const b = x instanceof ArrayBuffer ? x : x.arrayBuffer ? await x.arrayBuffer() : x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  const imgId = async bytes => 'i_' + (await hash(bytes)).slice(0, 16);

  async function est() { try { const e = await navigator.storage.estimate(); return { used: e.usage || 0, quota: e.quota || 0 }; } catch (e) { return { used: 0, quota: 0 }; } }
  async function usage() {
    const { used, quota } = await est(); let own = 0;
    await open().then(d => new Promise(res => {
      const t = d.transaction(['files', 'imgs'], 'readonly');
      ['files', 'imgs'].forEach(n => { t.objectStore(n).openCursor().onsuccess = e => { const c = e.target.result; if (c) { own += c.value.bytes || c.value.size || 0; c.continue(); } }; });
      t.oncomplete = t.onerror = t.onabort = () => res();
    }));
    return { own, used, quota, pct: quota ? used / quota : 0 };
  }
  async function usageDetail() {
    const { used, quota } = await est();
    const [files, images] = await Promise.all([
      open().then(d => rq(d.transaction('files').objectStore('files').getAll())),
      open().then(d => rq(d.transaction('imgs').objectStore('imgs').getAll()))
    ]);
    return {
      originals: files.reduce((n, f) => n + (f.size || 0), 0),
      text: files.reduce((n, f) => n + ((f.bytes || 0) - (f.noBlob ? 0 : (f.size || 0))), 0),
      imgs: images.reduce((n, i) => n + (i.bytes || i.size || 0), 0),
      used, quota
    };
  }
  async function level(extra) {
    const u = await usage(), p = u.quota ? (u.used + (extra || 0)) / u.quota : 0;
    u.pct = p; u.level = p >= FULL ? 'full' : p >= HIGH ? 'high' : p >= WARN ? 'warn' : 'ok'; return u;
  }
  const canStore = async bytes => (await level(bytes)).level !== 'full';
  async function note() {
    try {
      const u = await level(), n = { ok: 0, warn: 1, high: 2, full: 3 }[u.level];
      if (n > told && typeof showToast === 'function') showToast('Library storage is ' + Math.round(u.pct * 100) + '% full. Remove files you no longer need.', n > 1 ? 'error' : 'warn');
      told = n;
    } catch (e) {}
  }
  function persist() { if (persisted || !(navigator.storage && navigator.storage.persist)) return; persisted = true; navigator.storage.persist().catch(() => {}); }

  const normRole = r => r === 'exam' ? 'exam' : 'notes';
  const tBytes = pages => (pages || []).reduce((a, s) => a + String(s).length * 2, 0);
  async function putFile(meta, blob, pages) {
    if (!meta || !meta.hash) throw new Error('Missing file hash.');
    if (blob && blob.size > MAX_FILE) throw new Error('That file is over ' + (MAX_FILE >> 20) + ' MB.');
    const m = Object.assign({ name: '', kind: '', role: 'notes', course: '', srcUrl: '', aliases: [], added: Date.now(), pages: 0, parts: [] }, meta);
    m.role = normRole(m.role);
    m.size = blob ? blob.size : (meta.size || 0); m.bytes = (blob ? blob.size : 0) + tBytes(pages);
    await tx(['files', 'blobs', 'text'], 'readwrite', t => {
      t.objectStore('files').put(m);
      if (blob) t.objectStore('blobs').put({ hash: m.hash, blob });
      if (pages) t.objectStore('text').put({ hash: m.hash, pages });
    });
    persist(); note(); return m;
  }
  const patchFile = (hash, fn) => open().then(d => new Promise((res, rej) => {
    const t = d.transaction('files', 'readwrite'), s = t.objectStore('files'); let out = null;
    s.get(hash).onsuccess = e => { const m = e.target.result; if (!m) return; const before = m.role; fn(m); const role = normRole(m.role); if (before !== role && !(before == null && role === 'notes')) m.roleAt = Date.now(); m.role = role; s.put(m); out = m; };
    t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(fail(t.error));
  }));
  const getFile = h => one('files', h).then(r => { if (r) r.role = normRole(r.role); return r || null; });
  async function slimFile(h) {
    return open().then(d => new Promise((res, rej) => {
      const t = d.transaction(['files', 'blobs'], 'readwrite'), s = t.objectStore('files'); let out = null;
      t.objectStore('blobs').delete(h);
      s.get(h).onsuccess = e => {
        const m = e.target.result; if (!m) return;
        if (!m.noBlob) { m.noBlob = true; m.bytes = Math.max(0, (m.bytes || 0) - (m.size || 0)); }
        s.put(m); out = m;
      };
      t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(fail(t.error));
    }));
  }
  async function restoreBlob(h, blob) {
    if (!blob) throw new Error('Missing file blob.');
    return open().then(d => new Promise((res, rej) => {
      const t = d.transaction(['files', 'blobs'], 'readwrite'), s = t.objectStore('files'); let out = null;
      s.get(h).onsuccess = e => {
        const m = e.target.result; if (!m) return;
        if (m.noBlob) { m.noBlob = false; m.bytes = (m.bytes || 0) + (m.size || 0); }
        t.objectStore('blobs').put({ hash: h, blob }); s.put(m); out = m;
      };
      t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(fail(t.error));
    }));
  }
  const listChats = () => open().then(d => rq(d.transaction('chats').objectStore('chats').getAll())).then(a => a.sort((x, y) => (y.updated || 0) - (x.updated || 0)));
  const getChat = id => one('chats', id).then(r => r || null);
  const putChat = chat => tx(['chats'], 'readwrite', t => {
    const s = t.objectStore('chats'); s.put(chat);
    s.getAll().onsuccess = e => { const a = (e.target.result || []).slice().sort((x, y) => (y.updated || 0) - (x.updated || 0)); a.slice(50).forEach(c => { if (c.id !== chat.id) s.delete(c.id); }); };
    return chat;
  });
  const delChat = id => tx(['chats'], 'readwrite', t => { t.objectStore('chats').delete(id); });
  const getText = h => one('text', h).then(r => r ? r.pages : null);
  const getBlob = h => one('blobs', h).then(r => r ? r.blob : null);
  const listFiles = course => open().then(d => rq(d.transaction('files').objectStore('files').getAll())).then(a => a.map(f => (f.role = normRole(f.role), f)).filter(f => course == null || f.course === course).sort((x, y) => y.added - x.added));
  async function delFile(hash, keepImgs) {
    await tx(['files', 'blobs', 'text', 'imgs'], 'readwrite', t => {
      ['files', 'blobs', 'text'].forEach(n => t.objectStore(n).delete(hash));
      if (!keepImgs) t.objectStore('imgs').openCursor().onsuccess = e => { const c = e.target.result; if (c) { if (c.value.file === hash) { drop(c.value.id); c.delete(); } c.continue(); } };
    });
  }

  // Re-link helpers: exact hash (or a known alias) first; then same normalized name + same page count as a "same file?" suggestion.
  const norm = s => String(s || '').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const findByHash = async h => (await getFile(h)) || (await listFiles()).find(f => (f.aliases || []).includes(h)) || null;
  const findSimilar = async (name, pages) => (await listFiles()).find(f => f.pages === pages && norm(f.name) === norm(name)) || null;
  const addAlias = (hash, alias) => patchFile(hash, m => { m.aliases = m.aliases || []; if (alias !== hash && !m.aliases.includes(alias)) m.aliases.push(alias); });
  const setSrc = (hash, url) => patchFile(hash, m => { m.srcUrl = /^https?:\/\//i.test(String(url || '').trim()) ? String(url).trim() : ''; });
  const setRole = (hash, role) => patchFile(hash, m => { m.role = role === 'exam' ? 'exam' : 'notes'; });

  function drop(id) { const u = urls.get(id); if (u) { URL.revokeObjectURL(u); urls.delete(id); } }
  async function putImg(id, blob, meta) {
    if (!id || !blob) throw new Error('Missing image.'); meta = meta || {};
    await tx(['imgs'], 'readwrite', t => t.objectStore('imgs').put({ id, blob, size: blob.size, file: meta.file || null, slide: meta.slide || 0, w: meta.w || 0, h: meta.h || 0, added: Date.now() }));
    drop(id); persist(); note(); return id;
  }
  const getImg = id => id ? one('imgs', id).then(r => r || null).catch(() => null) : Promise.resolve(null);
  const hasImg = id => getImg(id).then(r => !!r);
  async function imgURL(id) {
    if (urls.has(id)) { const u = urls.get(id); urls.delete(id); urls.set(id, u); return u; }
    const r = await getImg(id); if (!r) return null;
    const u = URL.createObjectURL(r.blob); urls.set(id, u);
    if (urls.size > 80) drop(urls.keys().next().value);
    return u;
  }
  const delImg = async id => { await tx(['imgs'], 'readwrite', t => t.objectStore('imgs').delete(id)); drop(id); };

  async function selfTest() {
    const h = await hash(new TextEncoder().encode('iolite-selftest-' + Date.now()).buffer), id = 'i_' + h.slice(0, 16);
    await putFile({ hash: h, name: 'selftest.txt', kind: 'txt', course: '_test', pages: 1 }, new Blob(['hello']), ['hello']);
    await addAlias(h, 'alias-test'); await setSrc(h, 'https://example.com/x'); await setSrc(h + 'x', 'javascript:alert(1)');
    const f = await getFile(h), t = await getText(h), b = await getBlob(h), viaAlias = await findByHash('alias-test'), sim = await findSimilar('SelfTest (1).TXT', 1);
    await putImg(id, new Blob(['x'], { type: 'image/png' }), { file: h });
    const u = await imgURL(id);
    await delFile(h);
    const gone = !(await getFile(h)) && !(await hasImg(id));
    return { ok: !!(f && f.srcUrl === 'https://example.com/x' && f.aliases[0] === 'alias-test' && viaAlias && viaAlias.hash === h && sim && sim.hash === h && t && t[0] === 'hello' && b && b.size === 5 && u && gone), usage: await usage() };
  }

  window.ioliteStore = { MAX_FILE, hash, imgId, usage, usageDetail, level, canStore, putFile, patchFile, getFile, slimFile, restoreBlob, listFiles, listChats, getChat, putChat, delChat, getText, getBlob, delFile, findByHash, findSimilar, addAlias, setSrc, setRole, putImg, getImg, hasImg, imgURL, delImg, selfTest };
})();
