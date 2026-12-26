/* Iolite: import quiz or slide photos, set answers, review, save. Load after the main scripts. */
(function () {
  'use strict';
  const L = 'ABCD';
  let items = [], box, busy = false;
  const make = (tag, props, kids) => { const n = Object.assign(document.createElement(tag), props || {}); (kids || []).forEach(k => n.append(k)); return n; };
  const btn = (text, fn, cls) => make('button', { type: 'button', className: cls || 'fl-b', textContent: text, onclick: fn });

  function part(file) {
    return new Promise((res, rej) => {
      const fail = () => rej(new Error('Could not read ' + file.name));
      const raw = () => { const r = new FileReader(); r.onload = () => res({ inline_data: { mime_type: file.type, data: String(r.result).split(',')[1] } }); r.onerror = fail; r.readAsDataURL(file); };
      if (!file.type.startsWith('image/')) return raw();
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const s = Math.min(1, 1600 / Math.max(im.width, im.height)), c = make('canvas', { width: Math.round(im.width * s), height: Math.round(im.height * s) });
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res({ inline_data: { mime_type: 'image/jpeg', data: c.toDataURL('image/jpeg', .85).split(',')[1] } });
      };
      im.onerror = () => { URL.revokeObjectURL(url); fail(); };
      im.src = url;
    });
  }

  async function ai(parts) {
    const key = localStorage.getItem('iolite_gemini_key') || '';
    if (!key) throw new Error('Save your Gemini key in Settings, AI first.');
    const models = ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-flash-lite-latest'];
    for (let i = 0; i < models.length; i++) {
      const r = await window.gemFetch('https://generativelanguage.googleapis.com/v1beta/models/' + models[i] + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', temperature: .2 } }) });
      if (r.ok) {
        const d = await r.json(), t = ((d.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('').replace(/^```(?:json)?|```$/gm, '').trim();
        const a = JSON.parse(t); if (!Array.isArray(a)) throw new Error('Unusable reply from Gemini. Try again.'); return a;
      }
      if ((r.status !== 429 && r.status !== 503) || i === models.length - 1) throw new Error('Gemini error ' + r.status + '. Try again shortly.');
      await new Promise(x => setTimeout(x, 4000 * (i + 1)));
    }
  }

  const letter = v => { const c = String(v || '').trim().toUpperCase()[0]; return c && L.includes(c) ? c : ''; };
  const note = t => { const n = box && box.querySelector('[data-note]'); if (n) n.textContent = t; };

  async function guard(fn) {
    if (busy) return; busy = true;
    try { await fn(); } catch (e) { note((e && e.message) || 'Something went wrong.'); } finally { busy = false; }
  }

  async function read(files, mode) {
    items = [];
    for (let i = 0; i < files.length; i += 3) {
      note('Reading photos ' + (i + 1) + '–' + Math.min(i + 3, files.length) + ' of ' + files.length + '…');
      const pics = await Promise.all(files.slice(i, i + 3).map(part));
      const prompt = mode === 'quiz'
        ? 'Copy every multiple choice question in these photos exactly, in order. Reply with only a JSON array of {"num":1,"question":"","options":["","","",""],"answer":""}. num is the printed number. answer is A to D only if the photo itself marks it, otherwise "". Never guess an answer.'
        : 'These are photos of lecture slides. Write multiple choice questions covering their content, using only what they show. Reply with only a JSON array of {"num":0,"question":"","options":["","","",""],"answer":"A"}.';
      const got = await ai([{ text: prompt }, ...pics]);
      got.forEach(q => {
        if (!q || !q.question || !Array.isArray(q.options)) return;
        const options = [0, 1, 2, 3].map(k => String(q.options[k] || '').replace(/^[A-Da-d][.)]\s*/, '').trim());
        const answer = letter(q.answer);
        items.push({ num: +q.num || 0, question: String(q.question).trim(), options, answer, unverified: mode === 'slides' && !!answer });
      });
      draw();
    }
    note(items.length ? items.length + ' questions read. Check each one before saving.' : 'No questions found in those photos.');
  }

  function applyKey(pairs) {
    let hit = 0;
    pairs.forEach((p, i) => {
      const a = letter(p.answer); if (!a) return;
      const q = items.some(x => x.num) && p.num ? items.find(x => x.num === p.num) : items[(p.num || i + 1) - 1];
      if (q) { q.answer = a; q.unverified = false; hit++; }
    });
    draw(); note(hit ? hit + ' answers applied.' : 'No answers matched. Use a form like 1B 2C.');
  }

  function parseKey(text) {
    const pairs = [...String(text).matchAll(/(\d+)\s*[.):=\-]?\s*([A-Da-d])(?![A-Za-z])/g)].map(m => ({ num: +m[1], answer: m[2] }));
    if (pairs.length) return pairs;
    const s = String(text).replace(/[\s,;]/g, '');
    return /^[A-Da-d]+$/.test(s) ? [...s].map((a, i) => ({ num: i + 1, answer: a })) : [];
  }

  function keyFile(file) {
    guard(async () => {
      note('Reading the answer key…');
      if (/^text\/|\.(txt|csv|md)$/i.test(file.type + file.name)) return applyKey(parseKey(await file.text()));
      if (!file.type.startsWith('image/') && file.type !== 'application/pdf') throw new Error('Use a photo, PDF or text file.');
      applyKey(await ai([{ text: 'Read this answer key. Reply with only a JSON array of {"num":1,"answer":"A"}.' }, await part(file)]));
    });
  }

  function suggest() {
    guard(async () => {
      const todo = items.filter(q => !q.answer);
      if (!todo.length) return note('Every question already has an answer.');
      for (let i = 0; i < todo.length; i += 25) {
        note('Suggesting answers…');
        const group = todo.slice(i, i + 25);
        const got = await ai([{ text: 'Answer these. Reply with only a JSON array of {"num":0,"answer":"A"}, where num is the index given. Use "" if unsure.\n' + JSON.stringify(group.map((q, k) => ({ num: k, question: q.question, options: q.options.map((o, j) => L[j] + '. ' + o) }))) }]);
        got.forEach(p => { const q = group[+p.num], a = letter(p.answer); if (q && a && !q.answer) { q.answer = a; q.unverified = true; } });
        draw();
      }
      note('AI answers are marked unverified. Check them.');
    });
  }

  const ready = q => q.answer && q.question.trim() && q.options.every(o => o.trim());

  function count() {
    const b = box.querySelector('[data-save]'), n = items.filter(ready).length, out = items.length - n;
    b.textContent = 'Save ' + n + (out ? ' (' + out + ' incomplete left out)' : ''); b.disabled = !n;
  }

  function draw() {
    const list = box.querySelector('[data-list]'); list.textContent = '';
    items.forEach((q, i) => {
      const badge = make('span', { className: 'fl-sub', textContent: q.unverified ? ' · unverified' : !q.answer ? ' · tap the correct option' : '' });
      const card = make('div', {}, [make('div', {}, [make('b', { textContent: 'Q' + (q.num || i + 1) }), badge, btn('Delete', () => { items.splice(i, 1); draw(); })])]);
      card.style.cssText = 'border:1px solid #2b3160;border-radius:.8rem;padding:.75rem;margin-bottom:.75rem';
      const field = (value, set) => make('textarea', { value, rows: 2, className: 'sp-in', oninput: e => { set(e.target.value); count(); } });
      card.append(field(q.question, v => { q.question = v; }));
      q.options.forEach((o, k) => {
        const pick = btn(L[k], () => { q.answer = L[k]; q.unverified = false; draw(); }, q.answer === L[k] ? 'fl-b pri' : 'fl-b');
        pick.setAttribute('aria-pressed', q.answer === L[k]);
        const row = make('div', {}, [pick, field(o, v => { q.options[k] = v; })]);
        row.style.cssText = 'display:flex;gap:.5rem;margin-top:.4rem';
        card.append(row);
      });
      list.append(card);
    });
    count();
  }

  function save(name) {
    const qs = items.filter(ready).map((q, i) => ({ id: i + 1, question: q.question.trim(), options: q.options.map((o, k) => L[k] + '. ' + o.trim()), answer: q.answer, explanation: q.unverified ? 'Answer suggested by AI, unverified.' : '', unverified: q.unverified }));
    if (!qs.length) return;
    const deck = { id: 'gen-' + Date.now(), name: name.trim() || 'Photo quiz', isSample: false, questions: qs };
    state.decks.push(deck); state.activeDeckId = deck.id; saveState(); renderAll(); box.remove(); box = null;
    showToast(qs.length + ' questions saved to the Quiz tab.', 'success');
  }

  function open(files, mode) {
    if (busy) return showToast('Still reading the last photos. Try again in a moment.', 'info');
    if (box) box.remove();
    const name = make('input', { className: 'sp-in', value: 'Photo quiz', ariaLabel: 'Deck name' });
    const paste = make('input', { className: 'sp-in', placeholder: 'Paste key: 1B 2C 3A', ariaLabel: 'Answer key' });
    const file = make('input', { type: 'file', accept: 'image/*,.pdf,.txt,.csv', hidden: true, onchange: e => { if (e.target.files[0]) keyFile(e.target.files[0]); e.target.value = ''; } });
    const saveBtn = btn('Save', () => save(name.value), 'fl-b pri'); saveBtn.dataset.save = '1';
    const status = make('p', { className: 'fl-sub' }); status.dataset.note = '1'; status.setAttribute('role', 'status');
    const list = make('div'); list.dataset.list = '1';
    box = make('div', {}, [name, paste, btn('Apply key', () => applyKey(parseKey(paste.value))), btn('Upload key', () => file.click()), btn('AI suggest', suggest), saveBtn, btn('Cancel', () => { box.remove(); box = null; }), file, status, list]);
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Review imported questions');
    box.style.cssText = 'position:fixed;inset:0;z-index:90;overflow:auto;background:#0b0d21;color:#e2e8f0;padding:calc(1rem + env(safe-area-inset-top)) 1rem calc(1rem + env(safe-area-inset-bottom));text-transform:none';
    document.body.append(box); count();
    guard(() => read(files, mode));
  }

  const list = document.getElementById('lib-list');
  if (list) {
    let mode = 'quiz';
    const input = make('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) open(f, mode); } });
    const bar = make('div', {}, [btn('Import quiz photos', () => { mode = 'quiz'; input.click(); }), btn('Import slide photos', () => { mode = 'slides'; input.click(); }), input]);
    bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem;margin:.75rem 0';
    list.before(bar);
  }
})();
