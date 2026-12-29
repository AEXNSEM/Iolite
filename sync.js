import { firebaseConfig } from './firebase-config.js';
const V = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-';

async function start() {
  if (firebaseConfig.apiKey.startsWith('PASTE')) return;
  const [{ initializeApp }, A, F] = await Promise.all([import(V + 'app.js'), import(V + 'auth.js'), import(V + 'firestore.js')]);
  const app = initializeApp(firebaseConfig), auth = A.getAuth(app), db = F.getFirestore(app);
  const btn = document.createElement('button');
  btn.className = 'px-3 py-2 rounded-xl border border-borderSubtle bg-bgCard text-sm text-slate-200';
  btn.id = 'auth-btn'; btn.textContent = 'Sign in';
  document.getElementById('open-upload-btn').before(btn);
  btn.onclick = () => auth.currentUser ? A.signOut(auth).then(() => location.reload())
    : A.signInWithPopup(auth, new A.GoogleAuthProvider()).catch(() => showToast('Sign-in failed. Open the link in Safari or Chrome and try again.', 'error'));

  window.ioliteAuth = { signIn: () => A.signInWithPopup(auth, new A.GoogleAuthProvider()).catch(() => showToast('Sign-in failed. Open the link in Safari or Chrome and try again.', 'error')), signOut: () => A.signOut(auth).then(() => location.reload()) };

  let uid = null, ready = false, timer, chain = Promise.resolve(), sent = {}; const big = new Set((() => { try { return JSON.parse(localStorage.getItem('ptq_big') || '[]'); } catch (e) { return []; } })());
  const ref = (...p) => F.doc(db, 'users', uid, ...p);
  const stamp = () => +localStorage.getItem('ptq_at') || 0;
  let last = JSON.stringify(state);
  const localSave = saveState;   const pj = {}, snap = st => { for (const id in state.progress) { const { t, ...r } = state.progress[id], j = JSON.stringify(r); if (pj[id] !== j) { if (st) state.progress[id].t = Date.now(); pj[id] = j; } } };   snap(false);
  saveState = () => {
    snap(true); localSave();
    const now = JSON.stringify(state);
    if (now === last) return;
    last = now; localStorage.setItem('ptq_at', Date.now());
    if (ready) { dispatchEvent(new CustomEvent('iolite-sync-start')); clearTimeout(timer); timer = setTimeout(() => chain = chain.then(push), 1500); }
  };
  const topicState = () => ({ topics: state.topics || [], tagged: state.tagged || {}, topicsAt: +state.topicsAt || 0 });
  const parseTopics = d => { try { return { at: +(d && d.topicsAt) || 0, topics: JSON.parse((d && d.topics) || '[]') || [], tagged: JSON.parse((d && d.tagged) || '{}') || {} }; } catch (e) { return { at: 0, topics: [], tagged: {} }; } };
  const topicsTooBig = (t, g) => new Blob([JSON.stringify(t || []), JSON.stringify(g || {})]).size > 900000;
  async function syncTopics() {
    const localAt = +state.topicsAt || 0; let remote = null;
    try { const d = await F.getDocFromServer(ref('meta', 'topics')); remote = d.exists() ? parseTopics(d.data()) : null; } catch (e) { return; }
    if (remote && remote.at > localAt) { state.topics = remote.topics; state.tagged = remote.tagged; state.topicsAt = remote.at; }
    else if (localAt > (remote ? remote.at : 0)) {
      const t = state.topics || [], g = state.tagged || {};
      if (topicsTooBig(t, g)) { showToast('Topics are too large to sync. They stay on this device.', 'error'); return; }
      try { await F.setDoc(ref('meta', 'topics'), { topicsAt: localAt, topics: JSON.stringify(t), tagged: JSON.stringify(g) }); } catch (e) {}
    }
  }
  async function push() {     dispatchEvent(new CustomEvent('iolite-sync-start'));
    try {
      const at = stamp() || Date.now(), real = state.decks.filter(d => !d.combo), combo = new Set(state.decks.filter(d => d.combo).map(d => d.id));       for (const d of real) {
        const json = JSON.stringify(d);
        const key = String(d.id); if (json.length > 225000 && new Blob([json]).size > 900000) { if (!big.has(key)) showToast('"' + (d.name || 'A deck') + '" is too large to sync (over 900 KB). It stays on this device.', 'warn'); big.add(key); continue; } big.delete(key); if (sent[d.id] !== json) { await F.setDoc(ref('decks', String(d.id)), { json }); sent[d.id] = json; }
      }
      localStorage.setItem('ptq_big', JSON.stringify([...big])); const prog = {}; for (const id in state.progress) if (!combo.has(id) && !big.has(id)) prog[id] = state.progress[id];       const pjs = JSON.stringify(prog); if (pjs.length > 225000 && new Blob([pjs]).size > 900000) { showToast('Your progress is too large to sync. It stays on this device.', 'error'); dispatchEvent(new CustomEvent('iolite-sync-error')); return; } await F.setDoc(ref('meta', 'state'), { at, ids: real.filter(d => !big.has(String(d.id))).map(d => String(d.id)), active: state.activeDeckId, progress: pjs });
      const beforeTopicsAt = +state.topicsAt || 0; await syncTopics(); if ((+state.topicsAt || 0) !== beforeTopicsAt) { last = JSON.stringify(state); localStorage.setItem(STORAGE_KEY, last); }
      if (!stamp()) localStorage.setItem('ptq_at', at);       localStorage.setItem('ptq_base', at);
      localStorage.setItem('ptq_uid', uid);
      localStorage.setItem('ptq_synced_at', Date.now()); dispatchEvent(new CustomEvent('iolite-sync'));
    } catch (e) { dispatchEvent(new CustomEvent('iolite-sync-error')); showToast('Sync failed. Your work is still saved on this device.', 'error'); }
  }
  const running = (id, rem) => { const a = state.progress[id]; return !!(a && a.exam && !a.exam.done && !(rem && rem.exam && rem.exam.id === a.exam.id && rem.exam.done)); };
  async function merge(m, soft) {     const rd = [];     for (const id of m.ids) {       const s = await F.getDocFromServer(ref('decks', id));       if (!s.exists()) throw new Error('Missing deck');       const dk = JSON.parse(s.data().json); if (!dk.combo) rd.push(dk);     }     const gr = d => d.questions.filter(q => q.answer).length, loc = new Map(state.decks.map(d => [String(d.id), d]));     const decks = rd.map(r => { const l = loc.get(String(r.id)); return l && gr(l) > gr(r) ? l : r; });     state.decks.forEach(d => { if (!decks.some(x => String(x.id) === String(d.id))) decks.push(d); });     const rp = JSON.parse(m.progress), lp = state.progress, prog = {};     new Set([...Object.keys(rp), ...Object.keys(lp)]).forEach(id => { const a = lp[id], b = rp[id]; prog[id] = !b || running(id, b) ? a : !a ? b : (a.t || 0) >= (b.t || 0) ? a : b; });     state = { decks, activeDeckId: state.activeDeckId, progress: prog, ...topicState() }; if (window.ensureUids) ensureUids(true); if (window.uidRestore) uidRestore();     if (!decks.some(d => d.id === state.activeDeckId)) state.activeDeckId = m.active;     snap(false); await syncTopics(); last = JSON.stringify(state);     localStorage.setItem(STORAGE_KEY, last); localStorage.setItem('ptq_at', Date.now());     renderAll(); if (!soft) showHome(true); applySettings();     await push();   }   async function pull(soft) {
    const meta = await F.getDocFromServer(ref('meta', 'state'));
    if (!meta.exists()) return push();
    const m = meta.data(), first = localStorage.getItem('ptq_uid') !== uid;
    if (!first && m.at === stamp()) { localStorage.setItem('ptq_base', m.at); const beforeTopicsAt = +state.topicsAt || 0; await syncTopics(); if ((+state.topicsAt || 0) !== beforeTopicsAt) { last = JSON.stringify(state); localStorage.setItem(STORAGE_KEY, last); } localStorage.setItem('ptq_synced_at', Date.now()); dispatchEvent(new CustomEvent('iolite-sync')); return; }     const base = +localStorage.getItem('ptq_base') || 0;     if (!first && stamp() !== base) return m.at === base ? push() : merge(m, soft);
    const decks = [];
    for (const id of m.ids) {
      const s = await F.getDocFromServer(ref('decks', id));
      if (!s.exists()) throw new Error('Missing deck');
      const dk = JSON.parse(s.data().json); if (!dk.combo) decks.push(dk);
    }
    if (first) state.decks.forEach(d => { if (!m.ids.includes(String(d.id))) decks.push(d); });
    const keep = {}, rp = JSON.parse(m.progress), held = {}; for (const id in state.progress) if (running(id, rp[id])) held[id] = state.progress[id]; const at = Object.keys(held).length ? state.activeDeckId : m.active; state.decks.forEach(d => { if ((d.combo || first || big.has(String(d.id))) && state.progress[d.id]) keep[d.id] = state.progress[d.id]; });     decks.push(...state.decks.filter(d => (d.combo || big.has(String(d.id))) && !decks.some(x => x.id === d.id)));     state = { decks, activeDeckId: decks.some(d => d.id === at) ? at : m.active, progress: Object.assign(keep, rp, held), ...topicState() }; if (window.ensureUids) ensureUids(true); if (window.uidRestore) uidRestore(); snap(false); await syncTopics();
    last = JSON.stringify(state);
    localStorage.setItem(STORAGE_KEY, last); localStorage.setItem('ptq_at', m.at); localStorage.setItem('ptq_base', m.at); localStorage.setItem('ptq_uid', uid);
    renderAll(); if (!soft) showHome(true); applySettings(); localStorage.setItem('ptq_synced_at', Date.now()); dispatchEvent(new CustomEvent('iolite-sync'));
    if (first) await push();
  }
  window.ioliteAuth.syncNow = async () => {     if (!uid) throw new Error('Sign in first to sync.');     dispatchEvent(new CustomEvent('iolite-sync-start'));     const p = chain.then(() => pull(true)); chain = p.catch(() => {}); try { await p; ready = true; } catch (e) { dispatchEvent(new CustomEvent('iolite-sync-error')); showToast('Sync failed. Your work is still saved on this device.', 'error'); throw Object.assign(e, { quiet: true }); }     if (window.ioliteSyncError) throw Object.assign(new Error('Sync failed'), { quiet: true });   };   let lastAuto = 0;   const autoPull = force => {     if (!uid || document.hidden || (!force && Date.now() - lastAuto < 30000)) return;     lastAuto = Date.now();     chain = chain.then(async () => {       dispatchEvent(new CustomEvent('iolite-sync-start'));       try { await pull(true); ready = true; } catch (e) { dispatchEvent(new CustomEvent('iolite-sync-error')); }     }).catch(() => {});   };   document.addEventListener('visibilitychange', () => autoPull()); addEventListener('online', () => autoPull(true)); addEventListener('offline', () => dispatchEvent(new CustomEvent('iolite-sync-error')));   A.onAuthStateChanged(auth, async user => {
    window.ioliteUser = user || null; dispatchEvent(new CustomEvent('iolite-auth'));
    uid = user?.uid; ready = false; sent = {};
    btn.textContent = user ? 'Sign out' : 'Sign in';
    if (!user) return;
    dispatchEvent(new CustomEvent('iolite-sync-start'));     try { await pull(); ready = true; lastAuto = Date.now(); } catch (e) { dispatchEvent(new CustomEvent('iolite-sync-error')); showToast('Could not load your account. It will retry when you return to this tab.', 'error'); }
  });
}
if (document.readyState === 'complete') start(); else addEventListener('load', start);
