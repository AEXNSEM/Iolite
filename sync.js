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

  let uid = null, ready = false, timer, chain = Promise.resolve(), sent = {};
  const ref = (...p) => F.doc(db, 'users', uid, ...p);
  const stamp = () => +localStorage.getItem('ptq_at') || 0;
  let last = JSON.stringify(state);
  const localSave = saveState;
  saveState = () => {
    localSave();
    const now = JSON.stringify(state);
    if (now === last) return;
    last = now; localStorage.setItem('ptq_at', Date.now());
    if (ready) { clearTimeout(timer); timer = setTimeout(() => chain = chain.then(push), 1500); }
  };
  async function push() {     dispatchEvent(new CustomEvent('iolite-sync-start'));
    try {
      for (const d of state.decks) {
        const json = JSON.stringify(d);
        if (sent[d.id] !== json) { await F.setDoc(ref('decks', String(d.id)), { json }); sent[d.id] = json; }
      }
      await F.setDoc(ref('meta', 'state'), { at: stamp() || Date.now(), ids: state.decks.map(d => String(d.id)), active: state.activeDeckId, progress: JSON.stringify(state.progress) });
      localStorage.setItem('ptq_uid', uid);
      localStorage.setItem('ptq_synced_at', Date.now()); dispatchEvent(new CustomEvent('iolite-sync'));
    } catch (e) { dispatchEvent(new CustomEvent('iolite-sync-error')); showToast('Sync failed. Your work is still saved on this device.', 'error'); }
  }
  async function pull(soft) {
    const meta = await F.getDocFromServer(ref('meta', 'state'));
    if (!meta.exists()) return push();
    const m = meta.data(), first = localStorage.getItem('ptq_uid') !== uid;
    if (!first && m.at === stamp()) { localStorage.setItem('ptq_synced_at', Date.now()); dispatchEvent(new CustomEvent('iolite-sync')); return; }     if (!first && m.at < stamp()) return push();
    const decks = [];
    for (const id of m.ids) {
      const s = await F.getDocFromServer(ref('decks', id));
      if (!s.exists()) throw new Error('Missing deck');
      decks.push(JSON.parse(s.data().json));
    }
    if (first) state.decks.forEach(d => { if (!m.ids.includes(String(d.id))) decks.push(d); });
    state = { decks, activeDeckId: m.active, progress: JSON.parse(m.progress) };
    last = JSON.stringify(state);
    localStorage.setItem(STORAGE_KEY, last); localStorage.setItem('ptq_at', m.at); localStorage.setItem('ptq_uid', uid);
    renderAll(); if (!soft) showHome(true); applySettings(); localStorage.setItem('ptq_synced_at', Date.now()); dispatchEvent(new CustomEvent('iolite-sync'));
    if (first) await push();
  }
  window.ioliteAuth.syncNow = async () => {     if (!uid || !ready) throw new Error(uid ? 'Still connecting. Try again in a moment.' : 'Sign in first to sync.');     dispatchEvent(new CustomEvent('iolite-sync-start'));     try { await pull(); } catch (e) { dispatchEvent(new CustomEvent('iolite-sync-error')); showToast('Sync failed. Your work is still saved on this device.', 'error'); throw Object.assign(e, { quiet: true }); }     if (window.ioliteSyncError) throw Object.assign(new Error('Sync failed'), { quiet: true });   };   let lastAuto = 0;   const autoPull = () => {     if (!uid || document.hidden || Date.now() - lastAuto < 30000) return;     lastAuto = Date.now();     chain = chain.then(async () => {       dispatchEvent(new CustomEvent('iolite-sync-start'));       try { await pull(true); ready = true; } catch (e) { dispatchEvent(new CustomEvent('iolite-sync-error')); }     }).catch(() => {});   };   document.addEventListener('visibilitychange', autoPull); addEventListener('online', autoPull);   A.onAuthStateChanged(auth, async user => {
    window.ioliteUser = user || null; dispatchEvent(new CustomEvent('iolite-auth'));
    uid = user?.uid; ready = false; sent = {};
    btn.textContent = user ? 'Sign out' : 'Sign in';
    if (!user) return;
    dispatchEvent(new CustomEvent('iolite-sync-start'));     try { await pull(); ready = true; } catch (e) { dispatchEvent(new CustomEvent('iolite-sync-error')); showToast('Could not load your account. It will retry when you return to this tab.', 'error'); }
  });
}
if (document.readyState === 'complete') start(); else addEventListener('load', start);
