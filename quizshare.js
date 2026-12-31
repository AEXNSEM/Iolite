/* Quiz sharing: export a deck with its question images as .iolitequiz.json, and import it. */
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
    const j = JSON.parse(await file.text());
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
    const name = str(j.name).slice(0, 80) || 'Shared quiz';
    addNewDeck(name, questions, `Shared quiz (${questions.length} questions)`, j.type === 'theory' ? 'theory' : undefined);
    return questions.length;
  }

  const stage = window.stageFiles;
  window.stageFiles = async function (files) {
    const all = [...files], shared = all.filter(isShare), rest = all.filter(f => !isShare(f));
    let ok = 0;
    for (const f of shared) {
      try { showToast(`Imported ${await load(f)} questions.`, 'success'); ok++; }
      catch (e) { showToast(f.name + ': ' + (e instanceof SyntaxError ? 'Not a valid quiz file.' : e.message), 'error'); }
    }
    if (rest.length) stage(rest); else if (ok) closeUploadModal();
  };

  document.getElementById('home-decks').addEventListener('click', e => {
    const b = e.target.closest('[data-share]'); if (!b) return;
    e.preventDefault(); e.stopPropagation(); share(b.dataset.share);
  }, true);
})();
