/* This file is both the UI and its local worker. No archive bytes cross the network. */
(() => {
  'use strict';
  const MAX = 1500 * 1000 * 1000, BAD = 'This file is damaged or not a valid archive.';
  const dec = new TextDecoder();
  const fail = (s = BAD) => { throw new Error(s); };
  const u16 = (a, p) => new DataView(a.buffer, a.byteOffset, a.byteLength).getUint16(p, true);
  const u32 = (a, p) => new DataView(a.buffer, a.byteOffset, a.byteLength).getUint32(p, true);
  const str = (a) => dec.decode(a).split('\0')[0];
  const sig = (a, b) => b.every((v, i) => a[i] === v);
  const tooBig = () => fail('This archive exceeds the 1.5 GB unpacked limit. Try a smaller archive.');
  // Flatten traversal segments and Windows-specific special names before any write.
  function safe(s) {
    return s.replace(/\\/g, '/').split('/').filter(p => p && p !== '.' && p !== '..').map(p => {
      let n = p.replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_').replace(/[. ]+$/g, '');
      if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(n)) n = '_' + n;
      return n || '_';
    }).join('/');
  }
  function kind(a) {
    if (sig(a, [0x37,0x7a,0xbc,0xaf,0x27,0x1c])) return '7z';
    if (sig(a, [0x52,0x61,0x72,0x21,0x1a,0x07])) return 'RAR';
    if (sig(a, [0x42,0x5a,0x68])) return 'bzip2';
    if (sig(a, [0xfd,0x37,0x7a,0x58,0x5a,0])) return 'xz';
    if (sig(a, [0x50,0x4b,3,4]) || sig(a, [0x50,0x4b,5,6]) || sig(a,[0x50,0x4b,7,8])) return 'zip';
    if (sig(a, [0x1f,0x8b])) return 'gz';
    if (isTar(a)) return 'tar';
    return '';
  }
  function tarNum(a) {
    // GNU base-256 positive numbers are accepted without losing integer precision.
    if (a[0] & 128) {
      if (a[0] & 64) fail();
      let n = a[0] & 63;
      for (let i = 1; i < a.length; i++) { n = n * 256 + a[i]; if (!Number.isSafeInteger(n)) fail(); }
      return n;
    }
    const s = str(a).trim();
    if (s && !/^[0-7]+$/.test(s)) fail();
    const n = parseInt(s || '0', 8);
    if (!Number.isSafeInteger(n)) fail();
    return n;
  }
  function tarSum(a) {
    if (a.length < 512) return false;
    let n = 0;
    for (let i = 0; i < 512; i++) n += (i >= 148 && i < 156) ? 32 : a[i];
    try { return n === tarNum(a.subarray(148,156)); } catch { return false; }
  }
  function isTar(a) {
    return a.length >= 512 && (tarSum(a) || (a.length >= 1024 && a.subarray(0,1024).every(v => v === 0)));
  }
  // CRC checks detect damaged payloads which DEFLATE itself can still decode.
  const ct = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let n = i; for (let j = 0; j < 8; j++) n = (n & 1) ? 0xedb88320 ^ (n >>> 1) : n >>> 1; ct[i] = n; }
  function crc(a) { let n = -1; for (const v of a) n = ct[(n ^ v) & 255] ^ (n >>> 8); return (n ^ -1) >>> 0; }

  if (typeof document === 'undefined') {
    importScripts('/static/fflate.min.js');
    let cur = null;
    const stack = [];
    function bounded(a, mode, max) {
      const out = []; let n = 0;
      const f = new fflate[mode]((v) => {
        n += v.length;
        if (n > MAX) tooBig();
        if (n > max) fail();
        out.push(v.slice());
      });
      // A single-file gzip is intentional; concatenated members need separate CRCs.
      if (mode === 'Gunzip') f.onmember = () => fail('Multi-member gzip is not supported. Use a single-file gzip or tar.gz.');
      for (let p = 0; p < a.length; p += 16384) f.push(a.subarray(p, p + 16384), p + 16384 >= a.length);
      const b = new Uint8Array(n); let p = 0;
      for (const v of out) { b.set(v, p); p += v.length; }
      return b;
    }
    // Locate EOCD, then validate every central record before exposing any entry.
    function zipIndex(a) {
      let end = -1;
      for (let p = a.length - 22; p >= Math.max(0, a.length - 65557); p--) {
        if (u32(a,p) === 0x06054b50 && p + 22 + u16(a,p+20) === a.length) { end = p; break; }
      }
      if (end < 0) fail();
      const n = u16(a,end+10), len = u32(a,end+12), start = u32(a,end+16);
      if (n === 65535 || len === 0xffffffff || start === 0xffffffff) fail('ZIP64 archives are not supported. Try a standard ZIP archive.');
      if (u16(a,end+4) || u16(a,end+6) || u16(a,end+8) !== n) fail('Split ZIP archives are not supported. Combine the parts first.');
      if (start + len !== end) fail();
      const es = []; let p = start, total = 0, skip = 0;
      for (let i = 0; i < n; i++) {
        if (p + 46 > end || u32(a,p) !== 0x02014b50) fail();
        const flag = u16(a,p+8), method = u16(a,p+10), cs = u32(a,p+20), size = u32(a,p+24);
        const nl = u16(a,p+28), xl = u16(a,p+30), cl = u16(a,p+32), off = u32(a,p+42);
        if (flag & 0x41) fail('This ZIP is password-protected. Remove its password in another app, then open it here.');
        if (p + 46 + nl + xl + cl > end || u16(a,p+34)) fail();
        if ([cs,size,off].includes(0xffffffff)) fail('ZIP64 archives are not supported. Try a standard ZIP archive.');
        total += size; if (total > MAX) tooBig();
        if (method !== 0 && method !== 8) fail('This ZIP uses an unsupported compression method. Re-save it as a standard ZIP.');
        let name = (flag & 2048) ? dec.decode(a.subarray(p+46,p+46+nl)) : cp437(a.subarray(p+46,p+46+nl));
        // Info-ZIP Unicode paths are used only when their original-name CRC matches.
        for (let q = p+46+nl; q < p+46+nl+xl;) {
          if (q+4 > p+46+nl+xl) fail();
          const type = u16(a,q), l = u16(a,q+2), e = q+4+l;
          if (e > p+46+nl+xl) fail();
          if (type === 0x7075 && l >= 5 && a[q+4] === 1 && u32(a,q+5) === crc(a.subarray(p+46,p+46+nl))) name = dec.decode(a.subarray(q+9,e));
          q = e;
        }
        const mode = u32(a,p+38) >>> 16, type = mode & 0xf000;
        const dir = /[\\/]$/.test(name) || type === 0x4000;
        if (type && type !== 0x8000 && type !== 0x4000) skip++;
        else {
          if (off + 30 > start || u32(a,off) !== 0x04034b50) fail();
          if ((u16(a,off+6) & 0x41) || u16(a,off+8) !== method) fail();
          const pos = off + 30 + u16(a,off+26) + u16(a,off+28);
          if (pos + cs > start) fail();
          es.push({path:name, size:dir ? 0 : size, dir, pos, cs, method, crc:u32(a,p+16)});
        }
        p += 46 + nl + xl + cl;
      }
      if (p !== end) fail();
      return {es, raw:a, type:'ZIP', skip};
    }
    function cp437(a) {
      const chars = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
      return Array.from(a, v => v < 128 ? String.fromCharCode(v) : chars[v-128]).join('');
    }
    // Pax record lengths count bytes, which matters for non-ASCII filenames.
    function pax(a) {
      const out = Object.create(null); let p = 0;
      while (p < a.length) {
        let q = p; while (q < a.length && a[q] !== 32) q++;
        const t = dec.decode(a.subarray(p,q));
        if (!/^\d+$/.test(t)) fail();
        const len = Number(t), e = p + len;
        if (!Number.isSafeInteger(len) || len <= q-p+1 || e > a.length || a[e-1] !== 10) fail();
        const s = dec.decode(a.subarray(q+1,e-1)), k = s.indexOf('=');
        if (k < 1) fail();
        out[s.slice(0,k)] = s.slice(k+1); p = e;
      }
      return out;
    }
    // Walk 512-byte TAR records, carrying metadata forward to the next entry.
    function tarIndex(a) {
      const es = []; let p = 0, total = 0, skip = 0, long = '', ext = {}, global = {}, ended = false;
      while (p + 512 <= a.length) {
        const h = a.subarray(p,p+512);
        if (h.every(v => v === 0)) {
          if (p+1024 > a.length || !a.subarray(p+512,p+1024).every(v => v === 0)) fail();
          ended = true; break;
        }
        if (!tarSum(h)) fail();
        const type = String.fromCharCode(h[156] || 48), x = {...global, ...ext};
        let size = tarNum(h.subarray(124,136));
        if (!['x','g','L','K'].includes(type) && x.size !== undefined) {
          if (!/^\d+$/.test(x.size)) fail();
          size = Number(x.size);
        }
        if (!Number.isSafeInteger(size) || size < 0) fail();
        total += size; if (total > MAX) tooBig();
        const pos = p + 512, end = pos + size;
        if (end > a.length) fail();
        let name = str(h.subarray(0,100));
        if (str(h.subarray(257,263)) === 'ustar' && h[262] === 0) {
          const pre = str(h.subarray(345,500)); if (pre) name = pre + '/' + name;
        }
        if (type === 'L') long = str(a.subarray(pos,end)).replace(/\n$/, '');
        else if (type === 'x') ext = pax(a.subarray(pos,end));
        else if (type === 'g') global = {...global, ...pax(a.subarray(pos,end))};
        else if (type !== 'K') {
          if (Object.keys(x).some(k => k.startsWith('GNU.sparse')) || type === 'S') fail('Sparse TAR files are not supported. Re-save without sparse entries.');
          name = x.path || long || name;
          // Links, devices, FIFOs, and other special entries never become files.
          if (['0','5','7'].includes(type)) {
            es.push({path:name, dir:type === '5', size:type === '5' ? 0 : size, pos, cs:size, method:0});
          } else skip++;
          long = ''; ext = {};
        }
        p = pos + Math.ceil(size/512)*512;
        if (es.length > 100000) fail('This archive has too many entries. Try fewer than 100,000.');
      }
      if (!ended) fail();
      return {es, raw:a, type:'TAR', skip};
    }
    // Container detection is entirely byte-based; extensions only name gzip output.
    function parse(a, name) {
      const k = kind(a); let ctx;
      if (['7z','RAR','bzip2','xz'].includes(k)) fail(k + ' archives aren’t supported yet. Try ZIP, TAR or GZ instead.');
      if (k === 'zip') ctx = zipIndex(a);
      else if (k === 'tar') ctx = tarIndex(a);
      else if (k === 'gz') {
        if (a.length < 18 || a[2] !== 8 || (a[3] & 224)) fail();
        const expected = u32(a,a.length-4); if (expected > MAX) tooBig();
        const b = bounded(a,'Gunzip',expected);
        if (b.length !== expected || crc(b) !== u32(a,a.length-8)) fail();
        if (isTar(b)) { ctx = tarIndex(b); ctx.type = 'TAR.GZ'; }
        else {
          let n = name.replace(/\.(gz|gzip)$/i,'') || 'unpacked-file', p = 10;
          if (a[3] & 4) { if (p+2 > a.length-8) fail(); p += 2 + u16(a,p); }
          if (a[3] & 8) { let q = p; while (q < a.length-8 && a[q]) q++; if (q >= a.length-8) fail(); n = Array.from(a.subarray(p,q),v => String.fromCharCode(v)).join('') || n; }
          ctx = {es:[{path:n, size:b.length, dir:false, pos:0, cs:b.length, method:0}],raw:b,type:'GZ',skip:0};
        }
      } else fail();
      // Reject collisions after sanitizing so no file can silently overwrite another.
      const paths = new Map(); let total = 0;
      ctx.es = ctx.es.filter(e => { e.path = safe(e.path); return !!e.path; });
      for (let i = 0; i < ctx.es.length; i++) {
        const e = ctx.es[i]; e.id = i;
        if (paths.has(e.path)) {
          if (e.dir && paths.get(e.path).dir) { e.duplicate = true; continue; }
          fail('Some archive paths collide after sanitizing. Rename those entries in another app first.');
        }
        paths.set(e.path,e); total += e.size; if (total > MAX) tooBig();
      }
      for (const e of ctx.es) {
        const parts = e.path.split('/'); parts.pop();
        while (parts.length) { const n = paths.get(parts.join('/')); if (n && !n.dir) fail('This archive has conflicting file and folder paths.'); parts.pop(); }
      }
      ctx.es = ctx.es.filter(e => !e.duplicate); ctx.name = name; ctx.size = a.length;
      ctx.total = total; return ctx;
    }
    // Inflate only a requested file, then check its exact length and CRC.
    function extract(id) {
      const e = cur.es.find(e => e.id === id); if (!e || e.dir) fail();
      const a = cur.raw.subarray(e.pos,e.pos+e.cs);
      const b = e.method === 8 ? bounded(a,'Inflate',e.size) : a.slice();
      if (b.length !== e.size || (e.crc !== undefined && crc(b) !== e.crc)) fail();
      return b;
    }
    function meta() { return {name:cur.name,size:cur.size,total:cur.total,type:cur.type,skip:cur.skip,depth:stack.length,es:cur.es.map(({path,size,dir,id}) => ({path,size,dir,id}))}; }
    // Feed files to a streaming ZIP encoder one at a time to avoid duplicate buffers.
    function pack(ids, prefix) {
      const chunks = []; let n = 0;
      const zip = new fflate.Zip((err, a) => { if (err) throw err; n += a.length; chunks.push(a); });
      for (const id of ids) {
        const e = cur.es.find(e => e.id === id); if (!e) fail();
        const path = safe(prefix ? e.path.slice(prefix.length) : e.path); if (!path) continue;
        const f = new fflate.ZipDeflate(path + (e.dir ? '/' : ''), {level:6}); zip.add(f);
        const b = e.dir ? new Uint8Array(0) : extract(e.id);
        if (!b.length) f.push(b,true);
        for (let p = 0; p < b.length; p += 65536) f.push(b.subarray(p,p+65536), p+65536 >= b.length);
      }
      zip.end(); const out = new Uint8Array(n); let p = 0;
      for (const a of chunks) { out.set(a,p); p += a.length; } return out;
    }
    // Validate the complete queue before reading bytes. Never silently overwrite paths.
    function packingEntries(es, format) {
      if (!es.length) fail('Add files before creating an archive.');
      if (es.length > 60000) fail('This archive has too many entries. Use at most 60,000 files.');
      if (!['zip','gz'].includes(format)) fail('Choose ZIP or GZIP for this archive.');
      if (format === 'gz' && es.length !== 1) fail('GZIP packs one file. Choose ZIP for multiple files or folders.');
      const paths = new Map(), dirs = new Map(); let total = 0;
      const out = es.map(e => {
        const path = safe(e.path);
        if (!path || new TextEncoder().encode(path).length > 65535) fail('An archive path is empty or too long. Rename that file first.');
        if (!(e.file instanceof Blob)) fail('A file in this archive is unavailable. Choose it again.');
        total += e.file.size; if (total > MAX) tooBig();
        const key = path.toLowerCase();
        if (paths.has(key)) fail('Some archive paths collide after sanitizing. Remove or rename those files first.');
        paths.set(key,path);
        const parts = path.split('/'); parts.pop();
        while (parts.length) {
          const dir = parts.join('/'), k = dir.toLowerCase();
          if (dirs.has(k) && dirs.get(k) !== dir) fail('Some archive folder paths differ only by letter case. Rename them first.');
          dirs.set(k,dir); parts.pop();
        }
        return {path,file:e.file};
      });
      for (const k of dirs.keys()) if (paths.has(k)) fail('This archive has conflicting file and folder paths. Rename those files first.');
      return {es:out,total};
    }
    // File slices bound input memory; compression runs off the UI thread with local fflate.
    async function createArchive(es, format, rid) {
      const queue = packingEntries(es,format), chunks = []; let n = 0, done = 0;
      const collect = a => { n += a.length; if (n > MAX) tooBig(); chunks.push(a); };
      const zip = format === 'zip' ? new fflate.Zip((err,a) => { if (err) throw err; collect(a); }) : null;
      for (const e of queue.es) {
        // Gzip FNAME is Latin-1. Use the output filename as fallback for Unicode names.
        const name = e.path.split('/').pop();
        const f = zip ? new fflate.ZipDeflate(e.path,{level:6}) : new fflate.Gzip({level:6,...(/^[\x20-\x7e]+$/.test(name) ? {filename:name} : {})},collect);
        if (zip) zip.add(f);
        if (!e.file.size) f.push(new Uint8Array(0),true);
        for (let pos = 0; pos < e.file.size; pos += 262144) {
          const a = new Uint8Array(await e.file.slice(pos,pos+262144).arrayBuffer());
          f.push(a,pos+a.length >= e.file.size); done += a.length;
          self.postMessage({rid,progress:queue.total ? Math.floor(done/queue.total*100) : 100});
        }
      }
      if (zip) zip.end();
      return new Blob(chunks,{type:zip ? 'application/zip' : 'application/gzip'});
    }
    self.onmessage = async ({data:m}) => {
      try {
        let out;
        if (m.op === 'open') { const next = parse(new Uint8Array(m.buf),m.name); stack.length = 0; cur = next; out = meta(); }
        if (m.op === 'nested') {
          if (stack.length >= 8) fail('Eight nested archives is the limit. Download this archive to open it separately.');
          const e = cur.es.find(e => e.id === m.id), next = parse(extract(m.id),e.path.split('/').pop());
          stack.push(cur); cur = next; out = meta();
        }
        if (m.op === 'back') { if (stack.length) cur = stack.pop(); out = meta(); }
        if (m.op === 'extract') out = extract(m.id);
        if (m.op === 'zip') out = pack(m.ids,m.prefix || '');
        if (m.op === 'check-create') { packingEntries(m.es,'zip'); out = true; }
        if (m.op === 'create') out = await createArchive(m.es,m.format,m.rid);
        if (m.op === 'reset') { cur = null; stack.length = 0; out = true; }
        self.postMessage({rid:m.rid,out}, out instanceof Uint8Array ? [out.buffer] : []);
      } catch (err) { self.postMessage({rid:m.rid,error:err.message && /archive|ZIP|TAR|gzip|paths|entries|compression|password|limit/i.test(err.message) ? err.message : BAD}); }
    };
    return;
  }

  const $ = s => document.querySelector(s), el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
  const fmt = n => n < 1000 ? n + ' B' : n < 1e6 ? (n/1000).toFixed(1) + ' KB' : n < 1e9 ? (n/1e6).toFixed(1) + ' MB' : (n/1e9).toFixed(2) + ' GB';
  const coll = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
  let w, rid = 0, ctx, selected = new Set(), expanded = new Set(), folders = new Map(), roots = [], visible = [], pv = null, seq = 0, obj = null, installEvent = null, dragN = 0, locked = false;
  const pending = new Map();
  function worker() {
    w = new Worker('/static/app.js');
    w.onmessage = ({data:m}) => { if (m.progress !== undefined) { $('#busy-label').textContent = 'Creating your archive… ' + m.progress + '%'; return; } const p = pending.get(m.rid); if (!p) return; pending.delete(m.rid); if (m.error) p.reject(new Error(m.error)); else p.resolve(m.out); };
    w.onerror = () => { for (const p of pending.values()) p.reject(new Error('Your browser could not process this archive. Try a smaller one or reopen the app.')); pending.clear(); ctx = null; $('#archive').hidden = true; $('#landing').hidden = !$('#packing').hidden; w.terminate(); worker(); };
  }
  worker();
  // Measure the sticky offset so phone safe-area padding is included.
  new ResizeObserver(() => document.documentElement.style.setProperty('--head-h',$('.site-head').getBoundingClientRect().height + 'px')).observe($('.site-head'));
  function call(op, data = {}) { return new Promise((resolve,reject) => { const id = ++rid; pending.set(id,{resolve,reject}); w.postMessage({op,rid:id,...data},data.buf ? [data.buf] : []); }); }
  function toast(txt, error = false) { const e = el('div','toast' + (error ? ' error' : ''),txt); e.setAttribute('role',error ? 'alert' : 'status'); $('#toasts').append(e); setTimeout(() => e.remove(),6500); }
  async function busy(label, fn) {
    if (locked) return; locked = true;
    $('#busy-label').textContent = label; $('#busy').hidden = false; $('#main').inert = true; $('.site-head').inert = true;
    try { return await fn(); } catch (err) { if (err.name !== 'AbortError') toast(err.message || BAD,true); }
    finally { $('#busy').hidden = true; $('#main').inert = false; $('.site-head').inert = false; locked = false; }
  }
  async function openFile(file) {
    if (!file) return;
    if ($('#preview').open) closePreview();
    await busy('Opening your archive…',async () => {
      if (file.size > MAX) fail('This file is too large for Zipper’s 1.5 GB browser limit. Try a smaller archive.');
      const next = await call('open',{buf:await file.arrayBuffer(),name:file.name}); showArchive(next);
    });
  }
  function showArchive(next) {
    ctx = next; selected = new Set(); expanded = new Set(); $('#search').value = '';
    $('#packing').hidden = true; $('#drag-title').textContent = 'Drop an archive.'; $('#mode-open').setAttribute('aria-pressed','true'); $('#mode-pack').setAttribute('aria-pressed','false'); $('#landing').hidden = true; $('#archive').hidden = false; $('#back').hidden = !ctx.depth;
    $('#archive-title').textContent = ctx.name;
    const fs = ctx.es.filter(e => !e.dir);
    $('#archive-meta').textContent = fs.length.toLocaleString() + ' files · ' + fmt(ctx.total) + ' unpacked · ' + fmt(ctx.size) + ' archive · ' + ctx.type;
    document.title = ctx.name + ' — Zipper';
    folders = new Map(); roots = [];
    function folder(path) {
      if (folders.has(path)) return folders.get(path);
      const ps = path.split('/'), name = ps.pop(), parent = ps.join('/');
      const f = {path,name,dir:true,kids:[],ids:[],size:0}; folders.set(path,f);
      (parent ? folder(parent).kids : roots).push(f); return f;
    }
    for (const e of ctx.es) {
      const ps = e.path.split('/'); e.name = ps.pop(); e.parent = ps.join('/');
      if (e.dir) folder(e.path);
      else (e.parent ? folder(e.parent).kids : roots).push(e);
    }
    // Compute folder totals once; subsequent selection updates reuse descendant ids.
    function sort(xs) {
      xs.sort((a,b) => Number(b.dir)-Number(a.dir) || coll.compare(a.name,b.name));
      for (const f of xs.filter(e => e.dir)) {
        sort(f.kids);
        for (const e of f.kids) { f.size += e.size; f.ids.push(...(e.dir ? e.ids : [e.id])); }
        if (fs.length <= 250) expanded.add(f.path);
      }
    }
    sort(roots); render(); window.scrollTo(0,0);
    if (ctx.skip) toast(ctx.skip + ' link or special entries skipped for safety.');
  }
  function idsFor(e) { return e.dir ? e.ids : [e.id]; }
  function checkbox(ids, label) {
    const b = el('input'); b.type = 'checkbox'; b.className = 'row-check'; b.setAttribute('aria-label','Select ' + label);
    const n = ids.reduce((n,id) => n + Number(selected.has(id)),0);
    b.checked = !!ids.length && n === ids.length; b.indeterminate = n > 0 && n < ids.length; b.disabled = !ids.length;
    b.onchange = () => { for (const id of ids) { if (b.checked) selected.add(id); else selected.delete(id); } render(); };
    return b;
  }
  function render() {
    if (!ctx) return;
    const query = $('#search').value.trim().toLowerCase(), list = [];
    if (query) {
      for (const e of ctx.es.filter(e => !e.dir).sort((a,b) => coll.compare(a.path,b.path))) if (e.path.toLowerCase().includes(query)) list.push({e,depth:0});
    } else {
      function walk(xs, depth) { for (const e of xs) { list.push({e,depth}); if (e.dir && expanded.has(e.path)) walk(e.kids,depth+1); } }
      walk(roots,0);
    }
    const rows = list.slice(0,3000); visible = rows.filter(r => !r.e.dir).map(r => r.e);
    const frag = document.createDocumentFragment();
    for (const {e,depth} of rows) {
      const row = el('div','row' + (e.dir ? ' folder' : '')); row.setAttribute('role','listitem'); row.dataset.path = e.path;
      const check = el('label','check-wrap'); check.append(checkbox(idsFor(e),e.path));
      const btn = el('button','row-main'); btn.style.paddingLeft = Math.min(depth,5)*12 + 'px'; btn.title = e.path;
      if (e.dir) btn.setAttribute('aria-expanded',expanded.has(e.path) ? 'true' : 'false');
      const ext = e.name.includes('.') ? e.name.split('.').pop().slice(0,4).toUpperCase() : 'FILE';
      btn.append(el('span','file-icon',e.dir ? (expanded.has(e.path) ? '▾' : '▸') : ext));
      const text = el('span','row-text'); text.append(el('span','row-name',e.name));
      if (e.dir) text.append(el('span','row-sub',e.ids.length.toLocaleString() + ' files'));
      else if (query) text.append(el('span','row-sub',e.parent || '/'));
      btn.append(text);
      btn.onclick = () => { if (e.dir) { if (expanded.has(e.path)) expanded.delete(e.path); else expanded.add(e.path); render(); } else preview(e); };
      const dl = el('button','icon-btn','↓'); dl.setAttribute('aria-label','Download ' + e.path); dl.onclick = () => e.dir ? downloadZip(e.ids,e.path+'/',e.name+'.zip') : downloadFile(e);
      row.append(check,btn,el('span','row-size',fmt(e.size)),dl); frag.append(row);
    }
    $('#rows').replaceChildren(frag); $('#empty').hidden = !!rows.length; $('#empty').textContent = query ? 'No files match your search.' : 'This archive is empty.';
    $('#limit').hidden = list.length <= 3000; $('#shown').textContent = selected.size ? selected.size.toLocaleString() + ' selected' : rows.length.toLocaleString() + (query ? ' results' : ' items');
    $('#list-label').textContent = query ? 'Search results' : 'Name';
    const n = ctx.es.filter(e => !e.dir).length;
    $('#all').checked = n > 0 && selected.size === n; $('#all').indeterminate = selected.size > 0 && selected.size < n; $('#all').disabled = !n;
    $('#download').textContent = selected.size ? 'Download selected (' + selected.size + ') ↓' : 'Download all ↓';
    $('#download').disabled = !ctx.es.length; $('#save').hidden = !('showDirectoryPicker' in window); $('#save').disabled = !n;
  }
  function dlBlob(b, name) {
    const url = URL.createObjectURL(b), a = el('a'); a.href = url; a.download = safe(name).split('/').pop() || 'download'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url),60000);
  }
  async function downloadFile(e) { await busy('Getting your file ready…',async () => dlBlob(new Blob([await call('extract',{id:e.id})]),e.name)); }
  async function downloadZip(ids, prefix = '', name) {
    await busy('Packing your download…',async () => {
      const dirs = ctx.es.filter(e => e.dir && (!prefix || e.path.startsWith(prefix)));
      const a = await call('zip',{ids:[...ids,...(selected.size && !prefix ? [] : dirs.map(e => e.id))],prefix});
      dlBlob(new Blob([a],{type:'application/zip'}),name || ctx.name.replace(/\.[^.]+$/,'') + '-unpacked.zip');
    });
  }
  async function saveFolder() {
    // Invoke the picker before asynchronous work to preserve its user activation.
    let root; try { root = await window.showDirectoryPicker({mode:'readwrite'}); } catch (e) { if (e.name !== 'AbortError') toast(e.message,true); return; }
    await busy('Saving files to your folder…',async () => {
      const fs = ctx.es.filter(e => !e.dir && (!selected.size || selected.has(e.id)));
      for (const e of fs) {
        const ps = safe(e.path).split('/').filter(p => p && p !== '.' && p !== '..'), name = ps.pop(); if (!name) continue;
        let dir = root;
        for (const p of ps) dir = await dir.getDirectoryHandle(p,{create:true});
        const b = await call('extract',{id:e.id}), h = await dir.getFileHandle(name,{create:true}), wr = await h.createWritable();
        try { await wr.write(b); await wr.close(); } catch (err) { await wr.abort().catch(() => {}); throw err; }
      }
      toast(fs.length + ' files saved.');
    });
  }
  let queue = [], made = null;
  function packMode(on, focus = true) {
    if (locked) return;
    $('#packing').hidden = !on; $('#landing').hidden = on || !!ctx; $('#archive').hidden = on || !ctx;
    $('#mode-pack').setAttribute('aria-pressed',String(on)); $('#mode-open').setAttribute('aria-pressed',String(!on));
    $('#drag-title').textContent = on ? 'Drop files. Pack them.' : 'Drop an archive.';
    document.title = on ? 'Create an archive — Zipper' : ctx ? ctx.name + ' — Zipper' : 'Zipper — a little less zipped';
    if (on && focus) $('#pack-title').focus();
  }
  function clearMade() { made = null; $('#pack-result').hidden = true; }
  function renderQueue() {
    const total = queue.reduce((n,e) => n+e.file.size,0), frag = document.createDocumentFragment();
    $('#pack-summary').textContent = queue.length ? queue.length.toLocaleString() + ' files · ' + fmt(total) : 'No files yet';
    for (const e of queue.slice(0,3000)) {
      const row = el('li','pack-row'), path = el('span','pack-path',e.path), rm = el('button','icon-btn','×');
      rm.type = 'button'; rm.setAttribute('aria-label','Remove ' + e.path);
      rm.onclick = () => {
        const i = queue.indexOf(e); queue.splice(i,1); clearMade(); renderQueue();
        const next = $('#pack-rows').children[Math.min(i,2999)]?.querySelector('button');
        (next || $('#pack-add')).focus();
      };
      row.append(path,el('span','row-size',fmt(e.file.size)),rm); frag.append(row);
    }
    $('#pack-rows').replaceChildren(frag); $('#pack-empty').hidden = !!queue.length; $('#pack-clear').disabled = !queue.length;
    $('#pack-limit').hidden = queue.length <= 3000;
    const gz = $('#pack-format').value === 'gz';
    $('#pack-create').disabled = !queue.length || (gz && queue.length !== 1);
    $('#pack-create').textContent = 'Create and download .' + (gz ? 'gz' : 'zip') + ' ↓';
    $('#pack-format-note').textContent = gz ? 'GZIP accepts exactly one file and does not keep folder paths. Choose ZIP for folders or multiple files.' : 'ZIP keeps folder paths. No password is added.';
  }
  async function addFiles(files) {
    if (!files.length) return;
    await busy('Checking your files…',async () => {
      const added = Array.from(files,file => ({path:safe(file.webkitRelativePath || file.name),file})), next = [...queue,...added];
      // Worker validation is shared with creation and does not read file contents.
      await call('check-create',{es:next});
      queue = next; clearMade(); renderQueue();
      if (added.some((e,i) => e.path !== (files[i].webkitRelativePath || files[i].name))) toast('Some paths were made safe. Review the names in your queue.');
    });
  }
  // The native dialog contains focus, supports Escape, and keeps archive state intact.
  const tools = $('#tools');
  $('#tools-open').onclick = () => {
    if (locked) return;
    tools.showModal(); $('#tools-open').setAttribute('aria-expanded','true');
  };
  $('#tools-close').onclick = () => tools.close();
  tools.addEventListener('close',() => $('#tools-open').setAttribute('aria-expanded','false'));
  tools.addEventListener('click',ev => { if (ev.target === tools) {
    const r = tools.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) tools.close();
  } });
  for (const btn of document.querySelectorAll('[data-tool]')) btn.onclick = () => {
    if (locked) return;
    const tool = btn.dataset.tool;
    if (tools.open) tools.close();
    $('#convert-note').hidden = tool !== 'convert';
    if (tool === 'zip' || tool === 'gz') {
      packMode(true); $('#pack-format').value = tool; renderQueue();
    } else {
      packMode(false);
      // Open the native picker in this click, preserving browser user activation.
      $('#picker').click();
    }
  };
  $('#mode-pack').onclick = () => { $('#convert-note').hidden = true; packMode(true); }; $('#mode-open').onclick = () => { $('#convert-note').hidden = true; packMode(false); };
  $('#pack-add').onclick = () => $('#pack-picker').click(); $('#pack-folder').onclick = () => $('#pack-dir').click();
  for (const id of ['#pack-picker','#pack-dir']) $(id).onchange = async () => { const files = Array.from($(id).files); $(id).value = ''; await addFiles(files); };
  if (!('webkitdirectory' in $('#pack-dir'))) { $('#pack-folder').hidden = true; $('#pack-folder-note').textContent = 'This browser supports adding files. Use a browser with folder selection to keep folder paths.'; }
  $('#pack-clear').onclick = () => { queue = []; clearMade(); renderQueue(); $('#pack-add').focus(); };
  $('#pack-format').onchange = renderQueue;
  $('#pack-form').onsubmit = ev => {
    ev.preventDefault();
    busy('Creating your archive…',async () => {
      const format = $('#pack-format').value, base = safe($('#pack-name').value.trim()).split('/').pop()?.replace(/\.(zip|gz)$/i,'');
      if (!base) fail('Choose a name for your archive.');
      const blob = await call('create',{es:queue,format});
      made = {blob,name:base + '.' + format}; dlBlob(blob,made.name);
      $('#pack-done').textContent = made.name + ' · ' + fmt(blob.size) + ' · Ready to download.';
      $('#pack-result').hidden = false;
    });
  };
  $('#pack-again').onclick = () => made && dlBlob(made.blob,made.name);
  $('#pack-view').onclick = () => made && openFile(new File([made.blob],made.name));
  const types = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',avif:'image/avif',bmp:'image/bmp',ico:'image/x-icon',svg:'image/svg+xml',mp4:'video/mp4',webm:'video/webm',ogv:'video/ogg',mov:'video/quicktime',mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',oga:'audio/ogg',m4a:'audio/mp4',flac:'audio/flac',aac:'audio/aac',pdf:'application/pdf'};
  function fileType(e,a) {
    const ext = e.name.split('.').pop().toLowerCase();
    // Active document formats always use textContent, regardless of MIME guesses.
    if (['html','htm','xhtml','xml','mhtml'].includes(ext)) return 'text';
    if (types[ext]) return types[ext];
    if (sig(a,[137,80,78,71,13,10,26,10])) return 'image/png';
    if (sig(a,[255,216,255])) return 'image/jpeg';
    if (sig(a,[37,80,68,70,45])) return 'application/pdf';
    if (/^(txt|md|csv|tsv|json|js|mjs|cjs|ts|tsx|jsx|css|py|sh|rb|go|rs|c|h|cpp|java|kt|swift|sql|yaml|yml|toml|ini|conf|log|rtf|srt|vtt|tex|bat|ps1)$/i.test(ext)) return 'text';
    const chunk = a.subarray(0,8192);
    if (chunk.length && !chunk.some(v => v === 0 || (v < 32 && ![9,10,12,13,27].includes(v)))) {
      try { new TextDecoder('utf-8',{fatal:true}).decode(chunk, {stream:true}); return 'text'; } catch { /* Non-UTF8 bytes get a safe hex preview. */ }
    }
    return 'binary';
  }
  function cleanupPreview() { seq++; if (obj) { URL.revokeObjectURL(obj); obj = null; } $('#preview-body').replaceChildren(); }
  function closePreview(fromPop = false) {
    if (!$('#preview').open) return;
    cleanupPreview(); $('#preview').close(); pv = null;
    document.body.append($('#toasts'),$('#busy'));
    if (!fromPop && history.state && history.state.zipperPreview) history.back();
  }
  async function preview(e, push = true) {
    if (locked) return;
    cleanupPreview(); const token = seq; pv = e;
    $('#preview-title').textContent = e.name; $('#preview-path').textContent = e.path + ' · ' + fmt(e.size);
    $('#nested').hidden = true; $('#preview-body').append(el('span','spinner'));
    if (!$('#preview').open) { $('#preview').showModal(); $('#preview').append($('#toasts'),$('#busy')); if (push) history.pushState({zipperPreview:true},''); }
    const i = visible.findIndex(f => f.id === e.id);
    $('#preview-count').textContent = (i+1) + ' / ' + visible.length;
    $('#prev').disabled = i <= 0; $('#next').disabled = i < 0 || i >= visible.length-1;
    try {
      const a = await call('extract',{id:e.id}); if (seq !== token) return;
      $('#preview-body').replaceChildren();
      const k = kind(a); $('#nested').hidden = !['zip','tar','gz'].includes(k);
      const t = fileType(e,a);
      if (t === 'text' || t === 'binary') {
        const box = el('div','text-preview');
        if (t === 'text' && a.length > 2*1024*1024) box.append(el('p','preview-notice','Preview truncated at 2 MB. Download the file for its full contents.'));
        if (t === 'binary') box.append(el('p','preview-notice','Binary file · first ' + Math.min(a.length,192) + ' bytes. Download to open in a compatible app.'));
        let text = dec.decode(a.subarray(0,2*1024*1024));
        if (t === 'binary') {
          const lines = [];
          for (let p = 0; p < Math.min(a.length,192); p += 16) {
            const b = a.subarray(p,Math.min(p+16,192));
            lines.push(p.toString(16).padStart(6,'0') + '  ' + Array.from(b,v => v.toString(16).padStart(2,'0')).join(' ').padEnd(47,' ') + '  ' + Array.from(b,v => v>=32 && v<127 ? String.fromCharCode(v) : '.').join(''));
          }
          text = lines.join('\n') || '(empty file)';
        }
        box.append(el('pre','',text)); $('#preview-body').append(box);
      } else {
        obj = URL.createObjectURL(new Blob([a],{type:t}));
        const tag = t.startsWith('image/') ? 'img' : t.startsWith('video/') ? 'video' : t.startsWith('audio/') ? 'audio' : 'iframe';
        const media = el(tag); media.src = obj;
        if (tag === 'img') media.alt = e.name;
        if (tag === 'video' || tag === 'audio') { media.controls = true; media.preload = 'metadata'; }
        // SVG only enters an image context; HTML never enters an iframe.
        if (tag === 'iframe') { media.title = 'PDF preview: ' + e.name; /* The blob has an explicit PDF MIME type, never text/html. */ }
        media.onerror = () => { if (token === seq) $('#preview-body').replaceChildren(el('p','media-error','This browser cannot preview this file, or the file is damaged. Download it to open in another app.')); };
        $('#preview-body').append(media);
      }
    } catch (err) { if (seq === token) { $('#preview-body').replaceChildren(el('p','media-error',err.message || BAD)); toast(err.message || BAD,true); } }
  }
  function step(n) { if (!pv) return; const i = visible.findIndex(e => e.id === pv.id), e = visible[i+n]; if (e) preview(e,false); }
  $('#drop').onclick = () => $('#picker').click(); $('#new').onclick = () => $('#picker').click();
  $('#picker').onchange = () => { openFile($('#picker').files[0]); $('#picker').value = ''; };
  $('#search').oninput = render;
  $('#all').onchange = () => { selected = $('#all').checked ? new Set(ctx.es.filter(e => !e.dir).map(e => e.id)) : new Set(); render(); };
  $('#download').onclick = () => downloadZip(selected.size ? [...selected] : ctx.es.filter(e => !e.dir).map(e => e.id));
  $('#save').onclick = saveFolder;
  $('#back').onclick = () => busy('Returning to your archive…',async () => showArchive(await call('back')));
  $('#close-preview').onclick = () => closePreview(); $('#preview').oncancel = ev => { ev.preventDefault(); closePreview(); };
  $('#preview-download').onclick = () => pv && downloadFile(pv);
  $('#prev').onclick = () => step(-1); $('#next').onclick = () => step(1);
  $('#nested').onclick = () => pv && busy('Opening nested archive…',async () => { const next = await call('nested',{id:pv.id}); closePreview(); showArchive(next); });
  window.addEventListener('popstate',() => closePreview(true));
  document.addEventListener('keydown',ev => {
    if (tools.open) return;
    if ($('#preview').open) { if (ev.key === 'ArrowLeft') { ev.preventDefault(); step(-1); } if (ev.key === 'ArrowRight') { ev.preventDefault(); step(1); } }
    else if (ev.key === '/' && ctx && $('#packing').hidden && !/INPUT|TEXTAREA/.test(ev.target.tagName)) { ev.preventDefault(); $('#search').focus(); }
  });
  // The entire page accepts file drops; links and text keep their native behavior.
  window.addEventListener('dragenter',ev => { if (Array.from(ev.dataTransfer.types).includes('Files')) { ev.preventDefault(); dragN++; $('#drag').hidden = false; } });
  window.addEventListener('dragover',ev => { if (Array.from(ev.dataTransfer.types).includes('Files')) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; } });
  window.addEventListener('dragleave',() => { dragN = Math.max(0,dragN-1); if (!dragN) $('#drag').hidden = true; });
  window.addEventListener('drop',ev => {
    if (!Array.from(ev.dataTransfer.types).includes('Files')) return;
    ev.preventDefault(); dragN = 0; $('#drag').hidden = true;
    if (tools.open) tools.close();
    if (!$('#packing').hidden) {
      if (Array.from(ev.dataTransfer.items).some(i => i.webkitGetAsEntry?.()?.isDirectory)) toast('Use Add folder to keep a folder’s contents and paths.',true);
      else addFiles(Array.from(ev.dataTransfer.files));
    } else openFile(ev.dataTransfer.files[0]);
  });
  window.addEventListener('blur',() => { dragN = 0; $('#drag').hidden = true; });
  window.addEventListener('beforeinstallprompt',ev => { ev.preventDefault(); installEvent = ev; });
  window.addEventListener('appinstalled',() => { installEvent = null; $('#install').hidden = true; toast('Zipper is installed. See you offline.'); });
  $('#install').onclick = async () => {
    if (installEvent) { const ev = installEvent; installEvent = null; await ev.prompt(); await ev.userChoice; }
    else if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) toast('To install: tap Share in Safari, then Add to Home Screen.');
    else toast('To install, use your browser’s Install app or Add to Home Screen menu.');
  };
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('#install').hidden = true;
  if ('launchQueue' in window) window.launchQueue.setConsumer(async params => { if (params.files && params.files[0]) { try { await openFile(await params.files[0].getFile()); } catch { toast('Could not open that file. Try choosing it here.',true); } } });
  async function shared() {
    const q = new URLSearchParams(location.search);
    if (q.has('share-error')) { toast('Open Zipper once before sharing files to it. You can choose your archive here.',true); history.replaceState(null,'','/'); }
    if (!q.has('shared')) return;
    try {
      const cache = await caches.open('unpack-shares'), res = await cache.match('/__shared_archive__');
      if (!res) fail('The shared archive has expired. Please share it again.');
      await cache.delete('/__shared_archive__');
      const name = decodeURIComponent(res.headers.get('X-Unpack-Name') || 'archive');
      await openFile(new File([await res.blob()],name));
    } catch (err) { toast(err.message,true); }
    history.replaceState(null,'','/');
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js',{scope:'/'}).then(shared).catch(() => toast('Offline mode is unavailable. You can still open files here.'));
  else shared();
})();
