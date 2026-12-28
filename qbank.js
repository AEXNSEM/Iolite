/* Question Bank view: reads data/manifest.json, lazy-loads bundles, MCQ and theory with self-marking. */
(function () {
  'use strict';

  var LS_KEY = 'iolite_qb';
  var TYPES = ['mcq', 'theory', 'essay'];

  // ---------- pure helpers ----------
  function isManifest(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    if (obj.schemaVersion !== 1 || !Array.isArray(obj.subjects)) return false;
    return obj.subjects.every(function (s) {
      return !!s && typeof s === 'object' &&
        typeof s.exam === 'string' && s.exam.length > 0 &&
        typeof s.subject === 'string' && s.subject.length > 0 &&
        typeof s.path === 'string' && s.path.length > 0 &&
        typeof s.sha256 === 'string' && s.sha256.length > 0 &&
        typeof s.count === 'number' && isFinite(s.count);
    });
  }

  function isBundle(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    if (obj.schemaVersion !== 1 || !Array.isArray(obj.topics)) return false;
    return obj.topics.every(function (t) {
      return !!t && typeof t === 'object' && Array.isArray(t.questions);
    });
  }

  function partScore(scheme, ticks, cap) {
    if (!Array.isArray(scheme)) return 0;
    var ticked = {};
    (Array.isArray(ticks) ? ticks : []).forEach(function (id) { ticked[id] = true; });
    var seen = {};
    var sum = 0;
    scheme.forEach(function (item) {
      if (!item || typeof item.id !== 'string') return;
      if (seen[item.id]) return;
      seen[item.id] = true;
      if (!ticked[item.id]) return;
      var v = Number(item.value);
      if (isFinite(v) && v > 0) sum += v;
    });
    var c = Number(cap);
    if (isFinite(c) && c >= 0) sum = Math.min(sum, c);
    return Math.max(0, sum);
  }

  function filterQuestions(questions, opts) {
    var o = opts || {};
    return (Array.isArray(questions) ? questions : []).filter(function (q) {
      if (!q || typeof q !== 'object') return false;
      if (o.paper && q.paper !== o.paper) return false;
      if (o.difficulty && q.difficulty !== o.difficulty) return false;
      if (o.type && q.type !== o.type) return false;
      if (o.unattempted && q.attempted) return false;
      if (o.attempted && !q.attempted) return false;
      return true;
    });
  }

  function progressFor(store, q) {
    if (!store || typeof store !== 'object' || !store.q || typeof store.q !== 'object') return null;
    if (!q || typeof q !== 'object' || typeof q.id !== 'string') return null;
    var entry = store.q[q.id];
    if (!entry || typeof entry !== 'object') return null;
    if (entry.rev !== q.rev) return null;
    return entry;
  }

  // ---------- progress storage ----------
  function loadStore() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return { v: 1, q: {} };
      var o = JSON.parse(raw);
      if (!o || o.v !== 1 || !o.q || typeof o.q !== 'object' || Array.isArray(o.q)) return { v: 1, q: {} };
      return o;
    } catch (e) {
      return { v: 1, q: {} };
    }
  }

  function saveEntry(q, entry) {
    try {
      var st = loadStore();
      st.v = 1;
      st.q[q.id] = entry;
      localStorage.setItem(LS_KEY, JSON.stringify(st));
      return true;
    } catch (e) {
      return false;
    }
  }

  // ---------- DOM helpers (text only via textContent or the existing math formatter) ----------
  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function clearNode(n) {
    if (!n) return;
    while (n.firstChild) n.removeChild(n.firstChild);
  }

  function fmt(target, text) {
    var s = String(text === undefined || text === null ? '' : text);
    if (typeof window.formatMathText === 'function') {
      try {
        var doc = new DOMParser().parseFromString(window.formatMathText(s), 'text/html');
        while (doc.body.firstChild) target.appendChild(document.importNode(doc.body.removeChild(doc.body.firstChild), true));
        return target;
      } catch (e) {
        target.textContent = s;
        return target;
      }
    }
    target.textContent = s;
    return target;
  }

  // ---------- view state ----------
  var manifest = null;
  var bundle = null;
  var topics = [];
  var curTopic = null;
  var flt = { paper: '', difficulty: '', type: '', unattempted: false };
  var shown = 20;
  var lastRetry = null;

  function setMsg(text) {
    var m = $('qb-msg');
    if (m) m.textContent = text || '';
  }

  function clearRetry() {
    clearNode($('qb-retry'));
    lastRetry = null;
  }

  function showRetry(fn) {
    var box = $('qb-retry');
    if (!box) return;
    clearNode(box);
    lastRetry = fn || function () { loadManifest(true); };
    var b = el('button', 'fl-b', 'Retry');
    b.type = 'button';
    b.addEventListener('click', function () {
      var fn2 = lastRetry;
      clearRetry();
      setMsg('');
      if (typeof fn2 === 'function') fn2();
    });
    box.appendChild(b);
  }

  function showQBank() {
    ['home-view', 'workspace', 'flash-view', 'lib-view', 'tutor-view'].forEach(function (id) {
      var e = $(id);
      if (e) e.classList.add('hidden');
    });
    var v = $('qb-view');
    if (v) v.classList.remove('hidden');
    if (typeof window.renderNav === 'function') window.renderNav();
    ensureManifest();
  }

  function ensureManifest() {
    if (manifest) {
      renderSubjects();
      setMsg('');
      return;
    }
    loadManifest(false);
  }

  function loadManifest(force) {
    if (manifest && !force) {
      renderSubjects();
      return;
    }
    clearRetry();
    setMsg('Loading question bank\u2026');
    fetch('data/manifest.json', { cache: 'no-cache' }).then(function (r) {
      if (r.status === 404) {
        var e1 = new Error('missing');
        e1.kind = 'missing';
        throw e1;
      }
      if (!r.ok) {
        var e2 = new Error('http');
        e2.kind = 'http';
        throw e2;
      }
      return r.json();
    }).then(function (obj) {
      if (!isManifest(obj)) {
        var e3 = new Error('invalid');
        e3.kind = 'invalid';
        throw e3;
      }
      manifest = obj;
      setMsg('');
      renderSubjects();
    }).catch(function (e) {
      manifest = null;
      if (e && e.kind === 'missing') setMsg('No question bank published yet.');
      else setMsg('Could not load the question bank.');
      showRetry();
    });
  }

  function renderSubjects() {
    if (!manifest) return;
    clearRetry();
    var list = $('qb-list');
    clearNode(list);
    var bundleBox = $('qb-bundle');
    if (bundleBox) bundleBox.classList.add('hidden');
    list.classList.remove('hidden');
    clearNode($('qb-cards'));
    clearNode($('qb-filters'));
    clearNode($('qb-more'));
    if ($('qb-summary')) $('qb-summary').textContent = '';
    if (!manifest.subjects.length) {
      list.appendChild(el('div', 'fl-sub', 'No question bank published yet.'));
      return;
    }
    manifest.subjects.forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'qb-card qb-subj';
      b.appendChild(el('span', 'qb-subj-main', String(s.exam || '').toUpperCase() + ' \u00b7 ' + s.subject + ' \u00b7 ' + s.count + ' question' + (s.count === 1 ? '' : 's')));
      b.addEventListener('click', function () { openSubject(s); });
      list.appendChild(b);
    });
  }

  function openSubject(s) {
    clearRetry();
    setMsg('Loading ' + s.subject + '\u2026');
    var url = s.path + '?v=' + String(s.sha256 || '').slice(0, 12);
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error('http');
      return r.json();
    }).then(function (obj) {
      if (!isBundle(obj)) throw new Error('invalid');
      bundle = obj;
      topics = obj.topics || [];
      curTopic = topics[0] || null;
      flt = { paper: '', difficulty: '', type: '', unattempted: false };
      shown = 20;
      setMsg('');
      $('qb-list').classList.add('hidden');
      $('qb-bundle').classList.remove('hidden');
      if (!curTopic) {
        clearNode($('qb-cards'));
        clearNode($('qb-filters'));
        clearNode($('qb-more'));
        $('qb-cards').appendChild(el('div', 'fl-sub', 'No topics in this subject.'));
        if ($('qb-summary')) $('qb-summary').textContent = '';
        return;
      }
      renderFilters();
      renderQuestions();
    }).catch(function () {
      setMsg('Could not load this subject.');
      showRetry(function () { openSubject(s); });
    });
  }

  function selectWrap(labelText, selectEl) {
    var w = el('label', 'qb-sel');
    w.appendChild(el('span', 'fl-sub', labelText));
    w.appendChild(selectEl);
    return w;
  }

  function makeSelect(values, labelFor, current) {
    var sel = document.createElement('select');
    sel.className = 'fl-b';
    values.forEach(function (v) {
      var o = document.createElement('option');
      o.value = typeof v === 'string' ? v : v.value;
      o.textContent = typeof v === 'string' ? labelFor(v) : v.label;
      if (o.value === current) o.selected = true;
      sel.appendChild(o);
    });
    return sel;
  }

  function distinct(items, key) {
    var seen = {}, out = [];
    items.forEach(function (it) {
      var v = it && it[key];
      if (v && !seen[v]) { seen[v] = true; out.push(v); }
    });
    return out.sort();
  }

  function renderFilters() {
    var box = $('qb-filters');
    if (!box) return;
    clearNode(box);
    if (!curTopic) return;
    var qs = curTopic.questions || [];

    var topicSel = document.createElement('select');
    topicSel.className = 'fl-b';
    topics.forEach(function (t, i) {
      var o = document.createElement('option');
      o.value = String(i);
      o.textContent = (t.title || t.topic || 'Topic') + ' \u00b7 ' + (t.topic || '');
      if (t === curTopic) o.selected = true;
      topicSel.appendChild(o);
    });
    topicSel.addEventListener('change', function () {
      curTopic = topics[parseInt(topicSel.value, 10)] || null;
      flt = { paper: '', difficulty: '', type: '', unattempted: false };
      shown = 20;
      renderFilters();
      renderQuestions();
    });
    box.appendChild(selectWrap('Topic', topicSel));

    var papers = distinct(qs, 'paper');
    var paperSel = makeSelect([''].concat(papers), function (v) { return v ? v : 'All papers'; }, flt.paper);
    paperSel.addEventListener('change', function () { flt.paper = paperSel.value; shown = 20; renderQuestions(); });
    box.appendChild(selectWrap('Paper', paperSel));

    var diffs = ['easy', 'medium', 'hard'].filter(function (d) { return qs.some(function (q) { return q.difficulty === d; }); });
    var diffSel = makeSelect([''].concat(diffs), function (v) { return v ? (v.charAt(0).toUpperCase() + v.slice(1)) : 'Any difficulty'; }, flt.difficulty);
    diffSel.addEventListener('change', function () { flt.difficulty = diffSel.value; shown = 20; renderQuestions(); });
    box.appendChild(selectWrap('Difficulty', diffSel));

    var types = TYPES.filter(function (t) { return qs.some(function (q) { return q.type === t; }); });
    var typeSel = makeSelect([''].concat(types), function (v) { return v ? v : 'All types'; }, flt.type);
    typeSel.addEventListener('change', function () { flt.type = typeSel.value; shown = 20; renderQuestions(); });
    box.appendChild(selectWrap('Type', typeSel));

    var chkWrap = el('label', 'qb-chk');
    var chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = !!flt.unattempted;
    chk.addEventListener('change', function () { flt.unattempted = chk.checked; shown = 20; renderQuestions(); });
    chkWrap.appendChild(chk);
    chkWrap.appendChild(document.createTextNode(' Unattempted only'));
    box.appendChild(chkWrap);
  }

  function markAttempted(det) {
    if (!det) return;
    var sm = det.querySelector('summary');
    if (!sm) return;
    if (!sm.querySelector('.qb-attempted')) sm.appendChild(el('span', 'qb-attempted', 'Attempted'));
  }

  function updateSummary() {
    var out = $('qb-summary');
    if (!out) return;
    if (!curTopic) { out.textContent = ''; return; }
    var qs = curTopic.questions || [];
    var store = loadStore();
    var att = 0, sumScore = 0, sumMarks = 0;
    qs.forEach(function (q) {
      var e = progressFor(store, q);
      if (!e) return;
      att++;
      sumScore += scoreFor(q, e);
      sumMarks += Number(q.marks) || 0;
    });
    var line = 'Attempted ' + att + ' of ' + qs.length;
    if (att > 0) {
      line += ' \u00b7 average ' + (sumScore / att).toFixed(1) + ' of ' + (sumMarks / att).toFixed(1) + ' marks';
    }
    out.textContent = line;
  }

  function scoreFor(q, entry) {
    if (!q || !entry) return 0;
    var marks = Number(q.marks) || 0;
    if (q.type === 'mcq') return (entry.mcq && entry.mcq === q.correctOptionId) ? marks : 0;
    if (q.type === 'theory') {
      var ps = entry.parts || {};
      var tot = 0;
      (q.parts || []).forEach(function (part) {
        var st = ps[part.id];
        if (!st || st.m === null || st.m === undefined) return;
        var m = (part.methods || [])[st.m];
        if (!m) return;
        tot += partScore(m.scheme || [], st.t || [], part.marks);
      });
      return Math.min(marks, tot);
    }
    if (q.type === 'essay') {
      var st2 = entry.parts && entry.parts.rubric;
      if (!st2) return 0;
      var scheme = (q.rubric || []).map(function (r) { return { id: r.id, value: r.max }; });
      return partScore(scheme, st2.t || [], q.marks);
    }
    return 0;
  }

  function renderQuestions() {
    if (!curTopic) return;
    var cards = $('qb-cards'), more = $('qb-more');
    if (!cards) return;
    clearNode(cards);
    if (more) clearNode(more);
    var store = loadStore();
    var decorated = (curTopic.questions || []).map(function (q) {
      var c = {};
      Object.keys(q).forEach(function (k) { c[k] = q[k]; });
      c.attempted = !!progressFor(store, q);
      return c;
    });
    var list = filterQuestions(decorated, {
      paper: flt.paper,
      difficulty: flt.difficulty,
      type: flt.type,
      unattempted: flt.unattempted
    });
    var page = list.slice(0, shown);
    page.forEach(function (q) { cards.appendChild(renderCard(q, curTopic)); });
    if (!list.length) cards.appendChild(el('div', 'fl-sub', 'No questions match these filters.'));
    if (more && list.length > shown) {
      var b = el('button', 'fl-b', 'Load more');
      b.type = 'button';
      b.addEventListener('click', function () { shown += 20; renderQuestions(); });
      more.appendChild(b);
    }
    updateSummary();
  }

  function renderCard(q, topic) {
    if (!q || TYPES.indexOf(q.type) < 0) {
      var u = el('div', 'qb-card qb-unsupported', 'Unsupported question type');
      if (q) { u.dataset.qid = q.id || ''; u.dataset.type = q.type || ''; }
      return u;
    }
    var det = document.createElement('details');
    det.className = 'qb-card';
    det.dataset.qid = q.id || '';
    det.dataset.type = q.type;
    var sm = document.createElement('summary');
    var line = [topic.title || topic.topic || '', q.subtopic, q.paper, q.difficulty, (q.marks || 0) + ' marks', q.type];
    line.forEach(function (t) { if (t) sm.appendChild(el('span', 'qb-meta', t)); });
    var entry = progressFor(loadStore(), q);
    if (entry) sm.appendChild(el('span', 'qb-attempted', 'Attempted'));
    det.appendChild(sm);
    var body = el('div', 'qb-body');
    det.appendChild(body);
    var built = false;
    det.addEventListener('toggle', function () {
      if (!det.open || built) return;
      built = true;
      renderBody(body, q, topic, det);
    });
    return det;
  }

  function addStimulus(body, q, topic) {
    var st = q.stimulusId && topic.stimuli && topic.stimuli[q.stimulusId];
    if (!st) return;
    var wrap = el('div', 'qb-stim');
    if (st.text) wrap.appendChild(fmt(el('div', 'qb-stim-text'), st.text));
    if (st.image) {
      var im = document.createElement('img');
      im.src = st.image;
      im.alt = st.alt || 'Question figure';
      im.className = 'qb-stim-img';
      wrap.appendChild(im);
    }
    if (wrap.firstChild) body.appendChild(wrap);
  }

  function renderBody(body, q, topic, det) {
    addStimulus(body, q, topic);
    if (q.type === 'mcq') renderMcq(body, q, det);
    else if (q.type === 'theory') renderTheory(body, q, det);
    else if (q.type === 'essay') renderEssay(body, q, det);
  }

  // ---------- MCQ ----------
  function renderMcq(body, q, det) {
    var qd = el('div', 'qb-q');
    fmt(qd, q.question);
    body.appendChild(qd);
    var optWrap = el('div', 'qb-opts');
    body.appendChild(optWrap);
    var res = el('div', 'qb-result');
    body.appendChild(res);
    var extra = el('div', 'qb-extra');
    body.appendChild(extra);
    var btns = {};
    ['a', 'b', 'c', 'd'].forEach(function (id) {
      var op = null;
      (q.options || []).forEach(function (o) { if (o && o.id === id) op = o; });
      if (!op) return;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'qb-opt';
      b.dataset.opt = id;
      b.appendChild(el('span', 'qb-letter', id.toUpperCase()));
      var tx = el('span', 'qb-opt-tx');
      fmt(tx, op.text);
      b.appendChild(tx);
      b.addEventListener('click', function () { answerMcq(btns, res, extra, q, det, id); });
      btns[id] = b;
      optWrap.appendChild(b);
    });
    var entry = progressFor(loadStore(), q);
    if (entry && entry.mcq) showMcqAnswer(btns, res, extra, q, det, entry.mcq);
  }

  function showMcqAnswer(btns, res, extra, q, det, picked) {
    Object.keys(btns).forEach(function (id) {
      var b = btns[id];
      b.disabled = true;
      b.classList.remove('qb-ok', 'qb-bad');
      if (id === q.correctOptionId) b.classList.add('qb-ok');
      if (id === picked && picked !== q.correctOptionId) b.classList.add('qb-bad');
    });
    res.textContent = picked === q.correctOptionId ? 'Correct' : 'Not quite';
    res.classList.toggle('qb-right', picked === q.correctOptionId);
    res.classList.toggle('qb-wrong', picked !== q.correctOptionId);
    clearNode(extra);
    (q.options || []).forEach(function (o) {
      if (!o || o.id === q.correctOptionId || !o.note) return;
      var n = el('div', 'qb-note');
      n.appendChild(el('span', 'qb-letter', String(o.id).toUpperCase()));
      var nt = el('span', '');
      fmt(nt, o.note);
      n.appendChild(nt);
      extra.appendChild(n);
    });
    if (q.explanation) {
      var ex = el('div', 'qb-expl');
      ex.appendChild(el('span', 'qb-label', 'Explanation: '));
      var exT = el('span', '');
      fmt(exT, q.explanation);
      ex.appendChild(exT);
      extra.appendChild(ex);
    }
    markAttempted(det);
    updateSummary();
  }

  function answerMcq(btns, res, extra, q, det, picked) {
    if (btns[picked] && btns[picked].disabled) return;
    var prev = progressFor(loadStore(), q);
    var parts = (prev && prev.parts && typeof prev.parts === 'object') ? prev.parts : {};
    saveEntry(q, { rev: q.rev, mcq: picked, parts: parts, at: Date.now() });
    showMcqAnswer(btns, res, extra, q, det, picked);
  }

  // ---------- Theory ----------
  function renderTheory(body, q, det) {
    var qd = el('div', 'qb-q');
    fmt(qd, q.question);
    body.appendChild(qd);
    var state = progressFor(loadStore(), q);
    var partsState = {};
    if (state && state.parts && typeof state.parts === 'object') {
      Object.keys(state.parts).forEach(function (k) { partsState[k] = state.parts[k]; });
    }
    var scoreLine = el('div', 'qb-qscore');
    var trapsBox = el('div', 'qb-traps');

    function updateScore() {
      var tot = 0;
      (q.parts || []).forEach(function (part) {
        var st = partsState[part.id];
        if (!st || st.m === null || st.m === undefined) return;
        var m = (part.methods || [])[st.m];
        if (!m) return;
        tot += partScore(m.scheme || [], st.t || [], part.marks);
      });
      tot = Math.min(Number(q.marks) || 0, tot);
      scoreLine.textContent = 'Score: ' + tot + ' / ' + q.marks;
    }

    function saveTheory() {
      saveEntry(q, { rev: q.rev, mcq: null, parts: partsState, at: Date.now() });
      markAttempted(det);
      updateSummary();
    }

    (q.parts || []).forEach(function (part, pi) {
      var pw = el('div', 'qb-part');
      if (part.question) pw.appendChild(fmt(el('div', 'qb-pq'), part.question));
      var head = el('div', 'qb-phead');
      head.appendChild(el('span', 'qb-badge', 'Part ' + (part.id || (pi + 1))));
      head.appendChild(el('span', 'qb-badge', (part.marks || 0) + ' marks'));
      var revBtn = el('button', 'fl-b qb-reveal', 'Reveal answer');
      revBtn.type = 'button';
      head.appendChild(revBtn);
      pw.appendChild(head);
      body.appendChild(pw);
      var revealed = false;
      function reveal() {
        if (revealed) return;
        revealed = true;
        revBtn.disabled = true;
        revBtn.textContent = 'Answer shown';
        var card = el('div', 'qb-pbody');
        pw.appendChild(card);
        if (!partsState[part.id]) partsState[part.id] = { m: null, t: [] };
        buildPart(card, q, part, partsState[part.id], function () {
          updateScore();
          saveTheory();
        });
        updateScore();
        saveTheory();
        if (!trapsBox.firstChild && Array.isArray(q.commonTraps) && q.commonTraps.length) {
          var box = el('div', 'qb-traps-in');
          box.appendChild(el('div', 'qb-label', 'Common traps'));
          q.commonTraps.forEach(function (x) {
            box.appendChild(fmt(el('div', 'qb-trap'), x));
          });
          trapsBox.appendChild(box);
          body.appendChild(trapsBox);
        }
        body.appendChild(scoreLine);
      }
      revBtn.addEventListener('click', reveal);
      if (state && state.parts && state.parts[part.id]) reveal();
    });
  }

  function buildPart(card, q, part, st, onChange) {
    if (!Array.isArray(st.t)) st.t = [];
    if (st.m === undefined) st.m = null;
    var ans = el('div', 'qb-answer');
    ans.appendChild(el('span', 'qb-label', 'Answer: '));
    var at = el('span', 'qb-atext');
    fmt(at, part.answer);
    ans.appendChild(at);
    card.appendChild(ans);

    var methods = Array.isArray(part.methods) ? part.methods : [];
    var rrow = el('div', 'qb-radios');
    rrow.appendChild(el('div', 'qb-label', 'Method I followed:'));
    methods.forEach(function (m, mi) {
      var lab = el('label', 'qb-radio');
      var r = document.createElement('input');
      r.type = 'radio';
      r.name = 'qbm-' + q.id + '-' + part.id;
      r.value = String(mi);
      r.checked = st.m === mi;
      r.addEventListener('change', function () {
        st.m = mi;
        syncEnabled();
        onChange();
      });
      lab.appendChild(r);
      lab.appendChild(document.createTextNode(' '));
      lab.appendChild(el('span', '', 'Method ' + (mi + 1) + ': ' + (m.name || '')));
      rrow.appendChild(lab);
    });
    card.appendChild(rrow);

    var methodBox = el('div', 'qb-methods');
    var groups = [];
    methods.forEach(function (m, mi) {
      var det = document.createElement('details');
      det.className = 'qb-method';
      var sm = el('summary', '', 'Method ' + (mi + 1) + ': ' + (m.name || ''));
      det.appendChild(sm);
      var ol = document.createElement('ol');
      ol.className = 'qb-steps';
      (m.steps || []).forEach(function (step) {
        var li = document.createElement('li');
        fmt(li, step);
        ol.appendChild(li);
      });
      det.appendChild(ol);
      var schemeBox = el('div', 'qb-scheme');
      var boxes = [];
      (m.scheme || []).forEach(function (item) {
        var lab = el('label', 'qb-chkline');
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = item.id;
        cb.checked = st.t.indexOf(item.id) >= 0;
        cb.addEventListener('change', function () {
          var t = st.t.slice();
          if (cb.checked) {
            if (t.indexOf(item.id) < 0) t.push(item.id);
          } else {
            t = t.filter(function (x) { return x !== item.id; });
          }
          st.t = t;
          syncEnabled();
          onChange();
        });
        lab.appendChild(cb);
        if (item.kind) lab.appendChild(el('span', 'qb-kind', item.kind));
        lab.appendChild(el('span', 'qb-val', String(item.value)));
        var d = el('span', 'qb-desc');
        fmt(d, item.desc);
        lab.appendChild(d);
        schemeBox.appendChild(lab);
        boxes.push(cb);
      });
      det.appendChild(schemeBox);
      methodBox.appendChild(det);
      groups.push(boxes);
    });
    card.appendChild(methodBox);

    var pscore = el('div', 'qb-pscore');
    card.appendChild(pscore);

    function syncEnabled() {
      groups.forEach(function (boxes, mi) {
        boxes.forEach(function (cb) { cb.disabled = st.m !== mi; });
      });
      var chosen = st.m !== null && methods[st.m] ? methods[st.m] : null;
      var sc = chosen ? partScore(chosen.scheme || [], st.t || [], part.marks) : 0;
      pscore.textContent = 'Part score: ' + sc + ' / ' + part.marks;
    }
    syncEnabled();
  }

  // ---------- Essay ----------
  function renderEssay(body, q, det) {
    var qd = el('div', 'qb-q');
    fmt(qd, q.question);
    body.appendChild(qd);
    var ta = document.createElement('textarea');
    ta.className = 'qb-ta';
    ta.rows = 6;
    ta.placeholder = 'Write your answer here.';
    ta.setAttribute('aria-label', 'Your answer');
    body.appendChild(ta);
    var btn = el('button', 'fl-b qb-reveal', 'Reveal answer');
    btn.type = 'button';
    body.appendChild(btn);
    var state = progressFor(loadStore(), q);
    var partsState = {};
    if (state && state.parts && typeof state.parts === 'object') {
      Object.keys(state.parts).forEach(function (k) { partsState[k] = state.parts[k]; });
    }
    var card = el('div', 'qb-rubric');
    var scoreEl = el('div', 'qb-qscore');

    function upd() {
      var st = partsState.rubric;
      var scheme = (q.rubric || []).map(function (r) { return { id: r.id, value: r.max }; });
      var sc = partScore(scheme, (st && st.t) || [], q.marks);
      scoreEl.textContent = 'Score: ' + sc + ' / ' + q.marks;
    }
    function saveEssay() {
      saveEntry(q, { rev: q.rev, mcq: null, parts: partsState, at: Date.now() });
      markAttempted(det);
      updateSummary();
    }
    function buildRubric() {
      clearNode(card);
      if (!partsState.rubric) partsState.rubric = { m: null, t: [] };
      var st = partsState.rubric;
      if (!Array.isArray(st.t)) st.t = [];
      (q.rubric || []).forEach(function (r) {
        var lab = el('label', 'qb-chkline');
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = r.id;
        cb.checked = st.t.indexOf(r.id) >= 0;
        cb.addEventListener('change', function () {
          var t = st.t.slice();
          if (cb.checked) {
            if (t.indexOf(r.id) < 0) t.push(r.id);
          } else {
            t = t.filter(function (x) { return x !== r.id; });
          }
          st.t = t;
          upd();
          saveEssay();
        });
        lab.appendChild(cb);
        lab.appendChild(el('span', 'qb-val', String(r.max)));
        var d = el('span', 'qb-desc');
        fmt(d, (r.criterion || '') + (r.desc ? ' \u2014 ' + r.desc : ''));
        lab.appendChild(d);
        card.appendChild(lab);
      });
      body.appendChild(card);
      body.appendChild(scoreEl);
      upd();
    }
    btn.addEventListener('click', function () {
      btn.disabled = true;
      btn.textContent = 'Rubric shown';
      buildRubric();
      saveEssay();
    });
    if (state && state.parts && state.parts.rubric) {
      btn.disabled = true;
      btn.textContent = 'Rubric shown';
      buildRubric();
    }
  }

  window.showQBank = showQBank;
  window.qbSubjects = renderSubjects;
  window.ioliteQB = {
    isManifest: isManifest,
    isBundle: isBundle,
    partScore: partScore,
    filterQuestions: filterQuestions,
    progressFor: progressFor,
    show: showQBank
  };
})();
