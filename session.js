// Session rules, solo timer and strict lock. A config is plain data: {feedback,timer,pause,lock,requeue}.
(function () {
  const PRESETS = {
    practice: { feedback: 'instant', timer: 0, pause: true, lock: false, requeue: true },
    exam: { feedback: 'end', timer: 'deck', pause: false, lock: false, requeue: false },
    strict: { feedback: 'end', timer: 'deck', pause: false, lock: true, requeue: false }
  };
  const G = id => document.getElementById(id);
  const live = p => !!(p && p.exam && !p.exam.done);
  const lockedDeck = () => state.decks.find(d => { const p = state.progress[d.id]; return live(p) && p.exam.cfg.lock; });
  const deckMins = d => Math.max(1, Math.ceil(d.questions.reduce((n, q) => n + (q.options && q.options.length ? 1 : (+q.marks ? q.marks * 1.5 : 5)), 0)));
  const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)), h = s / 3600 | 0, m = s % 3600 / 60 | 0; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };

  document.head.insertAdjacentHTML('beforeend', `<style>
#io-bar{position:sticky;top:var(--hh,5rem);z-index:25;display:flex;flex-wrap:wrap;align-items:center;gap:.4rem;padding:.4rem;margin-bottom:.5rem;background:rgb(var(--c-card,21 24 34));border:1px solid rgb(var(--c-border,42 47 63));border-radius:12px;font-family:Inter,system-ui,sans-serif}
#io-bar[hidden]{display:none}#io-bar .fl-b{min-height:2rem;padding:.25rem .7rem;font-size:.75rem}
#io-pill{font:700 .95rem Inter,system-ui,sans-serif;font-variant-numeric:tabular-nums;padding:.25rem .7rem;border-radius:999px;color:var(--k-04130b,#04130b);background:var(--k-4ade80,#4ade80)}#io-pill.a{background:var(--k-fbbf24,#fbbf24);color:var(--k-1c1200,#1c1200)}#io-pill.r{background:var(--k-dc2626,#dc2626);color:var(--k-ffffff,#fff)}
.io-mk{outline:2px dashed var(--k-fbbf24,#fbbf24);outline-offset:1px}
body.io-locked{padding-left:0!important}body.io-locked #io-bar{top:env(safe-area-inset-top,0px)}
body.io-locked :is(#qz-back,#qz-more,#qz-shuf,header,#app-nav,#nav-backdrop,#bottom-nav,#bn-grab,var(--k-ffaabb,#fab),#lib-btn,#ask-ai-btn,#shuffle-btn,#toggle-mode-btn,#retry-missed-btn,#resume-btn,#reset-deck-btn,#delete-deck-btn,#rename-deck-btn,#tools-more-btn,#io-session,#ai-panel,[onclick="ioliteWhy()"],[data-srcopen],[data-cite],[data-setans],.ai-link){display:none!important}
#io-dlg{position:fixed;inset:0;z-index:60;background:rgb(var(--kc-000000,0 0 0)/.6);display:flex;align-items:center;justify-content:center;padding:1rem}
#io-dlg>div{width:min(100%,22rem);max-height:100%;overflow:auto;background:rgb(var(--c-card,21 24 34));border:1px solid rgb(var(--c-border,42 47 63));border-radius:16px;padding:1rem;display:flex;flex-direction:column;gap:.6rem;font:500 .85rem Inter,system-ui,sans-serif}
#io-dlg label{display:flex;justify-content:space-between;align-items:center;gap:.6rem}#io-dlg select,#io-dlg input[type=number]{background:rgb(var(--c-elev,29 33 46));border:1px solid rgb(var(--c-border,42 47 63));border-radius:8px;padding:.3rem .5rem;max-width:11rem}
#workspace main>section:has(#deck-tools){background:none!important;border:0!important;box-shadow:none!important;padding:0!important}
#workspace main>section:has(#deck-tools)>div:nth-child(n+2),#banner-stats,#active-deck-title,#active-deck-title+*,#active-deck-subtitle,#question-number-label,#io-session{display:none!important}
#qz-top{display:flex;align-items:center;gap:.6rem;font:600 .8rem Inter,system-ui,sans-serif}#qz-top .fl-b{min-height:2.25rem;min-width:2.25rem;padding:.25rem .5rem}
#qz-line{flex:1;height:4px;border-radius:9px;overflow:hidden;background:rgb(var(--c-border,42 47 63))}#qz-line i{display:block;height:100%;background:var(--k-4ade80,#4ade80);transition:width .3s}
#qz-n{font-variant-numeric:tabular-nums;white-space:nowrap}
#qz-back{font-size:1.4rem;min-width:2.75rem!important;min-height:2.75rem!important}
#qz-mid{display:flex;gap:.4rem}#next-btn{white-space:nowrap}@media(max-width:480px){#prev-btn{font-size:0!important;min-width:2.75rem;padding:0!important}#prev-btn::before{content:'←';font-size:1.2rem}#next-btn{padding-left:.7rem!important;padding-right:.7rem!important;font-size:.8rem!important}#qz-mid .fl-b{min-width:2.5rem!important}}#qz-mid .fl-b{min-width:2.75rem;min-height:2.75rem;font-size:1.15rem;padding:0}
#qz-grid{position:fixed;right:20px;z-index:30;width:2.75rem;height:2.75rem;border-radius:50%;border:1px solid rgb(var(--c-border,42 47 63));background:rgb(var(--c-elev,29 33 46));color:inherit;font-size:1.2rem;opacity:.45;touch-action:none;cursor:grab}
#qz-grid:is(:hover,:focus-visible,:active){opacity:1}#qz-grid[hidden]{display:none}
#qz-pills{display:flex;flex-wrap:wrap;gap:.4rem;margin-bottom:.75rem}#navigator-grid[data-f=u] button:not([data-u]),#navigator-grid[data-f=m] button:not([data-m]),#navigator-grid[data-f=w] button:not([data-w]){display:none}
#io-dlg .tl{display:flex;flex-direction:column;gap:.4rem}#io-dlg .tl:empty{display:none}
</style>`);

  const bar = document.createElement('div'); bar.id = 'io-bar'; bar.hidden = true; G('workspace').prepend(bar);
  const btn = document.createElement('button'); btn.type = 'button'; btn.id = 'io-session'; btn.textContent = '⏱ Session'; btn.className = G('ask-ai-btn').className; G('toggle-mode-btn').after(btn);

  function start(deck, cfg, preset) {
    if (window.clearComboMembers) clearComboMembers(deck); delete state.progress[deck.id]; state.activeDeckId = deck.id;
    const p = getDeckProgress(deck.id), mins = cfg.timer === 'deck' ? deckMins(deck) : +cfg.timer || 0;
    p.mode = cfg.feedback === 'end' ? 'exam' : 'instant';
    if (p.mode === 'exam') p.live = true;
    p.exam = { id: Date.now(), preset, cfg, dur: mins * 6e4, end: mins ? Date.now() + mins * 6e4 : null, leaves: 0 };
    saveState(); showHome(false); renderAll();
  }

  function dialog(deck = getActiveDeck()) {
    const keyed = deck.questions.some(q => q.answer);
    let cfg = { ...PRESETS.practice }, name = 'practice';
    try { const s = JSON.parse(localStorage.getItem('iolite_session')); if (s) { cfg = s.cfg; name = s.name; } } catch (e) {}
    const el = document.createElement('div'); el.id = 'io-dlg'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Session rules');
    el.innerHTML = `<div><b>Session rules</b><div style="display:flex;gap:.4rem">${Object.keys(PRESETS).map(k => `<button type="button" class="fl-b" data-pre="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
<label class="k">Feedback<select name="feedback"><option value="instant">After each answer</option><option value="end">At the end</option></select></label>
<label>Timer<select name="timer"><option value="0">Off</option><option value="15">15 min</option><option value="30">30 min</option><option value="60">60 min</option><option value="deck">Deck (${deckMins(deck)} min)</option><option value="custom">Custom</option></select></label>
<label class="c">Minutes<input type="number" name="custom" min="1" max="600" value="45"></label>
<label class="k">Allow pause<input type="checkbox" name="pause"></label>
<label class="k">Lock other screens<input type="checkbox" name="lock"></label>
<label class="k">Repeat missed at end<input type="checkbox" name="requeue"></label>
<span style="opacity:.7">Starting clears this deck's current answers${deck.combo && !deck.topic ? ', including in its source decks' : ''}.</span>
<div style="display:flex;gap:.4rem;justify-content:flex-end"><button type="button" class="fl-b" data-x>Cancel</button><button type="button" class="fl-b pri" data-go>Start</button></div></div>`;
    document.body.append(el);
    const f = n => el.querySelector(`[name=${n}]`);
    const sync = () => {
      const end = f('feedback').value === 'end';
      f('pause').disabled = end || f('lock').checked; f('requeue').disabled = end;
      if (f('pause').disabled) f('pause').checked = false;
      if (end) f('requeue').checked = false;
      el.querySelector('.c').style.display = f('timer').value === 'custom' ? '' : 'none';
      el.querySelectorAll('[data-pre]').forEach(b => b.classList.toggle('pri', b.dataset.pre === name));
    };
    const fill = c => {
      const known = ['0', '15', '30', '60', 'deck'].includes(String(c.timer));
      f('feedback').value = c.feedback; f('timer').value = known ? c.timer : 'custom'; if (!known) f('custom').value = c.timer;
      ['pause', 'lock', 'requeue'].forEach(k => f(k).checked = c[k]); sync();
    };
    fill(cfg);
    if (!keyed) el.querySelectorAll('.k,[data-pre]').forEach(n => n.style.display = 'none');
    el.onchange = () => { name = 'custom'; sync(); };
    el.onclick = e => {
      const pre = e.target.dataset.pre;
      if (pre) { name = pre; fill(PRESETS[pre]); return; }
      if (e.target === el || 'x' in e.target.dataset) { el.remove(); return; }
      if (!('go' in e.target.dataset)) return;
      const t = f('timer').value;
      const c = { feedback: f('feedback').value, timer: t === 'custom' ? Math.min(600, Math.max(1, +f('custom').value || 45)) : t === 'deck' ? t : +t, pause: f('pause').checked, lock: f('lock').checked, requeue: f('requeue').checked };
      if (keyed) localStorage.setItem('iolite_session', JSON.stringify({ name, cfg: c })); else Object.assign(c, { feedback: 'instant', pause: false, lock: false, requeue: false });
      el.remove(); start(deck, c, name);
    };
  }
  btn.onclick = () => dialog();

  const TOOLS = [['resume-btn', 'Continue'], ['retry-missed-btn', 'Review missed']];
  const openQuiz = deck => { state.activeDeckId = deck.id; saveState(); showHome(false); renderAll(); };

  const curQuestion = () => { const d = getActiveDeck(), p = d && state.progress[d.id]; return p && !p.finished ? d.questions[p.order[p.currentIdx]] : null; };

  // Tapping a deck: resume/restart if in progress, setup sheet if fresh, straight to results if finished.
  function resumeAsk(deck) {
    const el = document.createElement('div'); el.id = 'io-dlg'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Resume attempt');
    el.innerHTML = '<div><div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem"><b></b><button type="button" class="fl-b" data-x aria-label="Close">×</button></div><button type="button" class="fl-b pri" data-res>Resume</button><button type="button" class="fl-b" data-new>Restart</button><span data-stats style="opacity:.7"></span><div class="tl"></div></div>';
    el.querySelector('b').textContent = deck.name;
    const mine = deck.id === state.activeDeckId;
    if (mine) el.querySelector('[data-stats]').textContent = `Score ${G('stat-score').textContent} · Streak ${G('stat-streak').textContent} · Done ${G('stat-progress').textContent}`;
    el.querySelector('.tl').innerHTML = TOOLS.filter(([id]) => mine && G(id) && !G(id).classList.contains('hidden') && (id !== 'retry-missed-btn' || +G('missed-count').textContent > 0)).map(([id, t]) => `<button type="button" class="fl-b" data-tool="${id}">${t}</button>`).join('');
    const cq = mine && !G('workspace').classList.contains('hidden') && G('q-img-bar').classList.contains('hidden') && curQuestion();
    if (cq) el.querySelector('.tl').insertAdjacentHTML('beforeend', '<button type="button" class="fl-b" data-img>Add an image to this question</button>');
    el.querySelector('.tl').insertAdjacentHTML('beforeend', `<button type="button" class="fl-b" data-opt aria-pressed="${!!window.ioOptSeed()}">Shuffle options: ${window.ioOptSeed() ? 'On' : 'Off'}</button>`);
    el.onclick = e => {
      const d = e.target.dataset;
      if ('opt' in d) { window.ioOptToggle(); e.target.textContent = 'Shuffle options: ' + (window.ioOptSeed() ? 'On' : 'Off'); e.target.setAttribute('aria-pressed', !!window.ioOptSeed()); return; }
      if (e.target !== el && !('x' in d) && !('res' in d) && !('new' in d) && !d.tool && !('img' in d)) return;
      el.remove();
      if ('res' in d) openQuiz(deck);
      if ('img' in d) { window.ioImgFor = curQuestion(); renderQuiz(); }
      if (d.tool) { openQuiz(deck); e.stopPropagation(); G(d.tool).click(); }
      if ('new' in d) dialog(deck);
    };
    document.body.append(el);
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('#nav-decks [data-deck], #home-decks [data-deck]');
    if (!b || e.target.closest('[data-edit],[data-share],[data-del],[data-srcopen],[data-qbank]') || !G('flash-view').classList.contains('hidden') || lockedDeck()) return;
    const deck = state.decks.find(d => d.id === b.dataset.deck), p = deck && state.progress[deck.id];
    if (!deck || (p && (p.finished || (p.exam && p.exam.done)))) return;
    e.preventDefault(); e.stopPropagation();
    if (window.innerWidth < 1024) setNav(false);
    if (live(p) || (p && Object.keys(p.answers || {}).length)) resumeAsk(deck); else dialog(deck);
  }, true);

  const top = document.createElement('div'); top.id = 'qz-top';
  top.innerHTML = '<button type="button" class="fl-b" id="qz-back" aria-label="Back">←</button><div id="qz-line"><i></i></div><span id="qz-n"></span><button type="button" class="fl-b" id="qz-more" aria-label="Quiz options" title="Quiz options">⋯</button>';
  G('quiz-card').parentElement.prepend(top);
  G('next-btn').insertAdjacentHTML('beforebegin', '<div id="qz-mid"><button type="button" class="fl-b" id="qz-flag" aria-label="Flag question" title="Flag question">☆</button><button type="button" class="fl-b" id="qz-shuf" aria-label="Shuffle" title="Shuffle">⇄</button></div>');
  G('prev-btn').setAttribute('aria-label', 'Previous');
  G('qz-shuf').onclick = () => G('shuffle-btn').click();
  G('qz-back').onclick = () => showHome(true);
  G('qz-more').onclick = () => resumeAsk(getActiveDeck());
  G('qz-flag').onclick = () => { const p = getDeckProgress(state.activeDeckId), i = p.order[p.currentIdx], m = p.marks || (p.marks = {}); if (m[i]) delete m[i]; else m[i] = 1; saveState(); renderAll(); };

  const grip = document.createElement('button'); grip.type = 'button'; grip.id = 'qz-grid'; grip.hidden = true; grip.textContent = '▦'; grip.title = 'Question grid'; grip.setAttribute('aria-label', 'Question grid'); document.body.append(grip);
  const place = y => { grip.style.top = Math.min(innerHeight - 150, Math.max(90, y)) + 'px'; };
  let fy = .6, y0 = null, moved = false;
  try { fy = +localStorage.getItem('iolite_gridpos') || fy; } catch (e) {}
  place(fy * innerHeight); addEventListener('resize', () => place(fy * innerHeight));
  grip.onpointerdown = e => { y0 = { p: e.clientY, t: grip.offsetTop }; moved = false; grip.setPointerCapture(e.pointerId); };
  grip.onpointermove = e => { if (!y0) return; const d = e.clientY - y0.p; if (Math.abs(d) > 6) moved = true; if (moved) place(y0.t + d); };
  grip.onpointerup = grip.onpointercancel = () => { if (y0 && moved) { fy = grip.offsetTop / innerHeight; try { localStorage.setItem('iolite_gridpos', fy); } catch (e) {} } y0 = null; };
  grip.onclick = () => { if (moved) { moved = false; return; } G('toggle-nav-btn').click(); paint(); G('navigator-panel').scrollIntoView({ block: 'nearest' }); };

  const pills = document.createElement('div'); pills.id = 'qz-pills';
  pills.innerHTML = [['', 'All'], ['u', 'Unanswered'], ['m', 'Flagged'], ['w', 'Missed']].map(([k, t]) => `<button type="button" class="fl-b${k ? '' : ' pri'}" data-f="${k}">${t}</button>`).join('');
  G('navigator-grid').before(pills);
  pills.onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; G('navigator-grid').dataset.f = b.dataset.f; pills.querySelectorAll('button').forEach(n => n.classList.toggle('pri', n === b)); };

  function paintTop(deck) {
    const p = state.progress[deck.id], len = p && p.order ? p.order.length : deck.questions.length, n = p ? p.currentIdx + 1 : 1, on = !!(p && p.marks && p.marks[p.order[p.currentIdx]]);
    G('qz-n').textContent = `${p && p.missedOnly ? 'Review ' : ''}${Math.min(n, len)} / ${len}`;
    G('qz-line').firstChild.style.width = G('progress-bar-fill').style.width;
    G('qz-flag').textContent = on ? '★' : '☆'; G('qz-flag').setAttribute('aria-pressed', on);
    grip.hidden = G('workspace').classList.contains('hidden') || (innerWidth < 1024 && !G('navigator-panel').classList.contains('hidden')) || !!G('io-dlg');
  }

  let sig = '';
  function paint() {
    const deck = getActiveDeck(); if (!deck) return;
    paintTop(deck);
    const p = state.progress[deck.id], run = live(p), show = run || isBlind(p);
    document.body.classList.toggle('io-locked', !!lockedDeck());
    let html = '';
    if (show) {
      const x = run ? p.exam : null, idx = p.order[p.currentIdx];
      if (x && x.dur) html += '<span id="io-pill" role="timer"></span>';
      if (x && x.cfg.pause && x.dur) html += `<button type="button" class="fl-b" data-io="pause">${x.left ? 'Resume' : 'Pause'}</button>`;
      if (x && x.leaves && x.cfg.lock) html += `<span>Tab leaves: ${x.leaves}</span>`;
      if (x && (x.cfg.feedback === 'end' || x.dur || x.cfg.lock)) html += '<button type="button" class="fl-b" data-io="quit" style="margin-left:auto">Abandon attempt</button>';
    }
    if (html !== sig) { bar.innerHTML = sig = html; }
    bar.hidden = !show || !html;
    const pill = G('io-pill');
    if (pill && run) { const x = p.exam, ms = x.left || x.end - Date.now(), r = ms / x.dur; pill.textContent = fmt(ms); pill.className = r > .5 ? '' : r >= .15 ? 'a' : 'r'; }
  }

  bar.onclick = e => {
    const k = e.target.dataset.io; if (!k) return;
    const deck = getActiveDeck(), p = getDeckProgress(deck.id), x = p.exam;
    if (k === 'pause') { if (x.left) { x.end = Date.now() + x.left; delete x.left; } else { x.left = Math.max(1, x.end - Date.now()); x.end = null; } }
    if (k === 'quit') { askConfirm('Abandon this attempt?', 'Your answers for it are discarded.', () => { delete state.progress[deck.id]; saveState(); renderAll(); }); return; }
    saveState(); renderAll();
  };

  function tick() {
    state.decks.forEach(d => {
      const p = state.progress[d.id];
      if (live(p) && p.exam.end && !p.exam.left && Date.now() >= p.exam.end) {
        delete p.loop; delete p.resume; submitExam(d, p); saveState(); renderAll(); showToast('Time is up. Attempt submitted.', 'warn');
      }
    });
    const l = lockedDeck();
    if (l && (state.activeDeckId !== l.id || G('workspace').classList.contains('hidden'))) { state.activeDeckId = l.id; showHome(false); renderAll(); }
    paint();
  }

  const sub = submitExam;
  submitExam = (d, p) => { sub(d, p); if (p.exam) p.exam.done = true; };
  const rq = renderQuiz;
  renderQuiz = function () { const p = state.progress[state.activeDeckId]; if (live(p) && p.finished) { p.exam.done = true; saveState(); } rq.apply(this, arguments); paint(); };
  const nav = renderNavigator;
  renderNavigator = (d, p) => { nav(d, p); const g = G('navigator-grid').children; p.order.forEach((i, n) => { const b = g[n]; if (!b) return; if (!p.answers[i]) b.dataset.u = 1; if (b.classList.contains('bg-red-500/25')) b.dataset.w = 1; if (p.marks && p.marks[i]) { b.dataset.m = 1; b.classList.add('io-mk'); } }); };

  G('toggle-mode-btn').addEventListener('click', e => { if (live(state.progress[state.activeDeckId])) { e.stopImmediatePropagation(); showToast('Mode is fixed until this attempt is submitted.', 'warn'); } }, true);
  const toggle = G('toggle-mode-btn').onclick;
  G('toggle-mode-btn').onclick = e => live(state.progress[state.activeDeckId]) ? showToast('Mode is fixed until this attempt is submitted.', 'warn') : toggle.call(e.target, e);

  window.addEventListener('keydown', e => {
    if (!lockedDeck() || e.ctrlKey || e.metaKey) return;
    if (!/^([a-e1-5g ]|Enter|Tab|Escape|Shift|Arrow.+)$/i.test(e.key)) { e.stopImmediatePropagation(); e.preventDefault(); }
  }, true);
  let undoing = false;
  window.addEventListener('popstate', e => {
    if (!lockedDeck()) return;
    e.stopImmediatePropagation();
    if (undoing) { undoing = false; return; }
    undoing = true; history.go(1); showToast('Submit or abandon the attempt to leave.', 'warn');
  }, true);
  ['dragover', 'drop'].forEach(t => window.addEventListener(t, e => { if (lockedDeck()) { e.preventDefault(); e.stopImmediatePropagation(); } }, true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { const l = lockedDeck(); if (l) { state.progress[l.id].exam.leaves++; saveState(); } } else tick();
  });

  window.ioliteSession = { PRESETS, start };
  tick(); setInterval(tick, 500);
})();

// Quiz extras: shuffled options, topic chips, grid filter on Previous/Next, swipe.
(function () {
  const G = id => document.getElementById(id), box = G('options-container'), card = G('quiz-card'), grid = G('navigator-grid');
  let seed = 0; try { seed = +localStorage.getItem('iolite_optshuf') || 0; } catch (e) {}
  const hash = t => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return h >>> 0; };
  window.ioOptSeed = () => seed;
  window.ioOptToggle = () => { seed = seed ? 0 : 1 + Math.floor(Math.random() * 1e9); try { localStorage.setItem('iolite_optshuf', seed); } catch (e) {} renderQuiz(); };
  const chips = document.createElement('div'); chips.id = 'qz-topics'; G('question-text').after(chips);
  document.head.insertAdjacentHTML('beforeend', "<style>#qz-topics{display:flex;flex-wrap:wrap;gap:.35rem}#qz-topics:empty{display:none}#qz-topics span{font:500 .72rem 'Inter',system-ui,sans-serif;padding:.15rem .6rem;border-radius:999px;border:1px solid rgb(var(--c-border,46 52 98));opacity:.8}#quiz-card{touch-action:pan-y}</style>");
  const render = renderQuiz;
  renderQuiz = function () {
    render.apply(this, arguments);
    const d = getActiveDeck(); if (!d) return;
    const p = getDeckProgress(d.id), q = d.questions[p.order[p.currentIdx]]; if (!q) return;
    const h = q.hash || d.sourceHash, refs = ['q:' + d.id + ':' + q.id].concat(h && q.page ? ['p:' + h + ':' + q.page] : []);
    chips.replaceChildren(...(state.topics || []).filter(t => (t.refs || []).some(r => refs.includes(r))).slice(0, 4).map(t => Object.assign(document.createElement('span'), { textContent: t.name })));
    const b = [...box.querySelectorAll(':scope > button.option-card')];
    if (!seed || b.length < 2 || (q.options || []).some(o => /(of the above|of these|\b[a-e] (and|or) [a-e]\b)/i.test(o))) return;
    b.map((el, i) => { el.dataset.l = el.firstElementChild.textContent; return [hash(seed + '|' + d.id + '|' + q.id + '|' + i), el]; }).sort((x, y) => x[0] - y[0]).forEach(([, el]) => { if (!el.disabled) el.firstElementChild.textContent = '•'; box.append(el); });
  };
  // letter and number keys follow the on-screen position while shuffled
  window.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || G('workspace').classList.contains('hidden') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || document.querySelector('#io-dlg')) return;
    const i = 'abcde'.indexOf(e.key.toLowerCase()), n = i >= 0 ? i : '12345'.indexOf(e.key);
    const b = n >= 0 && e.key.length === 1 && box.querySelectorAll('button[data-l]')[n];
    if (b) { e.preventDefault(); e.stopImmediatePropagation(); b.click(); }
  }, true);
  // when the grid is filtered, Previous and Next stay inside the filter
  const step = dir => {
    const f = grid.dataset.f, p = getDeckProgress(state.activeDeckId);
    if (!'umw'.includes(f || ' ') || p.loop) return false;
    const all = [...grid.children];
    for (let i = p.currentIdx + dir; i >= 0 && i < all.length; i += dir) if (all[i].dataset[f]) { p.currentIdx = i; saveState(); renderQuiz(); return true; }
    return false;
  };
  G(`prev-btn`).parentElement.addEventListener('click', e => { const id = e.target.closest('#prev-btn,#next-btn'); if (id && step(id.id === 'prev-btn' ? -1 : 1)) { e.stopPropagation(); e.preventDefault(); } }, true);
  let at = null;
  card.addEventListener('touchstart', e => { at = e.touches.length === 1 && !e.target.closest('input,textarea,table,pre,.katex-display') ? e.touches[0] : null; }, { passive: true });
  card.addEventListener('touchend', e => {
    if (!at) return; const x = e.changedTouches[0].clientX - at.clientX, y = e.changedTouches[0].clientY - at.clientY; at = null;
    if (Math.abs(x) < 70 || Math.abs(x) < 2 * Math.abs(y)) return;
    const p = getDeckProgress(state.activeDeckId);
    if (x > 0) G('prev-btn').click(); else if (p.loop || p.currentIdx < p.order.length - 1) G('next-btn').click();
  }, { passive: true });
})();
