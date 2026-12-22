/* Iolite ingest: turns a PDF / PPTX / DOCX / TXT file into pages of text, logical 60-page parts and downscaled images,
   then saves them through window.ioliteStore (store.js). Needs window.pdfjsLib (inline in index.html) for PDFs. Exposes window.ioliteIngest.
   Self-contained on purpose: it has its own zip reader and sub/superscript maps and does not call functions from index.html. */
(function () {
  'use strict';
  const S = () => window.ioliteStore, PART = 60, MAXW = 2000, CHUNK = 1800;
  const SUB = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '+': '₊', '-': '₋', 'x': 'ₓ' };
  const SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '−': '⁻' };
  const shift = (t, m) => [...t].map(c => m[c] || c).join('');
  const unxml = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
  const kindOf = n => ({ pdf: 'pdf', pptx: 'pptx', docx: 'docx', txt: 'txt', md: 'txt' }[String(n).split('.').pop().toLowerCase()] || '');
  const url = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim().slice(0, 300) : '';

  async function zip(buf) {
    const v = new DataView(buf), u = new Uint8Array(buf), out = {}; let e = u.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('This file could not be opened.');
    let o = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0; i--) {
      const m = v.getUint16(o + 10, true), cs = v.getUint32(o + 20, true), n = v.getUint16(o + 28, true), lo = v.getUint32(o + 42, true);
      const name = new TextDecoder().decode(u.subarray(o + 46, o + 46 + n)), st = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), d = u.subarray(st, st + cs);
      out[name] = async () => m === 0 ? d : new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      o += 46 + n + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
    }
    return out;
  }
  const txt = async f => new TextDecoder().decode(await f());
  const res = (base, t) => { if (t[0] === '/') return t.slice(1); const o = []; (base + t).split('/').forEach(s => s === '..' ? o.pop() : s !== '.' && o.push(s)); return o.join('/'); };
  async function relMap(z, path, base) {
    const m = {}; if (!z[path]) return m;
    for (const t of (await txt(z[path])).matchAll(/<Relationship\b[^>]*>/g)) {
      const id = (t[0].match(/\bId="([^"]+)"/) || [])[1], tg = (t[0].match(/\bTarget="([^"]+)"/) || [])[1];
      if (id && tg && /image/i.test(t[0])) m[id] = res(base, tg);
    }
    return m;
  }
  function paras(xml, p) {
    const out = [], re = new RegExp('<' + p + ':r[ >][\\s\\S]*?</' + p + ':r>', 'g'), te = new RegExp('<' + p + ':t(?: [^>]*)?>([^<]*)</' + p + ':t>|<' + p + ':(tab|br)\\b', 'g');
    for (const para of xml.split('</' + p + ':p>')) {
      let line = '';
      for (const r of para.matchAll(re)) {
        const x = r[0]; let t = '';
        for (const m of x.matchAll(te)) t += m[2] ? (m[2] === 'br' ? '\n' : ' ') : unxml(m[1]);
        if (/vertAlign w:val="subscript"| baseline="-/.test(x)) t = shift(t, SUB); else if (/vertAlign w:val="superscript"| baseline="[1-9]/.test(x)) t = shift(t, SUP);
        line += t;
      }
      const e = [...para.matchAll(/<a:blip\b[^>]*\br:embed="([^"]+)"/g)].map(m => m[1]);
      const x = [];
      if (/<c:chart\b/.test(para)) x.push('chart'); if (/<dgm:relIds\b/.test(para)) x.push('SmartArt diagram'); if (/<m:oMath|<a14:m\b/.test(para)) x.push('equation');
      if (line.trim() || e.length || x.length) out.push({ t: line.trim(), e, x });
    }
    return out;
  }

  async function prep(bytes, type) {
    if (bytes.length < 4000) return null;
    let bm; try { bm = await createImageBitmap(new Blob([bytes], { type })); } catch (e) { return null; }
    if (bm.width < 80 || bm.height < 80) { if (bm.close) bm.close(); return null; }
    const k = Math.min(1, MAXW / Math.max(bm.width, bm.height)), w = Math.round(bm.width * k), h = Math.round(bm.height * k), c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bm, 0, 0, w, h); if (bm.close) bm.close();
    let blob = await new Promise(r => c.toBlob(r, 'image/webp', .92));
    if (!blob || blob.type !== 'image/webp') blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .92));
    return blob ? { blob, w, h } : null;
  }
  async function img(z, path, cache, st) {
    if (path in cache) return cache[path];
    let r = null;
    try {
      const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }[path.split('.').pop().toLowerCase()];
      if (!type) { st.skip++; st.bad.add(path); }
      else if (z[path]) { const bytes = await z[path](), p = await prep(bytes, type); if (p) r = Object.assign({ id: await S().imgId(bytes) }, p); }
    } catch (e) {}
    return cache[path] = r;
  }

  function chunk(t) {
    const out = []; let cur = [], len = 0;
    String(t).replace(/\r/g, '').split(/\n\s*\n/).flatMap(p => p.length > 3000 ? p.split('\n') : [p]).forEach(p => {
      p = p.trim(); if (!p) return; cur.push(p); len += p.length;
      if (len >= CHUNK) { out.push(cur.join('\n\n')); cur = []; len = 0; }
    });
    if (cur.length) out.push(cur.join('\n\n'));
    return out;
  }
  async function pdfPages(file, say) {
    if (!window.pdfjsLib) throw new Error('PDF.js failed to load.');
    const v = window.pdfjsLib && pdfjsLib.version ? String(pdfjsLib.version) : '', B = v ? 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + v + '/' : '', opt = B ? { cMapUrl: B + 'cmaps/', cMapPacked: true, standardFontDataUrl: B + 'standard_fonts/' } : {};
    const d = await pdfjsLib.getDocument(Object.assign({ data: new Uint8Array(await file.arrayBuffer()) }, opt)).promise, pages = [];
    for (let p = 1; p <= d.numPages; p++) {
      if (say) say('Reading page ' + p + ' of ' + d.numPages);
      const tc = await (await d.getPage(p)).getTextContent(), L = []; let cur = null;
      tc.items.forEach(it => {
        if (!it.str) return;
        const x = it.transform[4], y = Math.round(it.transform[5]), h = it.height || 10;
        if (cur && Math.abs(cur.y - y) <= Math.max(2, .6 * h)) { cur.t += (x - cur.x2 > .15 * h && !/\s$/.test(cur.t) && !/^\s/.test(it.str) ? ' ' : '') + it.str; cur.x2 = x + (it.width || 0); }
        else { cur = { y, t: it.str, x2: x + (it.width || 0) }; L.push(cur); }
      });
      pages.push(L.map(l => l.t.trim()).filter(Boolean).join('\n'));
    }
    return pages;
  }
  async function pptx(buf, say) {
    const z = await zip(buf), names = Object.keys(z).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
    const pages = [], imgs = [], notes = [], cache = {}, st = { skip: 0, bad: new Set() };
    for (let i = 0; i < names.length; i++) {
      if (say) say('Reading slide ' + (i + 1) + ' of ' + names.length);
      const n = names[i], xml = await txt(z[n]), rels = await relMap(z, n.replace('slides/', 'slides/_rels/') + '.rels', 'ppt/slides/'), ps = paras(xml, 'a'), l = [];
      pages.push(ps.map(x => x.t).filter(Boolean).join('\n'));
      const nt = new Set(ps.flatMap(x => x.x));
      for (const r of new Set(ps.flatMap(x => x.e))) if (rels[r]) { const m = await img(z, rels[r], cache, st); if (m) l.push(m); else if (st.bad.has(rels[r])) nt.add('picture (EMF/WMF or unsupported format)'); }
      imgs.push(l); notes.push([...nt]);
    }
    return { pages, imgs, notes, skip: st.skip };
  }
  async function docx(buf, say) {
    const z = await zip(buf); if (!z['word/document.xml']) throw new Error('This file could not be opened.');
    const xml = await txt(z['word/document.xml']), rels = await relMap(z, 'word/_rels/document.xml.rels', 'word/'), cache = {}, st = { skip: 0, bad: new Set() }, pages = [], imgs = [], notes = [];
    let cur = [], len = 0, ci = [], cn = new Set();
    const flush = () => { if (cur.length || ci.length || cn.size) { pages.push(cur.join('\n')); imgs.push(ci); notes.push([...cn]); } cur = []; len = 0; ci = []; cn = new Set(); };
    if (say) say('Reading document');
    for (const p of paras(xml, 'w')) {
      if (p.t) { cur.push(p.t); len += p.t.length; }
      p.x.forEach(n => cn.add(n));
      for (const r of p.e) if (rels[r]) { const m = await img(z, rels[r], cache, st); if (m) ci.push(m); else if (st.bad.has(rels[r])) cn.add('picture (EMF/WMF or unsupported format)'); }
      if (len >= CHUNK) flush();
    }
    flush();
    return { pages, imgs, notes, skip: st.skip };
  }
  async function parse(file, kind, say) {
    if (kind === 'txt') { const pages = chunk(await file.text()); return { pages, imgs: pages.map(() => []), notes: pages.map(() => []), skip: 0 }; }
    if (kind === 'pdf') { const pages = await pdfPages(file, say); return { pages, imgs: pages.map(() => []), notes: pages.map(() => []), skip: 0, scan: pages.join('').replace(/\s/g, '').length < 20 * pages.length }; }
    return kind === 'pptx' ? pptx(await file.arrayBuffer(), say) : docx(await file.arrayBuffer(), say);
  }

  // Drops images that repeat on many pages (logos), keeps the first page each image appears on.
  function finish(p) {
    const cnt = {}; p.imgs.forEach(l => new Set(l.map(i => i.id)).forEach(id => cnt[id] = (cnt[id] || 0) + 1));
    const lim = Math.max(3, Math.ceil(.4 * p.pages.length)), pageImgs = {}, store = new Map();
    p.imgs.forEach((l, i) => {
      const ids = [...new Set(l.filter(x => cnt[x.id] <= lim).map(x => { if (!store.has(x.id)) store.set(x.id, { id: x.id, blob: x.blob, w: x.w, h: x.h, slide: i + 1 }); return x.id; }))];
      if (ids.length) pageImgs[i + 1] = ids;
    });
    const pageNotes = {}; (p.notes || []).forEach((n, i) => { if (n && n.length) pageNotes[i + 1] = n.join(', '); });
    return { pageImgs, pageNotes, store: [...store.values()] };
  }
  const mkParts = n => Array.from({ length: Math.max(1, Math.ceil(n / PART)) }, (_, i) => ({ n: 'Part ' + (i + 1), from: i * PART + 1, to: Math.min(n, (i + 1) * PART), digest: '', st: 'pending' }));

  // o: { course, srcUrl, onStatus(text), same(similarRecord, file) -> Promise<boolean> }
  async function add(file, o) {
    o = o || {}; const st = S(), say = o.onStatus || (() => {}), kind = kindOf(file.name);
    if (!st) throw new Error('Library is not loaded. Reload the page.');
    if (!kind) throw new Error('use a PDF, PPTX, DOCX or TXT file');
    if (file.size > st.MAX_FILE) throw new Error('over ' + (st.MAX_FILE >> 20) + ' MB');
    say('Checking ' + file.name + '...');
    const h = await st.hash(file), ex = await st.findByHash(h);
    if (ex) { if (ex.noBlob) await st.restoreBlob(ex.hash, file); if (o.course) await st.patchFile(ex.hash, m => { m.course = o.course; }); if (o.srcUrl) await st.setSrc(ex.hash, o.srcUrl); return { file: ex, dup: true }; }
    const p = await parse(file, kind, say);
    if (!p.pages.length) throw new Error('no readable content');
    const sim = await st.findSimilar(file.name, p.pages.length);
    if (sim && o.same && await o.same(sim, file)) { await st.addAlias(sim.hash, h); return { file: sim, dup: true }; }
    if (!(await st.canStore(file.size))) throw new Error('not enough device storage');
    const f = finish(p); say('Saving ' + file.name + '...');
    const meta = { hash: h, name: file.name, kind, course: o.course || '', srcUrl: url(o.srcUrl), pages: p.pages.length, parts: p.scan ? [] : mkParts(p.pages.length), pageImgs: f.pageImgs, pageNotes: f.pageNotes, scan: !!p.scan, skippedImgs: p.skip };
    await st.putFile(meta, file, p.pages);
    try { for (const im of f.store) await st.putImg(im.id, im.blob, { file: h, slide: im.slide, w: im.w, h: im.h }); } catch (e) {}
    return { file: meta, dup: false, scan: !!p.scan };
  }
  async function addMany(files, o) {
    const r = { ok: 0, dup: 0, scan: 0, errs: [] };
    for (let i = 0; i < files.length; i++) {
      const f = files[i], say = t => o && o.onStatus && o.onStatus((files.length > 1 ? '(' + (i + 1) + '/' + files.length + ') ' : '') + t);
      try { const x = await add(f, Object.assign({}, o, { onStatus: say })); if (x.dup) r.dup++; else { r.ok++; if (x.scan) r.scan++; } }
      catch (e) { r.errs.push(f.name + ': ' + ((e && e.message) || 'failed')); }
    }
    r.summary = [r.ok && r.ok + ' added', r.scan && r.scan + ' scanned (no text, view only)', r.dup && r.dup + ' already in library', r.errs.join(' · ')].filter(Boolean).join(' · ') || 'Nothing added.';
    return r;
  }
  window.ioliteIngest = { PART, kindOf, add, addMany };
})();
