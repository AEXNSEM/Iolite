/* Quiz sharing: .iolitequiz.json file (with question images) or a #q= link (no images). */
(function () {
  const TYPES = /^image\/(png|jpe?g|webp|gif)$/, MAX = 25 * 1024 * 1024;
  const isShare = f => /\.iolitequiz( ?\(\d+\))?\.json$/i.test(f.name);
  const str = v => (typeof v === 'string' ? v : '');
  const toData = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });

  async function share(id) {
    const d = state.decks.find(x => x.id === id); if (!d) return;
    const images = {}; let lost = 0;
    const questions = [];
    for (const q of d.questions) {
      const o = { id: q.id, question: q.question, options: q.options || [], answer: q.answer || '' };
      ['explanation', 'modelAnswer', 'marks'].forEach(k => { if (q[k]) o[k] = q[k]; });
      if (q.imgId) {
        const r = await ioliteStore.getImg(q.imgId);
        if (r && TYPES.test(r.blob.type)) { o.imgId = q.imgId; images[q.imgId] = images[q.imgId] || await toData(r.blob); } else lost++;
      }
      questions.push(o);
    }
    const name = (window.ioTitle ? ioTitle(d.name) : d.name) || 'Quiz';
    const data = JSON.stringify({ format: 'iolitequiz', v: 1, name, type: d.type || '', questions, images });
    if (data.length > MAX) { showToast('This quiz is too large to share. Remove some images.', 'warn'); return; }
    const fname = (name.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'Quiz') + '.iolitequiz.json';
    const file = new File([data], fname, { type: 'application/json' });
    if (lost) showToast(lost + ' image(s) are not on this device and were left out.', 'warn');
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = fname; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async function load(file) {
    if (file.size > MAX) throw new Error('File is too large.');
    return add(JSON.parse(await file.text()));
  }

  const sameKey = qs => JSON.stringify(qs.map(q => [q.question, (q.options || []).map(o => String(o).replace(/^[A-E][.)]\s*/, '')), q.answer || '', !!q.imgId]));
  const names = j => str(j.name).slice(0, 80) || 'Shared quiz';

  async function add(j) {
    if (!j || j.format !== 'iolitequiz' || j.v !== 1 || !Array.isArray(j.questions)) throw new Error('Not an Iolite quiz file.');
    const map = {};
    const questions = [];
    for (const q of j.questions) {
      if (!q || !str(q.question)) continue;
      const options = (Array.isArray(q.options) ? q.options : []).slice(0, 5).map((o, i) => /^[A-E]\. /.test(str(o)) ? o : 'ABCDE'[i] + '. ' + str(o));
      const o = { id: questions.length + 1, question: str(q.question), options, answer: /^[A-E]$/.test(q.answer) ? q.answer : '' };
      ['explanation', 'modelAnswer'].forEach(k => { if (str(q[k])) o[k] = q[k]; });
      if (Number(q.marks) > 0) o.marks = Number(q.marks);
      const src = str(q.imgId) && j.images && str(j.images[q.imgId]);
      if (src && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(src)) {
        if (!map[q.imgId]) {
          const blob = await (await fetch(src)).blob(), nid = await ioliteStore.imgId(await blob.arrayBuffer());
          await ioliteStore.putImg(nid, blob, { file: 'manual' });
          map[q.imgId] = nid;
        }
        o.imgId = map[q.imgId];
      }
      questions.push(o);
    }
    if (!questions.length) throw new Error('The file has no questions.');
    const key = sameKey(questions);
    const have = state.decks.find(d => !d.combo && !d.hidden && sameKey(d.questions) === key);
    if (have) { state.activeDeckId = have.id; saveState(); renderAll(); return { id: have.id, count: questions.length, dup: true }; }
    addNewDeck(names(j), questions, `Shared quiz (${questions.length} questions)`, j.type === 'theory' ? 'theory' : undefined);
    return { id: state.activeDeckId, count: questions.length };
  }
  const added = r => showToast(r.dup ? 'You already have this quiz.' : `Imported ${r.count} questions.`, r.dup ? 'info' : 'success');

  const LINK = /#q=([A-Za-z0-9_-]+)/, OUT_MAX = 8000, IN_MAX = 60000, RAW_MAX = 1024 * 1024;

  async function makeLink(d) {
    if (!window.CompressionStream) return '';
    const questions = d.questions.map(q => {
      const o = { question: q.question, options: q.options || [], answer: q.answer || '' };
      ['explanation', 'modelAnswer', 'marks'].forEach(k => { if (q[k]) o[k] = q[k]; });
      return o;
    });
    const text = JSON.stringify({ format: 'iolitequiz', v: 1, name: (window.ioTitle ? ioTitle(d.name) : d.name) || 'Quiz', type: d.type || '', questions });
    const bytes = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    let bin = ''; bytes.forEach(c => { bin += String.fromCharCode(c); });
    const url = location.origin + location.pathname + '#q=' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return url.length > OUT_MAX ? '' : url;
  }

  async function readLink(code) {
    if (!window.DecompressionStream) throw new Error('This browser cannot open quiz links. Ask for the quiz file instead.');
    try {
      if (!code || code.length > IN_MAX) throw 0;
      const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
      const rd = new Blob([Uint8Array.from(bin, c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const parts = []; let size = 0;
      for (let r; !(r = await rd.read()).done;) { size += r.value.length; if (size > RAW_MAX) { rd.cancel(); throw 0; } parts.push(r.value); }
      const j = JSON.parse(await new Blob(parts).text());
      if (!j || j.format !== 'iolitequiz' || j.v !== 1 || !Array.isArray(j.questions) || !j.questions.length) throw 0;
      delete j.images;
      return j;
    } catch (e) { throw new Error('This quiz link is incomplete or damaged. Ask for it again, or for the file.'); }
  }

  function dialog(title, note, buttons) {
    const old = document.getElementById('io-dlg'); if (old) old.remove();
    const el = document.createElement('div'); el.id = 'io-dlg'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
    const box = el.appendChild(document.createElement('div'));
    box.appendChild(document.createElement('b')).textContent = title;
    box.appendChild(document.createElement('span')).textContent = note;
    [...buttons, ['Cancel']].forEach(([label, run], i) => {
      const b = box.appendChild(document.createElement('button'));
      b.type = 'button'; b.className = i ? 'fl-b' : 'fl-b pri'; b.textContent = label;
      b.onclick = () => { el.remove(); if (run) run(); };
    });
    el.addEventListener('click', e => { if (e.target === el) el.remove(); });
    document.body.appendChild(el);
  }

  async function openLink(code) {
    let j;
    try { j = await readLink(code); } catch (e) { showToast(e.message, 'error'); return; }
    const n = j.questions.length;
    dialog('Import quiz?', `"${names(j)}", ${n} question${n === 1 ? '' : 's'}.`, [['Import', async () => {
      try {
        const r = await add(j); added(r); showHome(true);
        if (r.dup) return;
        // A cloud pull already in flight can replace the deck list; put the new deck back.
        const deck = state.decks.find(d => d.id === r.id), until = Date.now() + 15000;
        addEventListener('iolite-sync', () => { if (Date.now() < until && !state.decks.some(d => d.id === r.id)) { state.decks.unshift(deck); saveState(); renderAll(); } }, { once: true });
      } catch (e) { showToast(e.message, 'error'); }
    }]]);
  }

  async function sendLink(url, name) {
    if (navigator.share) { try { await navigator.share({ title: name, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); showToast('Link copied.', 'success'); }
    catch (e) { showToast('Could not copy the link. Send the file instead.', 'warn'); }
  }

  async function choose(id) {
    const d = state.decks.find(x => x.id === id); if (!d) return;
    const images = d.questions.some(q => q.imgId);
    const url = images ? '' : await makeLink(d);
    if (!url) { showToast(`${images ? 'This quiz has images' : 'This quiz is too long for a link'}, so it is shared as a file.`, 'info'); return share(id); }
    dialog('Share quiz', 'A link includes the answers. Your progress is not shared.', [['Send link', () => sendLink(url, d.name)], ['Send file', () => share(id)]]);
  }

  // Strip #q= before #nav-history reads or copies the URL.
  const take = () => {
    if (!location.hash.startsWith('#q=')) return null;
    const m = LINK.exec(location.hash);
    history.replaceState(history.state, '', location.pathname + location.search);
    return m ? m[1] : '';
  };
  const initial = take();
  if (initial !== null) addEventListener('load', () => openLink(initial));
  // Link pasted into an open tab: keep #nav-history from reading it as Back.
  addEventListener('popstate', e => {
    const code = take(); if (code === null) return;
    e.stopImmediatePropagation();
    addEventListener('popstate', () => openLink(code), { once: true });
    history.back();
  });

  ['parse-raw-btn', 'parse-theory-btn'].forEach(id => {
    const b = document.getElementById(id), old = b.onclick;
    b.onclick = e => {
      const box = document.getElementById('raw-paste-input'), m = LINK.exec(box.value);
      if (!m || box.value.length - m[0].length > 300) return old.call(b, e);
      box.value = ''; closeUploadModal(); openLink(m[1]);
    };
  });

  const stage = window.stageFiles;
  window.stageFiles = async function (files) {
    const all = [...files], shared = all.filter(isShare), rest = all.filter(f => !isShare(f));
    let ok = 0;
    for (const f of shared) {
      try { added(await load(f)); ok++; }
      catch (e) { showToast(f.name + ': ' + (e instanceof SyntaxError ? 'Not a valid quiz file.' : e.message), 'error'); }
    }
    if (rest.length) stage(rest); else if (ok) closeUploadModal();
  };

  document.getElementById('home-decks').addEventListener('click', e => {
    const b = e.target.closest('[data-share]'); if (!b) return;
    e.preventDefault(); e.stopPropagation(); choose(b.dataset.share);
  }, true);
})();
