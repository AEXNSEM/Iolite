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

  const isDeck = (f, pages) => f.kind === 'pptx' || f.kind === 'gen' || (f.kind === 'pdf' && pages.join('').length / (pages.length || 1) < 900);

  async function topicUnits(chunks) {
    const a = await ask('List the examinable topics covered by this lecture material. Merge duplicates. Skip title slides, outlines, references and course admin. Reply with only a JSON array of {"topic":"","covers":[""]}.\n\nMATERIAL:\n' + chunks.join('').slice(0, 60000));
    const lines = a.filter(t => t && t.topic).map(t => '- ' + t.topic + ': ' + [].concat(t.covers || []).join(', ')), out = [];
    for (let i = 0; i < lines.length; i += 5) out.push(lines.slice(i, i + 5).join('\n'));
    if (!out.length) throw new Error('No topics found in this file.');
    return out;
  }

  async function load(hash) {
    const f = await ioliteStore.getFile(hash), pages = (await ioliteStore.getText(hash)) || [];
    const chunks = batches(pages, 9000);
    if (!f || !chunks.length) throw new Error('No readable text in this file.');
    return { f, chunks, pages };
  }

  async function makeQuiz(hash, target, say) {
    const { f, chunks, pages } = await load(hash);
    const find = () => state.decks.find(d => d.gen && d.gen.hash === hash && d.gen.target === target && !d.gen.done);
    let deck = find();
    const origin = (f.kind === 'pptx' || f.kind === 'gen') ? 'slides' : 'uploaded';
    if (!deck) {
      deck = { id: 'gen-' + Date.now(), name: f.name.replace(/\.[^.]+$/, '') + ' · ' + target + ' questions', isSample: false, origin, questions: [], sourceHash: hash, sourceFile: f.name, gen: { hash, target, next: 0, done: false } };
    } else if (!deck.origin) deck.origin = origin;
    const topical = isDeck(f, pages);
    if (topical && !deck.gen.units) { say('Finding the topics covered…'); deck.gen.units = await topicUnits(chunks); deck.gen.next = 0; }
    const src = topical ? deck.gen.units : chunks, id = deck.id, limit = src.length * 3;
    while (deck.questions.length < target && deck.gen.next < limit) {
      const n = deck.gen.next, left = src.length - (n % src.length);
      const want = Math.min(25, Math.max(5, Math.ceil((target - deck.questions.length) / left)));
      say(deck.questions.length + ' / ' + target + ' questions…');
      const seen = deck.questions.map(q => words(q.question));
      const avoid = n >= src.length ? '\nDo not repeat or reword any of these:\n' + deck.questions.slice(-60).map(q => '- ' + q.question).join('\n') : '';
      const rule = topical
        ? ' university exam multiple choice questions on the topics below. The topics only set the scope: use established textbook knowledge of the subject, not the wording of the topic list. Test understanding, application, comparison and calculation where the topic allows, with plausible wrong options. Each question must stand alone: never mention slides, lectures or "the material". Ask only what you are sure is correct. Cover the topics evenly and spread correct answers over A to D.'
        : ' different multiple choice questions from the study material. Use only facts in it. Mix recall, understanding and application. Never ask about page numbers, lecturers or course admin.';
      const got = await ask('Write ' + want + rule + ' Use Unicode subscripts and superscripts. Reply with only a JSON array of {"question":"","options":["","","",""],"answer":"A","explanation":""' + (topical ? '' : ',"page":1') + '}.' + avoid + (topical ? '\n\nTOPICS:\n' : '\n\nMATERIAL:\n') + src[n % src.length]);
      got.forEach(q => {
        const a = String((q && q.answer) || '').trim().toUpperCase()[0] || '?';
        if (!q || !q.question || !Array.isArray(q.options) || q.options.length !== 4 || !L.includes(a) || deck.questions.length >= target) return;
        const w = words(q.question); if (seen.some(s => same(s, w))) return; seen.push(w);
        const pg = topical ? 0 : +q.page, ref = pg ? ' (' + f.name + ' · p. ' + pg + ')' : '';
        deck.questions.push({ id: deck.questions.length + 1, question: String(q.question).trim(), options: q.options.map((o, k) => L[k] + '. ' + String(o).replace(/^[A-Da-d][.)]\s*/, '').trim()), answer: a, explanation: String(q.explanation || '').trim() + ref, ...(pg ? { page: pg, hash } : {}) });
      });
      deck.gen.next = n + 1;
      const i = state.decks.findIndex(d => d.id === id);
      if (i >= 0) state.decks[i] = deck; else if (deck.questions.length) { state.decks.push(deck); if (window.ioAutoGroup) ioAutoGroup(deck); }
      saveState(); renderAll();
    }
    if (!deck.questions.length) throw new Error('No usable questions came back.');
    deck.gen.done = true; saveState(); renderAll();
    if (window.libRender) libRender();
    say('Done: ' + deck.questions.length + ' questions, in the Quiz tab.' + (deck.questions.length < target ? ' The file had no more unique ones.' : '') + (topical ? ' Answers come from AI subject knowledge, so check them against your notes.' : ''));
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

  window.ioliteStudyGen = { makeQuiz, makeSlides };
  window.makeQuiz = makeQuiz; window.makeSlides = makeSlides;
})();
