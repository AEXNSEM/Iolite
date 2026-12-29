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
#io-pill{font:700 .95rem Inter,system-ui,sans-serif;font-variant-numeric:tabular-nums;padding:.25rem .7rem;border-radius:999px;color:#04130b;background:#4ade80}#io-pill.a{background:#fbbf24;color:#1c1200}#io-pill.r{background:#dc2626;color:#fff}
.io-mk{outline:2px dashed #fbbf24;outline-offset:1px}
body.io-locked{padding-left:0!important}body.io-locked #io-bar{top:env(safe-area-inset-top,0px)}
body.io-locked :is(header,#app-nav,#nav-backdrop,#bottom-nav,#bn-grab,#fab,#lib-btn,#ask-ai-btn,#shuffle-btn,#toggle-mode-btn,#retry-missed-btn,#resume-btn,#reset-deck-btn,#delete-deck-btn,#rename-deck-btn,#tools-more-btn,#io-session,#ai-panel,[onclick="ioliteWhy()"],[data-srcopen],[data-cite],[data-setans],.ai-link){display:none!important}
#io-dlg{position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:1rem}
#io-dlg>div{width:min(100%,22rem);max-height:100%;overflow:auto;background:rgb(var(--c-card,21 24 34));border:1px solid rgb(var(--c-border,42 47 63));border-radius:16px;padding:1rem;display:flex;flex-direction:column;gap:.6rem;font:500 .85rem Inter,system-ui,sans-serif}
#io-dlg label{display:flex;justify-content:space-between;align-items:center;gap:.6rem}#io-dlg select,#io-dlg input[type=number]{background:rgb(var(--c-elev,29 33 46));border:1px solid rgb(var(--c-border,42 47 63));border-radius:8px;padding:.3rem .5rem;max-width:11rem}
</style>`);

  const bar = document.createElement('div'); bar.id = 'io-bar'; bar.hidden = true; G('workspace').prepend(bar);
  const btn = document.createElement('button'); btn.type = 'button'; btn.id = 'io-session'; btn.textContent = '⏱ Session'; btn.className = G('ask-ai-btn').className; G('toggle-mode-btn').after(btn);

  function start(deck, cfg, preset) {
    delete state.progress[deck.id];
    const p = getDeckProgress(deck.id), mins = cfg.timer === 'deck' ? deckMins(deck) : +cfg.timer || 0;
    p.mode = cfg.feedback === 'end' ? 'exam' : 'instant';
    if (p.mode === 'exam') p.live = true;
    p.exam = { id: Date.now(), preset, cfg, dur: mins * 6e4, end: mins ? Date.now() + mins * 6e4 : null, leaves: 0 };
    saveState(); showHome(false); renderAll();
  }

  function dialog() {
    const deck = getActiveDeck(), keyed = deck.questions.some(q => q.answer);
    let cfg = { ...PRESETS.exam }, name = 'exam';
    try { const s = JSON.parse(localStorage.getItem('iolite_session')); if (s) { cfg = s.cfg; name = s.name; } } catch (e) {}
    const el = document.createElement('div'); el.id = 'io-dlg'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Session rules');
    el.innerHTML = `<div><b>Session rules</b><div style="display:flex;gap:.4rem">${Object.keys(PRESETS).map(k => `<button type="button" class="fl-b" data-pre="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>
<label class="k">Feedback<select name="feedback"><option value="instant">After each answer</option><option value="end">At the end</option></select></label>
<label>Timer<select name="timer"><option value="0">Off</option><option value="15">15 min</option><option value="30">30 min</option><option value="60">60 min</option><option value="deck">Deck default (${deckMins(deck)} min)</option><option value="custom">Custom</option></select></label>
<label class="c">Minutes<input type="number" name="custom" min="1" max="600" value="45"></label>
<label class="k">Allow pause<input type="checkbox" name="pause"></label>
<label class="k">Lock other screens<input type="checkbox" name="lock"></label>
<label class="k">Repeat missed at end<input type="checkbox" name="requeue"></label>
<span style="opacity:.7">Starting clears this deck's current answers.</span>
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
  btn.onclick = dialog;

  let sig = '';
  function paint() {
    const deck = getActiveDeck(); if (!deck) return;
    const p = state.progress[deck.id], run = live(p), show = run || isBlind(p);
    document.body.classList.toggle('io-locked', !!lockedDeck());
    let html = '';
    if (show) {
      const x = run ? p.exam : null, idx = p.order[p.currentIdx];
      if (x && x.dur) html += '<span id="io-pill" role="timer"></span>';
      if (x && x.cfg.pause && x.dur) html += `<button type="button" class="fl-b" data-io="pause">${x.left ? 'Resume' : 'Pause'}</button>`;
      html += `<button type="button" class="fl-b" data-io="mark" aria-pressed="${!!(p.marks && p.marks[idx])}">${p.marks && p.marks[idx] ? '★ Marked' : '☆ Mark for review'}</button>`;
      if (x && x.leaves && x.cfg.lock) html += `<span>Tab leaves: ${x.leaves}</span>`;
      if (x) html += '<button type="button" class="fl-b" data-io="quit" style="margin-left:auto">Abandon attempt</button>';
    }
    if (html !== sig) { bar.innerHTML = sig = html; }
    bar.hidden = !show;
    const pill = G('io-pill');
    if (pill && run) { const x = p.exam, ms = x.left || x.end - Date.now(), r = ms / x.dur; pill.textContent = fmt(ms); pill.className = r > .5 ? '' : r >= .15 ? 'a' : 'r'; }
  }

  bar.onclick = e => {
    const k = e.target.dataset.io; if (!k) return;
    const deck = getActiveDeck(), p = getDeckProgress(deck.id), x = p.exam;
    if (k === 'mark') { const i = p.order[p.currentIdx], m = p.marks || (p.marks = {}); if (m[i]) delete m[i]; else m[i] = 1; }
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
  renderNavigator = (d, p) => { nav(d, p); const g = G('navigator-grid').children; p.order.forEach((i, n) => { if (p.marks && p.marks[i] && g[n]) g[n].classList.add('io-mk'); }); };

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
