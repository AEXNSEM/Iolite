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
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const SCR = '₀₁₂₃₄₅₆₇₈₉₊₋ₓ⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻';
  const mergeScripts = t => String(t)
    .replace(new RegExp('\n+[' + SCR + ']+\n+(?=[A-Za-z(])', 'g'), m => m.replace(/\n+/g, ''))
    .replace(new RegExp('\n[ \t]*(?=[' + SCR + '])', 'g'), '');
  const kindOf = n => ({ pdf: 'pdf', pptx: 'pptx', docx: 'docx', txt: 'txt', md: 'txt' }[String(n).split('.').pop().toLowerCase()] || '');
  const url = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim().slice(0, 300) : '';

  // ---- pure helpers (no DOM; copy-testable; used by the PDF figure path) ----
  // 2D affine multiply in PDF order: mulMat(m, n) applies m first, then n. Matrices are [a, b, c, d, e, f].
  const mulMat = (m, n) => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]
  ];
  const applyPt = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  // Bounding box [x0, y0, x1, y1] of the unit square after matrix m (handles rotation).
  const unitRect = m => {
    const p = [applyPt(m, 0, 0), applyPt(m, 1, 0), applyPt(m, 0, 1), applyPt(m, 1, 1)], xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const coverOf = (m, pageW, pageH) => Math.abs(m[0] * m[3] - m[1] * m[2]) / (pageW * pageH);
  // A placement is a figure unless it is tiny (cover < 0.4%) or a full-page background on a page with real text.
  const keepFigure = ({ cover, textChars }) => !(cover < 0.004) && !(cover >= 0.85 && textChars >= 40);
  // Merge rects [x0, y0, x1, y1] that overlap or lie within gap of each other; repeat until stable; sort top to bottom, then left to right.
  const mergeRects = (rects, gap) => {
    const list = rects.map(r => r.slice());
    for (let moved = true; moved;) {
      moved = false;
      for (let i = 0; i < list.length && !moved; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a[0] <= b[2] + gap && b[0] <= a[2] + gap && a[1] <= b[3] + gap && b[1] <= a[3] + gap) {
          list[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
          list.splice(j, 1); moved = true; break;
        }
      }
    }
    return list.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  };
  // Same as mergeRects but keeps a path count per rect ({ r, n }).
  const clusterRects = (items, gap) => {
    const list = items.map(x => ({ r: x.r.slice(), n: x.n || 0 }));
    for (let moved = true; moved;) {
      moved = false;
      for (let i = 0; i < list.length && !moved; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i].r, b = list[j].r;
        if (a[0] <= b[2] + gap && b[0] <= a[2] + gap && a[1] <= b[3] + gap && b[1] <= a[3] + gap) {
          list[i] = { r: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], n: list[i].n + list[j].n };
          list.splice(j, 1); moved = true; break;
        }
      }
    }
    return list;
  };
  // Grow rect r by pad, clamp to 0..W / 0..H and round; null when the width or height is under 40.
  const padClamp = (r, pad, W, H) => {
    const x0 = Math.round(Math.max(0, r[0] - pad)), y0 = Math.round(Math.max(0, r[1] - pad));
    const x1 = Math.round(Math.min(W, r[2] + pad)), y1 = Math.round(Math.min(H, r[3] + pad));
    return x1 - x0 < 40 || y1 - y0 < 40 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  // Bounding box of the content of RGBA data (w × h): background = median of the 4 corner pixels; content = pixels whose max channel difference from it exceeds tol.
  // Returns { x, y, w, h } padded by pad and clamped, or the whole image when little would be saved or no pixel differs.
  const trimBox = (data, w, h, tol, pad) => {
    const whole = { x: 0, y: 0, w, h }, at = (x, y) => (y * w + x) * 4;
    const cn = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
    const bg = [0, 1, 2, 3].map(c => { const v = cn.map(o => data[o + c]).sort((a, b) => a - b); return (v[1] + v[2]) / 2; });
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (Math.max(Math.abs(data[o] - bg[0]), Math.abs(data[o + 1] - bg[1]), Math.abs(data[o + 2] - bg[2]), Math.abs(data[o + 3] - bg[3])) > tol) {
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) return whole;
    const x0 = Math.max(0, minX - pad), y0 = Math.max(0, minY - pad), x1 = Math.min(w, maxX + 1 + pad), y1 = Math.min(h, maxY + 1 + pad), cw = x1 - x0, ch = y1 - y0;
    return (w * h - cw * ch) < 0.05 * w * h ? whole : { x: x0, y: y0, w: cw, h: ch };
  };
  // Replays a pdf.js constructPath subpath list (moveTo 13, lineTo 14, curveTo 15, curveTo2 16, curveTo3 17, closePath 18, rectangle 19) through ctm.
  // pdf.js 3.11 constructPath carries no bounding box (its args[2] minMax skips curves and CTM), so the box is replayed here; curves use their control points.
  // Returns [x0, y0, x1, y1] in page space, or null when the path has no points. stroke adds half the line width (scaled by ctm).
  const pathRect = (ops, args, ctm, lineWidth, stroke) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { const p = applyPt(ctm, x, y); if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; };
    for (let i = 0, j = 0; i < ops.length; i++) {
      const o = ops[i];
      if (o === 13 || o === 14) { add(args[j], args[j + 1]); j += 2; }
      else if (o === 15) { add(args[j], args[j + 1]); add(args[j + 2], args[j + 3]); add(args[j + 4], args[j + 5]); j += 6; }
      else if (o === 16 || o === 17) { add(args[j], args[j + 1]); add(args[j + 2], args[j + 3]); j += 4; }
      else if (o === 19) { const rx = args[j], ry = args[j + 1], rw = args[j + 2], rh = args[j + 3]; add(rx, ry); add(rx + rw, ry); add(rx, ry + rh); add(rx + rw, ry + rh); j += 4; }
    }
    if (x0 === Infinity) return null;
    if (stroke) { const k = Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) * Math.abs(lineWidth || 1) / 2; x0 -= k; y0 -= k; x1 += k; y1 += k; }
    return [x0, y0, x1, y1];
  };
  // True when the box (rx, ry, rw, rh) in RGBA data (w × h) is mostly one colour, so no glyphs are visible there.
  const mostlyFlat = (data, w, h, rx, ry, rw, rh) => {
    const x0 = Math.max(0, Math.floor(rx)), y0 = Math.max(0, Math.floor(ry)), x1 = Math.min(w, Math.ceil(rx + rw)), y1 = Math.min(h, Math.ceil(ry + rh)), bw = x1 - x0, bh = y1 - y0;
    if (bw <= 0 || bh <= 0) return false;
    const step = Math.max(1, Math.floor(Math.sqrt(bw * bh / 400))), cnt = new Map();
    let n = 0, best = 0;
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
      const o = (y * w + x) * 4, k = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4), v = (cnt.get(k) || 0) + 1;
      cnt.set(k, v); n++; if (v > best) best = v;
    }
    return n > 0 && best / n >= 0.85;
  };
  // Axis-aligned page-space box [x0, y0, x1, y1] of a pdf.js text item: origin at transform t's translation, width w along t's x axis, height h along t's y axis (w and h in page units).
  const textBox = (t, w, h) => {
    const sx = Math.hypot(t[0], t[1]) || 1, sy = Math.hypot(t[2], t[3]) || 1, ux = t[0] / sx, uy = t[1] / sx, vx = t[2] / sy, vy = t[3] / sy;
    const ox = t[4], oy = t[5], p = [[ox, oy], [ox + ux * w, oy + uy * w], [ox + vx * h, oy + vy * h], [ox + ux * w + vx * h, oy + uy * w + vy * h]];
    const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  // ---- end pure helpers ----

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
  function tableHtml(xml, p) {
    const rows = [...xml.matchAll(new RegExp('<' + p + ':tr\\b[\\s\\S]*?</' + p + ':tr>', 'g'))];
    if (!rows.length) return '';
    const body = rows.map(r => {
      const cells = [...r[0].matchAll(new RegExp('<' + p + ':tc\\b[\\s\\S]*?</' + p + ':tc>', 'g'))];
      return '<tr>' + cells.map(c => {
        const txt = paras(c[0], p).map(x => x.t).filter(Boolean).join(' ').replace(/\s*\n+\s*/g, ' ').trim();
        return '<td>' + esc(txt) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    return '<div class="iolite-table" style="overflow-x:auto;max-width:100%;margin:.5rem 0"><table style="border-collapse:collapse;min-width:max-content">' + body + '</table></div>';
  }
  function paras(xml, p) {
    const out = [], re = new RegExp('<' + p + ':r[ >][\\s\\S]*?</' + p + ':r>', 'g'), te = new RegExp('<' + p + ':t(?: [^>]*)?>([^<]*)</' + p + ':t>|<' + p + ':(tab|br)\\b', 'g');
    const tb = [];
    xml = xml.replace(new RegExp('<' + p + ':tbl\\b[\\s\\S]*?</' + p + ':tbl>', 'g'), m => {
      tb.push(tableHtml(m, p));
      return '<' + p + ':p><' + p + ':r><' + p + ':t>\uE000T' + (tb.length - 1) + '\uE001</' + p + ':t></' + p + ':r></' + p + ':p>';
    });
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
    out.forEach(o => { o.t = o.t.replace(/\uE000T(\d+)\uE001/g, (m, i) => tb[+i]); });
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
  // Store step shared by PPTX/DOCX images and PDF figures: id = content hash of the encoded bytes; finish() drops repeats and add() saves through putImg.
  async function pic(bytes, blob, w, h) { return { id: await S().imgId(bytes), blob, w, h }; }
  async function img(z, path, cache, st) {
    if (path in cache) return cache[path];
    let r = null;
    try {
      const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }[path.split('.').pop().toLowerCase()];
      if (!type) { st.skip++; st.bad.add(path); }
      else if (z[path]) { const bytes = await z[path](), p = await prep(bytes, type); if (p) r = await pic(bytes, p.blob, p.w, p.h); }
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
  // PDF tables: a run of lines whose cells start at the same x positions. L: [{ y, h, t, segs:[{x,x2,t}] }] -> page lines, with each table as one HTML line.
  function pdfTables(L) {
    const out = [], tol = l => Math.max(6, .8 * l.h), near = (a, b) => a.y - b.y > 0 && a.y - b.y < 3.5 * Math.max(a.h, b.h);
    for (let i = 0; i < L.length; i++) {
      if (L[i].segs.length < 2) { out.push(L[i].t.trim()); continue; }
      let j = i + 1;
      // A one-cell line belongs to the table only when a multi-cell line follows it.
      while (j < L.length && near(L[j - 1], L[j]) && (L[j].segs.length > 1 || (L[j + 1] && L[j + 1].segs.length > 1 && near(L[j], L[j + 1])))) j++;
      const run = L.slice(i, j), cols = [];
      run.filter(l => l.segs.length > 1).forEach(l => l.segs.forEach(g => { if (!cols.some(c => Math.abs(c - g.x) <= tol(l))) cols.push(g.x); }));
      cols.sort((a, b) => a - b);
      let ok = run.length > 1 && cols.length > 1 && cols.length <= 8;
      const rows = ok ? run.map(l => {
        const r = cols.map(() => '');
        l.segs.forEach(g => { const k = cols.findIndex(c => Math.abs(c - g.x) <= tol(l)); if (k < 0 || r[k] || (cols[k + 1] != null && g.x2 > cols[k + 1] + 1)) ok = false; else r[k] = g.t.trim(); });
        return r;
      }) : [];
      if (ok) {
        const cells = rows.flat().filter(Boolean), long = cells.filter(c => c.length > 40).length;
        const marker = rows.every(r => /^([•▪◦*\-–]|\(?[a-z0-9]{1,3}[.)])?$/i.test(r[0]));
        if (long > cells.length / 4 || marker) ok = false;
        // Two columns look like page columns or "term: value" lines unless there is a real header row.
        if (cols.length === 2 && !(rows.length > 2 && rows[0].every(c => /^[A-Z]/.test(c) && c.length <= 30 && !/[.:;,?!]$/.test(c)))) ok = false;
      }
      if (ok) {
        out.push('<div class="iolite-table" style="overflow-x:auto;max-width:100%;margin:.5rem 0"><table style="border-collapse:collapse;min-width:max-content">' + rows.map(r => '<tr>' + r.map(c => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</table></div>');
        i = j - 1;
      } else out.push(L[i].t.trim());
    }
    return out.filter(Boolean);
  }
  async function pdfPages(file, say) {
    if (!window.pdfjsLib) throw new Error('PDF.js failed to load.');
    const v = window.pdfjsLib && pdfjsLib.version ? String(pdfjsLib.version) : '', B = v ? 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + v + '/' : '', opt = B ? { cMapUrl: B + 'cmaps/', cMapPacked: true, standardFontDataUrl: B + 'standard_fonts/' } : {};
    const d = await pdfjsLib.getDocument(Object.assign({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0 }, opt)).promise, pages = [], imgs = [], notes = [];
    // Operator numbers come from the bundled pdf.js (3.11.174); the fallbacks are its values.
    const O = window.pdfjsLib.OPS || {}, op = (n, fb) => (O[n] != null ? O[n] : fb);
    const opSave = op('save', 10), opRestore = op('restore', 11), opTransform = op('transform', 12), opLineWidth = op('setLineWidth', 2),
      opFormBegin = op('paintFormXObjectBegin', 74), opFormEnd = op('paintFormXObjectEnd', 75), opGroupBegin = op('beginGroup', 76), opGroupEnd = op('endGroup', 77),
      opImg = op('paintImageXObject', 85), opInline = op('paintInlineImageXObject', 86),
      opPath = op('constructPath', 91), opStroke = op('stroke', 20), opCloseStroke = op('closeStroke', 21), opFill = op('fill', 22), opEOFill = op('eoFill', 23),
      opFillStroke = op('fillStroke', 24), opEOFillStroke = op('eoFillStroke', 25), opCloseFillStroke = op('closeFillStroke', 26), opCloseEOFillStroke = op('closeEOFillStroke', 27), opEndPath = op('endPath', 28),
      opTr = op('setTextRenderingMode', 38), opTd = op('moveText', 40), opTL = op('setLeading', 36), opTlm = op('setTextMatrix', 42), opTstar = op('nextLine', 43), opTLm = op('setLeadingMoveText', 41),
      opShow = op('showText', 44), opShowSp = op('showSpacedText', 45), opShowNext = op('nextLineShowText', 46), opShowNextSp = op('nextLineSetSpacingShowText', 47);
    let total = 0;
    for (let p = 1; p <= d.numPages; p++) {
      if (say) say('Reading page ' + p + ' of ' + d.numPages);
      const page = await d.getPage(p);
      const tc = await page.getTextContent(), L = []; let cur = null;
      tc.items.forEach(it => {
        if (!it.str) return;
        const x = it.transform[4], y = Math.round(it.transform[5]), h = it.height || 10;
        const w = it.width || 0;
        if (cur && Math.abs(cur.y - y) <= Math.max(2, .6 * h)) {
          const gap = x - cur.x2, g = cur.segs[cur.segs.length - 1];
          cur.t += (gap > .15 * h && !/\s$/.test(cur.t) && !/^\s/.test(it.str) ? ' ' : '') + it.str; cur.x2 = x + w;
          if (!it.str.trim()) return;
          if (g && x - g.x2 <= Math.max(12, 1.8 * h)) { g.t += (x - g.x2 > .15 * h ? ' ' : '') + it.str; g.x2 = x + w; }
          else cur.segs.push({ x, x2: x + w, t: it.str });
        }
        else { cur = { y, h, t: it.str, x2: x + w, segs: it.str.trim() ? [{ x, x2: x + w, t: it.str }] : [] }; L.push(cur); }
      });
      const plainChars = L.reduce((n, l) => n + l.t.trim().length, 0);
      pages.push(pdfTables(L).join('\n'));
      const im = [], nt = [];
      try {
        const pageW = page.view[2] - page.view[0], pageH = page.view[3] - page.view[1], pageArea = pageW * pageH;
        const textChars = plainChars;
        let ops = null;
        try { ops = await page.getOperatorList(); } catch (e) { nt.push('figures could not be read'); }
        if (ops) {
          const fn = ops.fnArray, ar = ops.argsArray;
          let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
          const imgRects = [], pathItems = [];
          let pathBox = null, pathN = 0, lw = 1, tr = 0;
          let tlm = [1, 0, 0, 1, 0, 0], tm = [1, 0, 0, 1, 0, 0], leading = 0;
          const invis = [];
          const push = () => { stack.push(ctm.slice()); };
          const pop = () => { if (stack.length) ctm = stack.pop(); };
          const addPath = r => { if (r) pathBox = pathBox ? [Math.min(pathBox[0], r[0]), Math.min(pathBox[1], r[1]), Math.max(pathBox[2], r[2]), Math.max(pathBox[3], r[3])] : r; };
          const takePath = stroke => {
            if (pathBox) {
              const r = pathBox;
              if (stroke) { const k = Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) * Math.abs(lw) / 2; pathItems.push({ r: [r[0] - k, r[1] - k, r[2] + k, r[3] + k], n: pathN || 1 }); }
              else pathItems.push({ r, n: pathN || 1 });
            }
            pathBox = null; pathN = 0;
          };
          for (let i = 0; i < fn.length; i++) {
            const o = fn[i], a = ar[i];
            if (o === opSave) push();
            else if (o === opRestore) pop();
            // Form XObjects are flattened into the op list: their matrix applies inside begin..end, so push/pop the CTM there too.
            else if (o === opFormBegin) { push(); const m = a && a[0]; if (m && m.length === 6) ctm = mulMat(m, ctm); }
            else if (o === opFormEnd) pop();
            else if (o === opGroupBegin) { push(); const m = a && a[0] && a[0].matrix; if (m && m.length === 6) ctm = mulMat(m, ctm); }
            else if (o === opGroupEnd) pop();
            else if (o === opTransform) { if (a && a.length === 6) ctm = mulMat(a, ctm); }
            else if (o === opImg || o === opInline) {
              const rect = unitRect(ctm), cover = coverOf(ctm, pageW, pageH);
              if (keepFigure({ cover, textChars })) imgRects.push(rect);
            }
            else if (o === opLineWidth) { lw = Number(a && a[0]) || 1; }
            else if (o === opPath) {
              addPath(a && a.length >= 2 ? pathRect(a[0], a[1], ctm, 0, false) : null);
              pathN++;
            }
            else if (o === opFill || o === opEOFill) takePath(false);
            else if (o === opStroke || o === opCloseStroke || o === opFillStroke || o === opEOFillStroke || o === opCloseFillStroke || o === opCloseEOFillStroke) takePath(true);
            else if (o === opEndPath) { pathBox = null; pathN = 0; }
            else if (o === opTr) { tr = a && a[0]; }
            else if (o === opTlm) { if (a && a.length === 6) { tlm = a.slice(); tm = a.slice(); } }
            else if (o === opTd) { if (a && a.length >= 2) { tlm = mulMat([1, 0, 0, 1, a[0], a[1]], tlm); tm = tlm.slice(); } }
            else if (o === opTL) { leading = Number(a && a[0]) || 0; }
            else if (o === opTLm) { if (a && a.length >= 2) { leading = -a[1]; tlm = mulMat([1, 0, 0, 1, a[0], a[1]], tlm); tm = tlm.slice(); } }
            else if (o === opTstar) { tlm = mulMat([1, 0, 0, 1, 0, -leading], tlm); tm = tlm.slice(); }
            else if (o === opShow || o === opShowSp || o === opShowNext || o === opShowNextSp) {
              // Text rendered invisible (mode 3) or only added to a clip path (mode 7) is an OCR layer: never redraw it.
              if (tr === 3 || tr === 7) { const q = applyPt(ctm, tm[4], tm[5]); invis.push(q); }
            }
          }
          // Vector figures: drop tiny boxes, page-wide rules and borders, backgrounds, and rectangles that sit under text (highlights).
          const tboxes = tc.items.filter(it => it.str).map(it => textBox(it.transform, it.width || 0, it.height || 10));
          const coveredByText = r => {
            const area = Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]); if (!area) return 1;
            let ov = 0;
            for (const b of tboxes) {
              const w = Math.min(r[2], b[2]) - Math.max(r[0], b[0]), h = Math.min(r[3], b[3]) - Math.max(r[1], b[1]);
              if (w > 0 && h > 0) ov += w * h;
            }
            return Math.min(1, ov / area);
          };
          const pb = [];
          for (const it of pathItems.slice(0, 600)) {
            const r = it.r, w = r[2] - r[0], h = r[3] - r[1];
            if (w < 0 || h < 0) continue;
            if ((h <= 6 && w > 0.5 * pageW) || (w <= 6 && h > 0.5 * pageH)) continue;
            if (!keepFigure({ cover: (w * h) / pageArea, textChars })) continue;
            if (coveredByText(r) >= 0.6) continue;
            pb.push(it);
          }
          const clusters = clusterRects(pb, 12).filter(c => {
            const w = c.r[2] - c.r[0], h = c.r[3] - c.r[1], cov = (w * h) / pageArea;
            return keepFigure({ cover: cov, textChars }) && (c.n >= 2 ? cov >= 0.004 : cov >= 0.008);
          }).map(c => c.r);
          const cand = imgRects.concat(clusters);
          if (cand.length) {
            if (say) say('Extracting figures: page ' + p + ' of ' + d.numPages);
            const s = Math.min(2, Math.sqrt(4000000 / pageArea), 2000 / Math.max(pageW, pageH));
            const vp = page.getViewport({ scale: s });
            const W = Math.ceil(vp.width), H = Math.ceil(vp.height);
            const c = document.createElement('canvas'); c.width = W; c.height = H;
            const g = c.getContext('2d', { willReadFrequently: true });
            let ok = true;
            try { await page.render({ canvasContext: g, viewport: vp, background: '#fff' }).promise; } catch (e) { ok = false; }
            if (ok) {
              const vr = [];
              for (const r of cand) {
                const q = vp.convertToViewportRectangle(r);
                const x0 = Math.max(0, Math.min(q[0], q[2])), y0 = Math.max(0, Math.min(q[1], q[3])), x1 = Math.min(W, Math.max(q[0], q[2])), y1 = Math.min(H, Math.max(q[1], q[3]));
                if (x1 - x0 >= 1 && y1 - y0 >= 1) vr.push([x0, y0, x1, y1]);
              }
              const merged = mergeRects(vr, 8);
              let capped = false;
              for (const r of merged) {
                if (im.length >= 6 || total >= 150) { capped = true; break; }
                const pr = padClamp(r, 3, W, H); if (!pr) continue;
                let d0; try { d0 = g.getImageData(pr.x, pr.y, pr.w, pr.h); } catch (e) { continue; }
                const tb = trimBox(d0.data, pr.w, pr.h, 10, 4);
                if (tb.w < 60 || tb.h < 60) continue;
                const fx = pr.x + tb.x, fy = pr.y + tb.y;
                const fc = document.createElement('canvas'); fc.width = tb.w; fc.height = tb.h;
                try {
                  const fg = fc.getContext('2d');
                  fg.drawImage(c, fx, fy, tb.w, tb.h, 0, 0, tb.w, tb.h);
                  // Missing labels: draw real PDF text that sits inside the figure when its pixels are blank (broken embedded fonts).
                  for (const it of tc.items) {
                    if (!it.str || !String(it.str).trim() || !it.width) continue;
                    const tmx = it.transform, tx0 = tmx[4], ty0 = tmx[5];
                    let hidden = false;
                    for (const q of invis) if (Math.abs(q[0] - tx0) <= 2.5 && Math.abs(q[1] - ty0) <= 2.5) { hidden = true; break; }
                    if (hidden) continue;
                    const b = textBox(tmx, it.width, it.height || 10), p0 = vp.convertToViewportPoint(b[0], b[1]), p1 = vp.convertToViewportPoint(b[2], b[3]);
                    const bx0 = Math.min(p0[0], p1[0]), bx1 = Math.max(p0[0], p1[0]), by0 = Math.min(p0[1], p1[1]), by1 = Math.max(p0[1], p1[1]);
                    const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
                    if (cx < fx || cx > fx + tb.w || cy < fy || cy > fy + tb.h) continue;
                    if (!mostlyFlat(d0.data, pr.w, pr.h, bx0 - pr.x, by0 - pr.y, bx1 - bx0, by1 - by0)) continue;
                    const M = mulMat(tmx, mulMat(vp.transform, [1, 0, 0, 1, -fx, -fy]));
                    fg.save();
                    fg.setTransform(M[0], M[1], M[2], M[3], M[4], M[5]);
                    fg.font = '100px sans-serif';
                    const mw = fg.measureText(it.str).width || 1, fpt = Math.hypot(tmx[0], tmx[1]) || it.height || 10;
                    // Canvas text draws with y down, but the matrix maps PDF space (y up); negative y keeps glyphs upright.
                    fg.scale(it.width / (fpt * mw), -0.01);
                    fg.fillStyle = '#111'; fg.textBaseline = 'alphabetic';
                    fg.fillText(it.str, 0, 0);
                    fg.restore();
                  }
                  let blob = await new Promise(r2 => fc.toBlob(r2, 'image/webp', .92));
                  if (!blob || blob.type !== 'image/webp') blob = await new Promise(r2 => fc.toBlob(r2, 'image/jpeg', .92));
                  if (blob) { const picr = await pic(new Uint8Array(await blob.arrayBuffer()), blob, tb.w, tb.h); im.push(picr); total++; }
                } catch (e) {} finally { fc.width = 0; }
              }
              if (capped) nt.push('more figures not extracted');
            }
            c.width = 0;
          }
        }
        await new Promise(r => setTimeout(r, 0));
      } catch (e) {}
      imgs.push(im); notes.push(nt);
    }
    return { pages, imgs, notes };
  }
  async function pptx(buf, say) {
    const z = await zip(buf), names = Object.keys(z).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
    const pages = [], imgs = [], notes = [], cache = {}, st = { skip: 0, bad: new Set() };
    for (let i = 0; i < names.length; i++) {
      if (say) say('Reading slide ' + (i + 1) + ' of ' + names.length);
      const n = names[i], xml = await txt(z[n]), rels = await relMap(z, n.replace('slides/', 'slides/_rels/') + '.rels', 'ppt/slides/'), ps = paras(xml, 'a'), l = [];
      pages.push(mergeScripts(ps.map(x => x.t).filter(Boolean).join('\n')));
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
    const flush = () => { if (cur.length || ci.length || cn.size) { pages.push(mergeScripts(cur.join('\n'))); imgs.push(ci); notes.push([...cn]); } cur = []; len = 0; ci = []; cn = new Set(); };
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
    if (kind === 'pdf') { const r = await pdfPages(file, say), pages = r.pages; return { pages, imgs: r.imgs, notes: r.notes, skip: 0, scan: pages.join('').replace(/\s/g, '').length < 20 * pages.length }; }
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
    const meta = { hash: h, name: file.name, kind, role: o.role === 'exam' ? 'exam' : 'notes', course: o.course || '', srcUrl: url(o.srcUrl), pages: p.pages.length, parts: p.scan ? [] : mkParts(p.pages.length), pageImgs: f.pageImgs, pageNotes: f.pageNotes, scan: !!p.scan, skippedImgs: p.skip };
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
  // Rebuilds page images for a file whose original arrived from the cloud.
  async function reimage(h) {
    const st = S(), f = await st.getFile(h), blob = await st.getBlob(h);
    if (!f || !blob || !['pdf', 'pptx', 'docx'].includes(f.kind) || Object.keys(f.pageImgs || {}).length) return;
    const x = finish(await parse(new File([blob], f.name), f.kind));
    for (const im of x.store) await st.putImg(im.id, im.blob, { file: h, slide: im.slide, w: im.w, h: im.h });
    await st.patchFile(h, m => { m.pageImgs = x.pageImgs; });
  }
  window.ioliteIngest = { PART, kindOf, add, addMany, reimage };
})();
