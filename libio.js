/* Library export/import: one reversible .ioliteLib file with originals, text, summaries (meta) and images. */
(function () {
  'use strict';

  var MAGIC = 'IOLITELB';
  var MAX_HEADER = 64 * 1024 * 1024;

  function asBytes(x) {
    return x instanceof Uint8Array ? x : new Uint8Array(x);
  }

  function badFile() {
    throw new Error('That file is not an Iolite library export.');
  }

  function encodeHeader(h) {
    var json = new TextEncoder().encode(JSON.stringify(h));
    var out = new Uint8Array(12 + json.length);
    for (var i = 0; i < 8; i++) out[i] = MAGIC.charCodeAt(i);
    new DataView(out.buffer).setUint32(8, json.length, false);
    out.set(json, 12);
    return out;
  }

  function decodeHeader(bytes) {
    var b = asBytes(bytes);
    if (b.length < 12) badFile();
    for (var i = 0; i < 8; i++) {
      if (b[i] !== MAGIC.charCodeAt(i)) badFile();
    }
    var len = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(8, false);
    if (len > MAX_HEADER) badFile();
    if (b.length < 12 + len) badFile();
    var header;
    try {
      header = JSON.parse(new TextDecoder().decode(b.subarray(12, 12 + len)));
    } catch (e) {
      badFile();
    }
    if (!header || typeof header !== 'object' || Array.isArray(header)) badFile();
    return { header: header, dataStart: 12 + len };
  }

  function layout(files) {
    var off = 0;
    (Array.isArray(files) ? files : []).forEach(function (f) {
      if (!f) return;
      if (f.blob) {
        f.blob.off = off;
        off += Number(f.blob.len) || 0;
      }
      (f.imgs || []).forEach(function (im) {
        if (!im) return;
        im.off = off;
        off += Number(im.len) || 0;
      });
    });
    return off;
  }

  function imageIds(meta) {
    var ids = [];
    var pi = meta && meta.pageImgs;
    if (!pi || typeof pi !== 'object') return ids;
    Object.keys(pi).forEach(function (k) {
      var arr = pi[k];
      if (!Array.isArray(arr)) return;
      arr.forEach(function (id) {
        if (id && ids.indexOf(id) < 0) ids.push(id);
      });
    });
    return ids;
  }

  function setMsg(text) {
    var m = document.getElementById('lib-msg');
    if (m) m.textContent = text || '';
  }

  async function exportFiles(hashes) {
    var st = window.ioliteStore;
    if (!st) throw new Error('Library storage is not ready.');
    var hs = Array.isArray(hashes) ? hashes : null;
    if (!hs) {
      var all = await st.listFiles();
      hs = all.map(function (f) { return f.hash; });
    }
    var entries = [];
    for (var i = 0; i < hs.length; i++) {
      var h = hs[i];
      var rec = null;
      try { rec = await st.getFile(h); } catch (e) { rec = null; }
      if (!rec) continue;
      var meta = {};
      Object.keys(rec).forEach(function (k) { if (k !== 'blob') meta[k] = rec[k]; });
      meta.role = meta.role === 'exam' ? 'exam' : 'notes';
      var pages = [];
      try { pages = await st.getText(h); } catch (e) { pages = []; }
      if (!Array.isArray(pages)) pages = [];
      var blob = null;
      if (!meta.noBlob) {
        try { blob = await st.getBlob(h); } catch (e) { blob = null; }
      }
      var ids = imageIds(meta);
      var imgs = [];
      for (var j = 0; j < ids.length; j++) {
        var irec = null;
        try { irec = await st.getImg(ids[j]); } catch (e) { irec = null; }
        if (!irec || !irec.blob) continue;
        imgs.push({ id: ids[j], blob: irec.blob, len: irec.blob.size, type: irec.blob.type || 'application/octet-stream', off: 0 });
      }
      entries.push({
        meta: meta,
        pages: pages,
        blob: blob ? { blob: blob, len: blob.size, type: blob.type || 'application/octet-stream', off: 0 } : null,
        imgs: imgs
      });
    }
    var total = layout(entries);
    var header = {
      v: 1,
      at: Date.now(),
      files: entries.map(function (e) {
        return {
          meta: e.meta,
          pages: e.pages,
          blob: e.blob ? { off: e.blob.off, len: e.blob.len, type: e.blob.type } : null,
          imgs: e.imgs.map(function (im) { return { id: im.id, off: im.off, len: im.len, type: im.type }; })
        };
      })
    };
    var hdr = encodeHeader(header);
    var blobs = [];
    entries.forEach(function (e) {
      if (e.blob) blobs.push(e.blob.blob);
      e.imgs.forEach(function (im) { blobs.push(im.blob); });
    });
    var out = new Blob([hdr, ...blobs], { type: 'application/octet-stream' });
    var d = new Date();
    var ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    var filename = 'iolite-library-' + ymd + '.ioliteLib';
    var url = URL.createObjectURL(out);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (e) { /* already revoked */ }
    }, 10000);
    return { header: header, blob: out, filename: filename, total: total };
  }

  function isQuota(e) {
    if (!e) return false;
    if (e.name === 'QuotaExceededError') return true;
    return /quota|storage is full/i.test(String(e.message || e));
  }

  async function importFile(file) {
    var st = window.ioliteStore;
    if (!st) throw new Error('Library storage is not ready.');
    if (!file || typeof file.slice !== 'function') badFile();
    var first = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (first.length < 12) badFile();
    for (var i = 0; i < 8; i++) {
      if (first[i] !== MAGIC.charCodeAt(i)) badFile();
    }
    var hlen = new DataView(first.buffer, first.byteOffset, first.byteLength).getUint32(8, false);
    if (hlen > MAX_HEADER) badFile();
    var hdrPart = new Uint8Array(await file.slice(12, 12 + hlen).arrayBuffer());
    var combined = new Uint8Array(12 + hlen);
    combined.set(first, 0);
    combined.set(hdrPart, 12);
    var dec = decodeHeader(combined);
    var header = dec.header;
    var dataStart = dec.dataStart;
    var files = Array.isArray(header.files) ? header.files : [];
    var imported = 0, skipped = 0, restored = 0, stopped = null;
    for (var fi = 0; fi < files.length; fi++) {
      var ent = files[fi];
      try {
        if (!ent || !ent.meta || !ent.meta.hash) { skipped++; continue; }
        var h = ent.meta.hash;
        var existing = await st.getFile(h);
        var haveBlob = false;
        if (existing) {
          try { haveBlob = !!(await st.getBlob(h)); } catch (e) { haveBlob = false; }
        }
        if (existing && haveBlob) { skipped++; continue; }
        var blob = null;
        if (ent.blob && ent.blob.len > 0) {
          var off = dataStart + (Number(ent.blob.off) || 0);
          var buf = await file.slice(off, off + ent.blob.len).arrayBuffer();
          blob = new Blob([buf], { type: ent.blob.type || 'application/octet-stream' });
        }
        var pages = Array.isArray(ent.pages) ? ent.pages : [];
        if (existing && existing.noBlob && blob) {
          await st.restoreBlob(h, blob);
          restored++;
        } else if (!existing) {
          var meta = {};
          Object.keys(ent.meta).forEach(function (k) { if (k !== 'blob') meta[k] = ent.meta[k]; });
          meta.role = meta.role === 'exam' ? 'exam' : 'notes';
          meta.noBlob = !blob;
          await st.putFile(meta, blob, pages);
          imported++;
        } else {
          skipped++;
          continue;
        }
        var imgs = Array.isArray(ent.imgs) ? ent.imgs : [];
        for (var ii = 0; ii < imgs.length; ii++) {
          var im = imgs[ii];
          if (!im || !im.id || !(im.len > 0)) continue;
          var has = false;
          try { has = !!(await st.getImg(im.id)); } catch (e) { has = false; }
          if (has) continue;
          var ioff = dataStart + (Number(im.off) || 0);
          var ibuf = await file.slice(ioff, ioff + im.len).arrayBuffer();
          await st.putImg(im.id, new Blob([ibuf], { type: im.type || 'application/octet-stream' }), { file: h });
        }
      } catch (e) {
        if (isQuota(e)) { stopped = 'Device storage is full.'; break; }
        stopped = (e && e.message) ? e.message : String(e);
        break;
      }
    }
    var msg = 'Imported ' + imported + ', skipped ' + skipped + ', restored ' + restored + ' originals.' +
      (stopped ? ' Stopped: ' + stopped : '');
    if (typeof window.libRender === 'function') {
      try { await window.libRender(); } catch (e) { /* keep the result message */ }
    }
    setMsg(msg);
    return { imported: imported, skipped: skipped, restored: restored, stopped: stopped, msg: msg };
  }

  function wire() {
    var exp = document.getElementById('lib-export');
    var imp = document.getElementById('lib-import');
    var inp = document.getElementById('lib-import-file');
    if (exp) {
      exp.addEventListener('click', async function () {
        if (exp.disabled) return;
        exp.disabled = true;
        try {
          var fs = [];
          try { fs = await window.ioliteStore.listFiles(); } catch (e) { fs = []; }
          var big = fs.reduce(function (n, f) { return n + (f && !f.noBlob ? (Number(f.size) || 0) : 0); }, 0);
          var run = async function () {
            setMsg('Building export\u2026');
            try {
              var r = await exportFiles();
              setMsg('Exported ' + r.header.files.length + ' file' + (r.header.files.length === 1 ? '' : 's') + '.');
            } catch (e) {
              setMsg((e && e.message) || 'Could not export the library.');
            } finally {
              exp.disabled = false;
            }
          };
          if (big > 300 * 1048576 && typeof window.askConfirm === 'function') {
            exp.disabled = false;
            window.askConfirm('Large export', 'This file may be several hundred MB. Continue?', function () {
              exp.disabled = true;
              run();
            });
          } else {
            await run();
          }
        } catch (e) {
          exp.disabled = false;
          setMsg((e && e.message) || 'Could not export the library.');
        }
      });
    }
    if (imp && inp) {
      imp.addEventListener('click', function () { inp.click(); });
      inp.addEventListener('change', async function () {
        var f = inp.files && inp.files[0];
        inp.value = '';
        if (!f) return;
        setMsg('Importing ' + f.name + '\u2026');
        try {
          await importFile(f);
        } catch (e) {
          setMsg((e && e.message) || 'Could not import that file.');
        }
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();

  window.ioliteLibIO = { exportFiles: exportFiles, importFile: importFile };
  window.ioliteLibIOPure = { encodeHeader: encodeHeader, decodeHeader: decodeHeader, layout: layout };
})();
