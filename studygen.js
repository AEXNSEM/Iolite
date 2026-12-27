/* Iolite: Make quiz / Make slides from one Library file. Load after the main scripts. */
(function () {
  'use strict';
  let moved = false;
  state.decks.forEach(d => { if (d.source && !d.sourceHash) { d.sourceHash = d.source; moved = true; } });
  if (moved) saveState();
  const L = 'ABCD', jobs = new Map();
  const words = s => new Set(String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(w => w.length > 2));
  const same = (a, b) => { let i = 0; a.forEach(w => { if (b.has(w)) i++; }); return i / (a.size + b.size - i || 1) > .75; };

  function batches(pages, max) {
    const out = []; let cur = '';
    pages.forEach((p, i) => {
      const t = String(p || '').trim(); if (!t) return;
      const block = '[p' + (i + 1) + ']\n' + t.slice(0, max) + '\n\n';
      if (cur && cur.length + block.length > max) { out.push(cur); cur = ''; }
      cur += block;
    });
    if (cur) out.push(cur);
    return out;
  }

  async function ask(prompt) {
    let err;
    for (let i = 0; i < 3; i++) {
      try {
        const raw = await window.gemGen({ kind: 'bulk', prompt });
        const a = JSON.parse(String(raw).replace(/^```(?:json)?|```$/gm, '').trim());
        if (!Array.isArray(a)) throw new Error('Unusable reply from Gemini.');
        return a;
      } catch (e) { err = e; if (i < 2) await new Promise(r => setTimeout(r, 5000 * (i + 1))); }
    }
    throw err;
  }

  async function load(hash) {
    const f = await ioliteStore.getFile(hash), pages = (await ioliteStore.getText(hash)) || [];
    const chunks = batches(pages, 9000);
    if (!f || !chunks.length) throw new Error('No readable text in this file.');
    return { f, chunks };
  }

  async function makeQuiz(hash, target, say) {
    const { f, chunks } = await load(hash);
    const find = () => state.decks.find(d => d.gen && d.gen.hash === hash && d.gen.target === target && !d.gen.done);
    let deck = find();
    const origin = (f.kind === 'pptx' || f.kind === 'gen') ? 'slides' : 'uploaded';
    if (!deck) {
      deck = { id: 'gen-' + Date.now(), name: f.name.replace(/\.[^.]+$/, '') + ' · ' + target + ' questions', isSample: false, origin, questions: [], sourceHash: hash, sourceFile: f.name, gen: { hash, target, next: 0, done: false } };
    } else if (!deck.origin) deck.origin = origin;
    const id = deck.id, limit = chunks.length * 3;
    while (deck.questions.length < target && deck.gen.next < limit) {
      const n = deck.gen.next, left = chunks.length - (n % chunks.length);
      const want = Math.min(25, Math.max(5, Math.ceil((target - deck.questions.length) / left)));
      say(deck.questions.length + ' / ' + target + ' questions…');
      const seen = deck.questions.map(q => words(q.question));
      const avoid = n >= chunks.length ? '\nDo not repeat or reword any of these:\n' + deck.questions.slice(-60).map(q => '- ' + q.question).join('\n') : '';
      const got = await ask('Write ' + want + ' different multiple choice questions from the study material. Use only facts in it. Mix recall, understanding and application. Never ask about page numbers, lecturers or course admin. Use Unicode subscripts and superscripts. Reply with only a JSON array of {"question":"","options":["","","",""],"answer":"A","explanation":"","page":1}.' + avoid + '\n\nMATERIAL:\n' + chunks[n % chunks.length]);
      got.forEach(q => {
        const a = String((q && q.answer) || '').trim().toUpperCase()[0] || '?';
        if (!q || !q.question || !Array.isArray(q.options) || q.options.length !== 4 || !L.includes(a) || deck.questions.length >= target) return;
        const w = words(q.question); if (seen.some(s => same(s, w))) return; seen.push(w);
        const pg = +q.page, ref = pg ? ' (' + f.name + ' · p. ' + pg + ')' : '';
        deck.questions.push({ id: deck.questions.length + 1, question: String(q.question).trim(), options: q.options.map((o, k) => L[k] + '. ' + String(o).replace(/^[A-Da-d][.)]\s*/, '').trim()), answer: a, explanation: String(q.explanation || '').trim() + ref, ...(pg ? { page: pg } : {}) });
      });
      deck.gen.next = n + 1;
      const i = state.decks.findIndex(d => d.id === id);
      if (i >= 0) state.decks[i] = deck; else if (deck.questions.length) state.decks.push(deck);
      saveState(); renderAll();
    }
    if (!deck.questions.length) throw new Error('No usable questions came back.');
    deck.gen.done = true; saveState(); renderAll();
    if (window.libRender) libRender();
    say('Done: ' + deck.questions.length + ' questions, in the Quiz tab.' + (deck.questions.length < target ? ' The file had no more unique ones.' : ''));
  }

  async function makeSlides(hash, say) {
    const { f, chunks } = await load(hash), slides = [];
    let failed = '';
    for (let i = 0; i < chunks.length; i++) {
      say('Writing slides: part ' + (i + 1) + ' of ' + chunks.length + '…');
      try {
        const got = await ask('Turn this study material into teaching slides grouped by topic. Cover every topic in it. Each slide explains one idea: clear definitions, a short explanation of why or how, and an example where useful. Never write question and answer slides. Use facts from the material; you may add a brief plain explanation. Reply with only a JSON array of {"topic":"","title":"","definitions":[""],"explanation":"","example":"","pages":[1]}.\nReuse these topic names when they fit: ' + [...new Set(slides.map(s => s.topic))].join('; ') + '\n\nMATERIAL:\n' + chunks[i]);
        got.forEach(s => { if (s && s.title) slides.push(Object.assign(s, { topic: String(s.topic || s.title) })); });
      } catch (e) { failed = (e && e.message) || 'Gemini failed.'; break; }
    }
    if (!slides.length) throw new Error(failed || 'No slides came back.');
    const order = [...new Set(slides.map(s => s.topic))];
    slides.sort((a, b) => order.indexOf(a.topic) - order.indexOf(b.topic));
    const pages = slides.map(s => [s.title, 'Topic: ' + s.topic, ''].concat((s.definitions || []).map(d => '• ' + d), s.explanation ? ['', s.explanation] : [], s.example ? ['', 'Example: ' + s.example] : [], (s.pages || []).length ? ['', 'Source: ' + f.name + ' · p. ' + s.pages.join(', ')] : []).join('\n'));
    const blob = new Blob([pages.join('\n\n---\n\n')], { type: 'text/markdown' }), h = await ioliteStore.hash(blob);
    await ioliteStore.putFile({ hash: h, name: f.name.replace(/\.[^.]+$/, '') + ' · slides' + (failed ? ' (partial)' : ''), kind: 'gen', course: f.course || '', pages: pages.length, parts: [], srcUrl: '', aliases: [], gen: { from: [hash], t: Date.now() } }, blob, pages);
    if (window.libRender) libRender();
    say(slides.length + ' slides saved to Library.' + (failed ? ' Stopped early: ' + failed : ''));
  }

  function run(hash, fn) {
    const j = jobs.get(hash) || {}; if (j.busy) return;
    j.busy = true; jobs.set(hash, j);
    const say = t => { j.text = t; document.querySelectorAll('[data-sg-msg="' + hash + '"]').forEach(n => { n.textContent = t; }); };
    say('Starting…');
    fn(say).catch(e => say(((e && e.message) || 'Something went wrong.') + ' Tap again to resume.')).finally(() => { j.busy = false; });
  }

  function paint() {
    const list = document.getElementById('lib-list'); if (!list) return;
    list.querySelectorAll('.lib-row').forEach(row => {
      const open = row.querySelector('[data-open]'); if (!open || row.querySelector('.sg-bar')) return;
      const hash = open.dataset.open, bar = document.createElement('div');
      bar.className = 'sg-bar'; bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem;width:100%;margin-top:.5rem;text-transform:none';
      bar.innerHTML = '<select class="fl-b" aria-label="Number of questions"><option>20</option><option>50</option><option selected>100</option><option>150</option></select><button type="button" class="fl-b">Make quiz</button><button type="button" class="fl-b">Make slides</button><span class="fl-sub" role="status" style="width:100%"></span>';
      const sel = bar.querySelector('select'), [q, s] = bar.querySelectorAll('button'), m = bar.querySelector('span');
      m.dataset.sgMsg = hash; m.textContent = (jobs.get(hash) || {}).text || '';
      q.onclick = () => { const n = +sel.value; run(hash, say => makeQuiz(hash, n, say)); };
      s.onclick = () => run(hash, say => makeSlides(hash, say));
      row.style.flexWrap = 'wrap'; row.appendChild(bar);
    });
  }

  const list = document.getElementById('lib-list');
  if (list) { new MutationObserver(paint).observe(list, { childList: true }); paint(); }
})();
