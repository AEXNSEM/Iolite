/* Iolite: import quiz or slide photos, set answers, review, save. Load after the main scripts. */
(function () {
  'use strict';
  const L = 'ABCD';
  let items = [], box, busy = false, mode = 'quiz', reading = false, cancelled = false, resolver = null, opts = {};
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

  const S = { type: 'STRING' }, N = { type: 'INTEGER' };
  const SCHEMA = { type: 'ARRAY', items: { type: 'OBJECT', properties: { num: N, question: S, options: { type: 'ARRAY', items: S }, answer: S, modelAnswer: S, marks: N, page: N, sourceQuote: S }, required: ['num', 'question', 'options', 'sourceQuote'] } };

  async function ai(parts, schema) {
    const req = { kind: 'bulk', contents: [{ parts }], temp: .2 };
    let t;
    try { t = await window.gemGen(Object.assign({ schema }, req)); }
    catch (e) { if (!schema || !/rejected the key or the model/i.test((e && e.message) || '')) throw e; t = await window.gemGen(req); }
    const a = JSON.parse(t); if (!Array.isArray(a)) throw new Error('Unusable reply from Gemini. Try again.');
    try { const d = window.iolitePhotoDebug || (window.iolitePhotoDebug = { raw: [], stitched: [] }); d.raw.push(t); } catch (e) {}
    return a;
  }

  const letter = v => { const c = String(v || '').trim().toUpperCase()[0]; return c && L.includes(c) ? c : ''; };
  const note = t => { const n = box && box.querySelector('[data-note]'); if (n) n.textContent = t; };
  const hasOptions = q => !!(q && q.options && q.options.length);

  async function guard(fn) {
    if (busy) return; busy = true;
    try { await fn(); ioOk('photo'); } catch (e) { ioBox(box && box.querySelector('[data-note]'), (e && e.message) || 'Something went wrong.', 'photo', () => guard(fn)); } finally { busy = false; if (box) count(); }
  }

  function normItem(q, m) {
    const rawOpts = Array.isArray(q && q.options) ? q.options : [];
    const options = rawOpts.map(o => String(o || '').replace(/^[A-Ea-e][.)]\s*/, '').trim());
    const isMcq = options.length >= 2;
    return {
      num: +(q && q.num) || 0,
      question: String((q && q.question) || '').trim(),
      options: isMcq ? options : [],
      answer: isMcq ? letter(q.answer) : '',
      modelAnswer: isMcq ? '' : String((q && (q.modelAnswer || q.answer)) || '').trim(),
      marks: +(q && q.marks) || 0,
      explanation: (q && q.explanation) || '',
      why: (q && q.why) || null,
      page: +(q && q.page) || 0,
      quote: String((q && q.sourceQuote) || '').trim(),
      unverified: !!(q && q.unverified) || (isMcq && m === 'slides' && !!letter(q.answer))
    };
  }

  // Re-joins headers ("QUESTION 1") and stems that the reader split from their body, also across batches.
  function stitcher(m) {
    let num = 0, stem = null;
    return it => {
      const head = it.question.match(/^(?:q(?:uestion)?\.?)\s*(\d{1,3})\s*[.:)\-–]*$/i);
      if (head && !it.options.length) { num = +head[1]; return null; }
      const lead = it.question.match(/^question\s*(\d{1,3})\b\s*[.:)\-–]?\s*(?=\S)/i);
      if (lead) { it.num = it.num || +lead[1]; it.question = it.question.slice(lead[0].length); }
      if (num) { it.num = num; num = 0; }
      if (!it.question && it.options.length && stem) { it.question = stem.question; it.num = stem.num || it.num; }
      stem = null;
      if (m === 'quiz' && !it.options.length) { stem = it; return null; }
      return it.question ? it : null;
    };
  }

  // Splits "1(a) ... (b) ... (c) ..." theory items into one question per part, keeping the shared stem and each part's marks.
  function splitParts(it) {
    if (hasOptions(it) || !it.question) return [it];
    const q = it.question, re = /(^|[\s;:.])(\([a-d]\))(?=\s*\S)/g, marks = [];
    let m;
    while ((m = re.exec(q))) marks.push({ at: m.index + m[1].length, end: re.lastIndex, label: m[2] });
    const seq = [];
    marks.forEach(x => {
      const c = x.label[1];
      if (!seq.length) { if (c === 'a') seq.push(x); }
      else if (seq.length < 6 && c === String.fromCharCode(seq[seq.length - 1].label.charCodeAt(1) + 1)) seq.push(x);
    });
    if (seq.length < 2) return [it];
    const stem = q.slice(0, seq[0].at).replace(/^question\s*\d+\s*[.:)\-–]?\s*/i, '').trim();
    return seq.map((x, i) => {
      const end = i + 1 < seq.length ? seq[i + 1].at : q.length, body = q.slice(x.end, end).trim();
      const mk = /\(\s*(\d+)\s*(?:marks?|mks?|points?)\s*\)/i.exec(body) || /\[\s*(\d+)\s*(?:marks?|mks?)?\s*\]/i.exec(body);
      const text = (stem ? stem + '\n' : '') + x.label + ' ' + body;
      return Object.assign({}, it, { question: text, marks: mk ? +mk[1] : 0, num: String(it.num || '') + x.label });
    });
  }

  async function read(files, m) {
    reading = true; items = []; draw();
    try { window.iolitePhotoDebug = { raw: [], stitched: [] }; } catch (e) {}
    const stitch = stitcher(m);
    for (let i = 0; i < files.length; i += 3) {
      if (cancelled) return;
      note('Reading ' + (files.length > 1 ? 'pages/photos ' : 'file ') + (i + 1) + '–' + Math.min(i + 3, files.length) + ' of ' + files.length + '…');
      const pics = await Promise.all(files.slice(i, i + 3).map(part));
      const prompt = m === 'quiz'
        ? 'Copy every multiple choice question in these pages/photos exactly, in order. Reply with only a JSON array of {"num":1,"question":"","options":["","","",""],"answer":""}. num is the printed number. answer is A to D only if the page marks it, otherwise "". Never guess an answer.'
        : m === 'slides'
          ? 'These are photos or pages of lecture slides. Write multiple choice questions covering their content, using only what they show. Reply with only a JSON array of {"num":0,"question":"","options":["","","",""],"answer":"A"}.'
          : m === 'theory'
            ? 'Copy every theory or essay question in these pages/photos exactly, in order. If a question has lettered parts like (a), (b), (c), reply with one object for each part: repeat the shared stem at the start of each part\'s question, keep the part letter, and put that part\'s marks in marks. Reply with only a JSON array of {"num":1,"question":"","modelAnswer":"","marks":0}. modelAnswer is the marking scheme or model answer only if the page shows it, otherwise "". Include the printed mark total in marks when shown. Never invent answers.'
            : 'Copy every question in these pages/photos exactly, in order. For a multiple-choice question use {"num":1,"question":"","options":["","","",""],"answer":""} where answer is A to D only if marked. For a theory or essay question use {"num":2,"question":"","modelAnswer":"","marks":0}, with modelAnswer only if the page shows it. If a theory question has lettered parts like (a), (b), (c), reply with one object for each part: repeat the shared stem at the start of each part\'s question, keep the part letter, and put that part\'s marks in marks. Include marks when shown. Reply with only a JSON array. Never guess.';
      if (cancelled) return;
      const paged = files.length === 1 && /\.pdf$/i.test(files[0].name) ? ' Add "page" to each object: the 1-based page of this PDF where the question appears.' : '';
      const rules = ' Use the field names num, question, options, answer, modelAnswer, marks and sourceQuote. options is [] for theory questions. sourceQuote is the first few words of the question exactly as printed. A heading such as "QUESTION 1" is not a question: keep its number in num and its text with the body below it.';
      const got = await ai([{ text: prompt + rules + paged }, ...pics], SCHEMA);
      if (cancelled) return;
      got.forEach(q => {
        if (!q) return;
        const it = stitch(normItem(q, m));
        if (it) splitParts(it).forEach(x => items.push(x));
      });
      try { if (window.iolitePhotoDebug) window.iolitePhotoDebug.stitched = items.map(q => ({ num: q.num, question: q.question, marks: q.marks })); } catch (e) {}
      draw();
    }
    reading = false; draw();
    note(items.length ? items.length + ' questions read. Check each one before saving.' : 'No questions found in those photos or pages.');
  }

  function applyKey(pairs) {
    let hit = 0;
    pairs.forEach((p, i) => {
      const a = letter(p.answer); if (!a) return;
      const q = items.some(x => hasOptions(x) && x.num) && p.num ? items.find(x => hasOptions(x) && x.num === p.num) : items.filter(hasOptions)[(p.num || i + 1) - 1];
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
      const todo = items.filter(q => hasOptions(q) && !q.answer);
      if (!todo.length) return note('Every multiple-choice question already has an answer.');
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

  const ready = q => q.question.trim() && (hasOptions(q) ? q.options.every(o => o.trim()) && (opts.requireAnswer === false || !!q.answer) : true);

  function count() {
    if (!box) return;
    const b = box.querySelector('[data-save]'); if (!b) return;
    const n = items.filter(ready).length, out = items.length - n;
    b.textContent = 'Save ' + n + (out ? ' (' + out + ' incomplete left out)' : ''); b.disabled = !n || reading || busy;
  }

  function draw() {
    if (!box) return;
    const list = box.querySelector('[data-list]'); list.textContent = '';
    const anyMcq = items.some(hasOptions);
    const keyRow = box.querySelector('[data-keyrow]'); if (keyRow) keyRow.style.display = anyMcq ? '' : 'none';
    items.forEach((q, i) => {
      const mcq = hasOptions(q);
      const badge = make('span', { className: 'fl-sub', textContent: mcq ? (q.unverified ? ' · unverified' : !q.answer ? ' · tap the correct option' : '') : (q.modelAnswer ? ' · model answer' : ' · no model answer') });
      const card = make('div', {}, [make('div', {}, [make('b', { textContent: 'Q' + (q.num || i + 1) }), badge, make('span', { className: 'fl-sub', textContent: q.marks ? ' · ' + q.marks + ' marks' : '' }), btn('Delete', () => { items.splice(i, 1); draw(); })])]);
      card.style.cssText = 'border:1px solid var(--k-2b3160,#2b3160);border-radius:.8rem;padding:.75rem;margin:.6rem 0';
      const field = (value, set, rows, ph) => make('textarea', { value, rows: rows || 2, placeholder: ph || '', className: 'sp-in', oninput: e => { set(e.target.value); count(); } });
      card.append(field(q.question, v => { q.question = v; }, 2, 'Question'));
      if (q.quote) card.append(make('div', { className: 'fl-sub', textContent: 'On the page: “' + q.quote.slice(0, 90) + '”' }));
      if (mcq) {
        q.options.forEach((o, k) => {
          const pick = btn(L[k], () => { q.answer = L[k]; q.unverified = false; draw(); }, q.answer === L[k] ? 'fl-b pri' : 'fl-b');
          pick.setAttribute('aria-pressed', q.answer === L[k]);
          const row = make('div', {}, [pick, field(o, v => { q.options[k] = v; }, 2, 'Option ' + L[k])]);
          row.style.cssText = 'display:flex;gap:.5rem;margin-top:.4rem';
          card.append(row);
        });
      } else {
        const lab = make('div', { className: 'fl-sub', textContent: 'Model answer (optional)', style: 'margin-top:.4rem' });
        card.append(lab, field(q.modelAnswer, v => { q.modelAnswer = v; }, 4, 'Model answer or marking scheme'));
      }
      list.append(card);
    });
    count();
  }

  function prepared() {
    return items.filter(ready).map((q, i) => {
      if (hasOptions(q)) return { id: i + 1, question: q.question.trim(), options: q.options.map((o, k) => L[k] + '. ' + o.trim()), answer: q.answer, explanation: q.unverified ? 'Answer suggested by AI, unverified.' : (q.explanation || ''), ...(q.why ? { why: q.why } : {}), ...(q.unverified ? { unverified: true } : {}), ...(q.page ? { page: q.page } : {}) };
      return { id: i + 1, question: q.question.trim(), options: [], answer: '', modelAnswer: (q.modelAnswer || '').trim(), ...(q.marks ? { marks: q.marks } : {}), ...(q.explanation ? { explanation: q.explanation } : {}), ...(q.page ? { page: q.page } : {}) };
    });
  }

  async function doSave() {
    if (busy || reading) return;
    const qs = prepared(); if (!qs.length) return;
    const nameEl = box.querySelector('[data-name]');
    const name = ((nameEl && nameEl.value) || '').trim() || (opts.fallbackName || 'Photo quiz');
    const out = { items: qs, name, anyTheory: qs.some(q => !hasOptions(q)) };
    busy = true; count();
    try {
      if (typeof opts.onSave === 'function') await opts.onSave(out);
      finish(out);
    } catch (e) {
      note((e && e.message) || 'Could not save.');
      busy = false; count();
    }
  }

  function finish(val) {
    cancelled = true;
    const res = resolver; resolver = null;
    if (box) box.remove(); box = null; items = []; opts = {}; mode = 'quiz'; reading = false; busy = false;
    if (res) res(val);
  }

  function open(o) {
    o = o || {};
    if (box) box.remove();
    opts = o; mode = o.mode || 'quiz'; reading = !!(o.files && o.files.length); cancelled = false; busy = false;
    items = (o.items || []).map(q => normItem(q, mode));
    const name = make('input', { className: 'sp-in', value: o.name || '', placeholder: 'Deck name', ariaLabel: 'Deck name' }); name.dataset.name = '1';
    const paste = make('input', { className: 'sp-in', placeholder: 'Paste key: 1B 2C 3A', ariaLabel: 'Answer key' });
    const file = make('input', { type: 'file', accept: 'image/*,.pdf,.txt,.csv', hidden: true, onchange: e => { if (e.target.files[0]) keyFile(e.target.files[0]); e.target.value = ''; } });
    const saveBtn = btn('Save', doSave, 'fl-b pri'); saveBtn.dataset.save = '1';
    const status = make('p', { className: 'fl-sub' }); status.dataset.note = '1'; status.setAttribute('role', 'status');
    const list = make('div'); list.dataset.list = '1';
    const title = make('h3', { textContent: o.title || 'Review before saving', style: 'margin:0 0 .5rem' });
    const keyRow = make('div', {}, [paste, btn('Apply key', () => applyKey(parseKey(paste.value))), btn('Upload key', () => file.click()), btn('AI suggest', suggest), file]); keyRow.dataset.keyrow = '1'; keyRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem;margin:.5rem 0';
    const bar = make('div', {}, [saveBtn, btn('Cancel', () => finish(null))]); bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem;margin:.5rem 0';
    box = make('div', {}, [title, name, keyRow, bar, status, list]);
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Review imported questions');
    box.style.cssText = 'position:fixed;inset:0;z-index:90;overflow:auto;background:var(--k-0b0d21,#0b0d21);color:var(--k-e2e8f0,#e2e8f0);padding:calc(1rem + env(safe-area-inset-top)) 1rem calc(1rem + env(safe-area-inset-bottom));text-transform:none';
    document.body.append(box); draw();
    const p = new Promise(res => { resolver = res; });
    if (reading) guard(async () => { try { await read(o.files, mode); } finally { reading = false; if (box) draw(); } });
    return p;
  }

  function defaultSave(out) {
    const qs = out.items;
    if (!qs.length) throw new Error('No complete questions to save.');
    let items2 = qs;
    const theory = out.anyTheory;
    if (theory) items2 = qs.map(q => {
      if (!hasOptions(q)) return q;
      const opt = (q.options.find(o => String(o).trim().startsWith((q.answer || '') + '.')) || '').replace(/^[A-E][.)]\s*/, '');
      const ma = q.modelAnswer || ((q.answer ? q.answer + '. ' : '') + opt).trim();
      return Object.assign({}, q, { modelAnswer: ma, options: [], answer: '' });
    });
    const deck = { id: 'gen-' + Date.now(), name: out.name || 'Photo quiz', isSample: false, origin: mode === 'slides' ? 'slides' : 'uploaded', questions: items2, ...(theory ? { type: 'theory' } : {}) };
    state.decks.push(deck); state.activeDeckId = deck.id; saveState(); renderAll(); if (window.ioAutoGroup) ioAutoGroup(deck);
    showToast(items2.length + ' questions saved to the Quiz tab.', 'success');
  }

  function pick(m) {
    if (busy) return showToast('Still reading the last photos. Try again in a moment.', 'info');
    const input = make('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: e => { const fs = [...e.target.files]; e.target.value = ''; if (!fs.length) return; open({ files: fs, mode: m, name: m === 'slides' ? 'Photo slides' : 'Photo quiz', title: m === 'slides' ? 'Review slide questions before saving' : 'Review quiz photos before saving', onSave: defaultSave }); } });
    document.body.append(input); input.click(); setTimeout(() => input.remove(), 2000);
  }

  window.ioliteReview = { open: open };
  window.iolitePhotoImport = {
    quiz: () => pick('quiz'),
    slides: () => pick('slides'),
    theory: () => pick('theory'),
    auto: () => pick('auto')
  };
})();
