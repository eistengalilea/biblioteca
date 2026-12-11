// @ts-nocheck
// Mi Biblioteca · función "catalogos" (Supabase Edge Function)
// Hace de puente entre la app (navegador) y catálogos que el navegador no puede consultar:
//  - Biblioteca Nacional de Portugal y PORBASE (servicio URN por HTTP)
//  - Servidores Z39.50: Rede de Bibliotecas de Lisboa y bibliotecas universitarias
// Uso: GET /functions/v1/catalogos?isbn=9789720031006   →   { results: [...], errors: {...} }
// El código está escrito sin tipos para poder probarlo también con Node.

const TARGETS = [
  { id: 'bnp', name: 'Biblioteca Nacional de Portugal', urn: 'https://urn.bnportugal.gov.pt/isbn/unimarc/xml?id=' },
  { id: 'porbase', name: 'PORBASE', urn: 'https://urn.porbase.org/isbn/unimarc/xml?id=' },
  { id: 'blx', name: 'Bibliotecas de Lisboa', host: 'z3950.cm-lisboa.pt', port: 210, db: 'rbml', syntax: 'unimarc' },
  { id: 'up', name: 'Universidade do Porto', host: 'catalogo.up.pt', port: 9991, db: 'UPB01', syntax: 'unimarc' },
  { id: 'ua', name: 'Universidade de Aveiro', host: '193.137.169.82', port: 9909, db: 'BUA01', syntax: 'unimarc' },
  { id: 'uc', name: 'Universidade de Coimbra', host: 'webopac.sib.uc.pt', port: 210, db: 'INNOPAC', syntax: 'usmarc' },
  { id: 'ucp', name: 'Universidade Católica (Lisboa)', host: 'hip.lisboa.ucp.pt', port: 210, db: 'BUJP', syntax: 'unimarc' },
  { id: 'iseg', name: 'ISEG (Universidade de Lisboa)', host: '193.136.163.70', port: 210, db: 'KOHA', syntax: 'unimarc' },
];
const TIMEOUT = 7000;
// «338, [2] p.» → 338
const pagesOf = s => /\d/.test(s || '') && /p\b|p\.|pág|pages|f\./i.test(s) ? (String(s).match(/\d+/) || [''])[0] : '';

/* ===================== BER (codificación ASN.1 de Z39.50) ===================== */
const CTX = 0x80, CONS = 0x20;
function tagBytes(cls, cons, num) {
  const first = cls | (cons ? CONS : 0);
  if (num < 31) return [first | num];
  const out = []; let n = num; const tmp = [n & 0x7f]; n >>= 7;
  while (n > 0) { tmp.unshift((n & 0x7f) | 0x80); n >>= 7; }
  return [first | 31, ...tmp, ...out];
}
function lenBytes(n) {
  if (n < 128) return [n];
  const b = []; while (n > 0) { b.unshift(n & 0xff); n >>= 8; }
  return [0x80 | b.length, ...b];
}
function tlv(cls, cons, num, content) { return [...tagBytes(cls, cons, num), ...lenBytes(content.length), ...content]; }
const ctxP = (num, content) => tlv(CTX, false, num, content);       // [n] IMPLICIT primitivo
const ctxC = (num, ...parts) => tlv(CTX, true, num, parts.flat());   // [n] construido
const seq = (...parts) => tlv(0, true, 16, parts.flat());
function intBytes(v) { const b = []; do { b.unshift(v & 0xff); v >>= 8; } while (v > 0); if (b[0] & 0x80) b.unshift(0); return b; }
const strBytes = s => [...new TextEncoder().encode(s)];
function oidBytes(oid) {
  const p = oid.split('.').map(Number); const out = [p[0] * 40 + p[1]];
  for (const v of p.slice(2)) { const t = [v & 0x7f]; let n = v >> 7; while (n > 0) { t.unshift((n & 0x7f) | 0x80); n >>= 7; } out.push(...t); }
  return out;
}
const OID_BIB1 = '1.2.840.10003.3.1', OID_UNIMARC = '1.2.840.10003.5.1', OID_USMARC = '1.2.840.10003.5.10';

function initRequest() {
  return ctxC(20,
    ctxP(3, [0x05, 0xe0]),            // protocolVersion: v1, v2, v3
    ctxP(4, [0x05, 0xe0]),            // options: search, present, delSet
    ctxP(5, intBytes(1048576)), ctxP(6, intBytes(1048576)),
    ctxP(110, strBytes('mi-biblioteca')), ctxP(111, strBytes('Mi Biblioteca')), ctxP(112, strBytes('1.0')));
}
function searchRequest(db, isbn) {
  const attr = (type, value) => seq(ctxP(120, intBytes(type)), ctxP(121, intBytes(value)));
  const apt = ctxC(102, ctxC(44, attr(1, 7)), ctxP(45, strBytes(isbn)));   // use = 7 (ISBN)
  const rpn = [...tlv(0, false, 6, oidBytes(OID_BIB1)), ...ctxC(0, apt)];   // type-1 [1] IMPLICIT RPNQuery
  return ctxC(22,
    ctxP(13, intBytes(0)), ctxP(14, intBytes(1)), ctxP(15, intBytes(0)),
    ctxP(16, [0xff]), ctxP(17, strBytes('default')),
    ctxC(18, ctxP(105, strBytes(db))),
    ctxC(21, ctxC(1, rpn)));
}
function presentRequest(n, syntax) {
  return ctxC(24,
    ctxP(31, strBytes('default')), ctxP(30, intBytes(1)), ctxP(29, intBytes(n)),
    ctxC(19, ctxP(0, strBytes('F'))),
    ctxP(104, oidBytes(syntax === 'usmarc' ? OID_USMARC : OID_UNIMARC)));
}
// Lee un TLV; devuelve { cls, cons, tag, start, end, len } o null si faltan bytes
function readTlv(buf, pos) {
  if (pos >= buf.length) return null;
  const b0 = buf[pos]; const cls = b0 & 0xc0, cons = !!(b0 & 0x20); let tag = b0 & 0x1f, p = pos + 1;
  if (tag === 31) { tag = 0; let b; do { if (p >= buf.length) return null; b = buf[p++]; tag = (tag << 7) | (b & 0x7f); } while (b & 0x80); }
  if (p >= buf.length) return null;
  let len = buf[p++];
  if (len === 0x80) {   // longitud indefinida: hijos hasta 00 00
    if (!cons) return null;
    let q = p;
    for (;;) {
      if (q + 1 >= buf.length) return null;
      if (buf[q] === 0 && buf[q + 1] === 0) return { cls, cons, tag, start: p, end: q, total: q + 2 - pos };
      const c = readTlv(buf, q); if (!c) return null; q += c.total;
    }
  }
  if (len & 0x80) { const n = len & 0x7f; if (p + n > buf.length) return null; len = 0; for (let i = 0; i < n; i++) len = len * 256 + buf[p++]; }
  if (p + len > buf.length) return null;
  return { cls, cons, tag, start: p, end: p + len, total: p + len - pos };
}
function children(buf, node) { const out = []; let p = node.start; while (p < node.end) { const c = readTlv(buf, p); if (!c) break; out.push(c); p += c.total; } return out; }
const findCtx = (buf, node, tag) => children(buf, node).find(c => c.cls === CTX && c.tag === tag);
const intOf = (buf, n) => { let v = 0; for (let i = n.start; i < n.end; i++) v = v * 256 + buf[i]; return v; };
// Todos los registros MARC (OCTET STRING dentro de EXTERNAL) de una PresentResponse
function marcOctets(buf, node, out = []) {
  for (const c of children(buf, node)) {
    if (c.cls === 0 && c.tag === 8 && c.cons) { const o = findCtx(buf, c, 1); if (o && !o.cons) out.push(buf.slice(o.start, o.end)); }
    else if (c.cons) marcOctets(buf, c, out);
  }
  return out;
}

/* ===================== Transporte TCP (Deno o Node) ===================== */
async function openTcp(host, port) {
  if (typeof Deno !== 'undefined') {
    const conn = await Deno.connect({ hostname: host, port });
    return {
      write: b => conn.write(new Uint8Array(b)),
      read: async () => { const b = new Uint8Array(65536); const n = await conn.read(b); return n === null ? null : b.subarray(0, n); },
      close: () => { try { conn.close(); } catch (_) { /* ya cerrada */ } }
    };
  }
  const net = await import('node:net');
  return await new Promise((res, rej) => {
    const s = net.connect(port, host); const q = []; let waiter = null, ended = false;
    s.on('data', d => { if (waiter) { const w = waiter; waiter = null; w(new Uint8Array(d)); } else q.push(new Uint8Array(d)); });
    s.on('end', () => { ended = true; if (waiter) { const w = waiter; waiter = null; w(null); } });
    s.on('error', rej);
    s.on('connect', () => res({
      write: b => new Promise(r => s.write(Buffer.from(b), r)),
      read: () => q.length ? Promise.resolve(q.shift()) : ended ? Promise.resolve(null) : new Promise(r => { waiter = r; }),
      close: () => s.destroy()
    }));
  });
}
async function exchange(conn, state, pdu) {
  await conn.write(pdu);
  for (;;) {
    const t = readTlv(state.buf, 0);
    if (t) { const msg = state.buf.slice(0, t.total); state.buf = state.buf.slice(t.total); return { msg, node: readTlv(msg, 0) }; }
    const chunk = await conn.read(); if (!chunk) throw new Error('conexión cerrada');
    const nb = new Uint8Array(state.buf.length + chunk.length); nb.set(state.buf); nb.set(chunk, state.buf.length); state.buf = nb;
  }
}
async function z3950Search(target, isbns) {
  const conn = await openTcp(target.host, target.port);
  try {
    const st = { buf: new Uint8Array(0) };
    const init = await exchange(conn, st, initRequest());
    if (init.node.tag !== 21) throw new Error('init: respuesta inesperada');
    const ok = findCtx(init.msg, init.node, 12); if (ok && init.msg[ok.start] === 0) throw new Error('init rechazado');
    for (const isbn of isbns) {
      const sr = await exchange(conn, st, searchRequest(target.db, isbn));
      const cnt = findCtx(sr.msg, sr.node, 23); const hits = cnt ? intOf(sr.msg, cnt) : 0;
      if (!hits) continue;
      const pr = await exchange(conn, st, presentRequest(Math.min(hits, 3), target.syntax));
      const recs = marcOctets(pr.msg, pr.node);
      if (recs.length) return recs.map(r => parseMarc(r, target.syntax)).filter(r => r && r.titulo);
    }
    return [];
  } finally { conn.close(); }
}

/* ===================== ISO 2709 (UNIMARC / MARC 21) ===================== */
// Diacríticos combinantes: ISO 5426 (UNIMARC) y MARC-8/ANSEL (MARC 21). Van ANTES de la letra base.
const COMB5426 = { 0xc1: '̀', 0xc2: '́', 0xc3: '̂', 0xc4: '̃', 0xc5: '̄', 0xc6: '̆', 0xc7: '̇', 0xc8: '̈', 0xca: '̊', 0xcd: '̋', 0xcf: '̌', 0xd0: '̧', 0xd3: '̨' };
const COMBMARC8 = { 0xe1: '̀', 0xe2: '́', 0xe3: '̂', 0xe4: '̃', 0xe5: '̄', 0xe6: '̆', 0xe7: '̇', 0xe8: '̈', 0xea: '̊', 0xee: '̋', 0xe9: '̌', 0xf0: '̧', 0xf1: '̨' };
const SPEC5426 = { 0xa1: '¡', 0xa3: '£', 0xa7: '§', 0xab: '«', 0xbb: '»', 0xbf: '¿', 0xe1: 'Æ', 0xe2: 'Đ', 0xe9: 'Ø', 0xea: 'Œ', 0xf1: 'æ', 0xf2: 'đ', 0xf9: 'ø', 0xfa: 'œ', 0xfb: 'ß' };
function decodeText(bytes, syntax) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (_) { /* no es UTF-8 */ }
  const comb = syntax === 'usmarc' ? COMBMARC8 : COMB5426;
  let out = '', pending = '';
  for (const b of bytes) {
    if (b < 0x80) { out += String.fromCharCode(b) + pending; pending = ''; }
    else if (comb[b]) pending += comb[b];
    else if (syntax !== 'usmarc' && SPEC5426[b]) { out += SPEC5426[b] + pending; pending = ''; }
    else { out += String.fromCharCode(b) + pending; pending = ''; } // Latin-1 como último recurso
  }
  return out.normalize('NFC');
}
function parseMarc(rec, syntax) {
  const ascii = i => String.fromCharCode(rec[i]);
  const num = (a, b) => parseInt(Array.from(rec.slice(a, b), c => String.fromCharCode(c)).join(''), 10);
  if (rec.length < 25) return null;
  const base = num(12, 17); const fields = [];
  for (let p = 24; p < base - 1 && rec[p] !== 0x1e; p += 12) {
    const tag = ascii(p) + ascii(p + 1) + ascii(p + 2); const len = num(p + 3, p + 7), start = num(p + 7, p + 12);
    const data = rec.slice(base + start, base + start + len);
    if (/^00/.test(tag)) { fields.push({ tag, value: decodeText(data.filter(c => c !== 0x1e), syntax) }); continue; }
    const subs = []; let cur = null;
    for (let i = 2; i < data.length; i++) {
      const c = data[i];
      if (c === 0x1f) { cur = { code: String.fromCharCode(data[i + 1]), bytes: [] }; subs.push(cur); i++; }
      else if (c === 0x1e || c === 0x1d) break;
      else if (cur) cur.bytes.push(c);
    }
    fields.push({ tag, subs: subs.map(s => ({ code: s.code, value: decodeText(new Uint8Array(s.bytes), syntax).trim() })) });
  }
  const F = t => fields.filter(f => f.tag === t);
  const sf = (f, codes) => f && f.subs ? f.subs.filter(s => codes.includes(s.code)).map(s => s.value) : [];
  const first = (t, c) => { for (const f of F(t)) { const v = sf(f, c)[0]; if (v) return v; } return ''; };
  const clean = s => String(s || '').replace(/[\u0088\u0089\u0098\u009c]/g, '').replace(/^[\s?]+/, '').replace(/[\s.,:;/=]+$/, '').trim();
  if (syntax === 'usmarc') {
    const f008 = (F('008')[0] || {}).value || '';
    return {
      titulo: clean(sf(F('245')[0], 'ab').map(clean).join(': ')),
      autor: [...F('100'), ...F('700')].map(f => clean(sf(f, 'a')[0]).replace(/,?\s*\d{4}-?(\d{4})?$/, '')).filter(Boolean).slice(0, 3).join('; '),
      editorial: clean(first('264', 'b') || first('260', 'b')), anio: ((first('264', 'c') || first('260', 'c')).match(/\d{4}/) || [''])[0] || f008.slice(7, 11),
      paginas: pagesOf(first('300', 'a')), idioma: f008.slice(35, 38),
      genero: F('650').map(f => clean(sf(f, 'a')[0])).filter(Boolean).slice(0, 3).join(', '), cdu: first('080', 'a')
    };
  }
  // UNIMARC
  const t200 = F('200')[0];
  const autores = [...F('700'), ...F('701'), ...F('702')].map(f => { const a = clean(sf(f, 'a')[0]), b = clean(sf(f, 'b')[0]); return a ? (b ? a + ', ' + b : a) : ''; }).filter(Boolean);
  const pub = F('214')[0] || F('210')[0];
  return {
    titulo: clean([clean(sf(t200, 'a')[0]), ...sf(t200, 'e').map(clean)].filter(Boolean).join(': ')),
    autor: [...new Set(autores)].slice(0, 3).join('; ') || clean(first('710', 'a')),
    editorial: clean(sf(pub, 'c')[0]), anio: ((sf(pub, 'd')[0] || '').match(/\d{4}/) || [''])[0],
    paginas: pagesOf(first('215', 'a')), idioma: first('101', 'a'),
    genero: F('606').map(f => clean(sf(f, 'a')[0])).filter(Boolean).slice(0, 3).join(', '), cdu: first('675', 'a')
  };
}

/* ===================== Servicio URN (BNP / PORBASE) ===================== */
// Devuelve UNIMARC en MARCXML (formato "bn:" de la BNP)
async function urnSearch(target, isbns) {
  for (const isbn of isbns) {
    const r = await fetch(target.urn + isbn, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!r.ok) continue;
    const xml = await r.text();
    const recs = parseMarcXml(xml);
    if (recs.length) return recs;
  }
  return [];
}
function parseMarcXml(xml) {
  const recs = [];
  for (const m of xml.matchAll(/<(?:\w+:)?record\b[\s\S]*?<\/(?:\w+:)?record>/g)) {
    const fields = [];
    for (const d of m[0].matchAll(/<(?:\w+:)?datafield[^>]*tag="(\d{3})"[^>]*>([\s\S]*?)<\/(?:\w+:)?datafield>/g)) {
      const subs = [...d[2].matchAll(/<(?:\w+:)?subfield[^>]*code="(\w)"[^>]*>([\s\S]*?)<\/(?:\w+:)?subfield>/g)].map(s => ({ code: s[1], value: unxml(s[2]).trim() }));
      fields.push({ tag: d[1], subs });
    }
    if (!fields.length) continue;
    const F = t => fields.filter(f => f.tag === t);
    const sf = (f, c) => f ? f.subs.filter(s => c.includes(s.code)).map(s => s.value) : [];
    const first = (t, c) => { for (const f of F(t)) { const v = sf(f, c)[0]; if (v) return v; } return ''; };
    const clean = s => String(s || '').replace(/[\u0088\u0089\u0098\u009c]/g, '').replace(/^[\s?]+/, '').replace(/[\s.,:;/=]+$/, '').trim();
    const t200 = F('200')[0]; const pub = F('214')[0] || F('210')[0];
    const autores = [...F('700'), ...F('701'), ...F('702')].map(f => { const a = clean(sf(f, 'a')[0]), b = clean(sf(f, 'b')[0]); return a ? (b ? a + ', ' + b : a) : ''; }).filter(Boolean);
    recs.push({
      titulo: clean([clean(sf(t200, 'a')[0]), ...sf(t200, 'e').map(clean)].filter(Boolean).join(': ')),
      autor: [...new Set(autores)].slice(0, 3).join('; '), editorial: clean(sf(pub, 'c')[0]),
      anio: ((sf(pub, 'd')[0] || '').match(/\d{4}/) || [''])[0], paginas: pagesOf(first('215', 'a')),
      idioma: first('101', 'a'), genero: F('606').map(f => clean(sf(f, 'a')[0])).filter(Boolean).slice(0, 3).join(', '), cdu: first('675', 'a'),
      portada: (F('856').map(f => sf(f, 'u')[0]).find(u => /ImagesBN|\.(jpe?g|png)/i.test(u || '')) || '').replace(/^http:/, 'https:')
    });
  }
  return recs.filter(r => r.titulo);
}
const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');

/* ===================== Búsqueda en todos los catálogos ===================== */
function isbnForms(raw) {
  const d = String(raw || '').toUpperCase().replace(/[^0-9X]/g, '');
  const out = [d];
  if (d.length === 13 && d.startsWith('978')) { const b = d.slice(3, 12); let s = 0; for (let i = 0; i < 9; i++) s += +b[i] * (10 - i); const c = (11 - s % 11) % 11; out.push(b + (c === 10 ? 'X' : c)); }
  return out;
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('tiempo agotado')), ms))]);
export async function searchAll(isbn, only) {
  const forms = isbnForms(isbn);
  const targets = TARGETS.filter(t => !only || only.includes(t.id));
  const results = [], errors = {};
  await Promise.all(targets.map(async t => {
    try {
      const recs = await withTimeout(t.urn ? urnSearch(t, forms) : z3950Search(t, forms), TIMEOUT + 500);
      if (recs[0]) results.push(Object.assign({ fuente: t.name, id: t.id }, recs[0]));
    } catch (e) { errors[t.id] = String(e && e.message || e); }
  }));
  results.sort((a, b) => TARGETS.findIndex(t => t.id === a.id) - TARGETS.findIndex(t => t.id === b.id));
  return { isbn: forms[0], results, errors };
}
export { TARGETS, parseMarc, parseMarcXml, z3950Search };

/* ===================== Servidor HTTP (Supabase) ===================== */
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
/* ===================== Juegos: código de barras (UPCitemdb) y BoardGameGeek ===================== */
const jsonResp = (d: any, st = 200) => new Response(JSON.stringify(d), { status: st, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
async function eanLookup(code: string) {
  const r = await fetch('https://api.upcitemdb.com/prod/trial/lookup?upc=' + encodeURIComponent(code), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) return { items: [], error: 'upcitemdb ' + r.status };
  const j = await r.json();
  return { items: (j.items || []).map((it: any) => ({ fuente: 'UPCitemdb', titulo: it.title || '', marca: it.brand || '', descripcion: it.description || '', categoria: it.category || '', portada: (it.images || [])[0] || '' })) };
}
const xmlDec = (t: string) => String(t || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
const xmlAttr = (blk: string, tag: string) => { const m = blk.match(new RegExp('<' + tag + '\\s[^>]*value="([^"]*)"')); return m ? xmlDec(m[1]) : ''; };
async function bggSearch(q: string) {
  const token = (globalThis as any).Deno?.env?.get('BGG_TOKEN');
  if (!token) return { items: [], error: 'sin BGG_TOKEN' };
  const H = { Authorization: 'Bearer ' + token };
  const s = await (await fetch('https://boardgamegeek.com/xmlapi2/search?type=boardgame,boardgameexpansion&query=' + encodeURIComponent(q), { headers: H, signal: AbortSignal.timeout(9000) })).text();
  const ids = [...s.matchAll(/<item[^>]*id="(\d+)"/g)].map(m => m[1]).slice(0, 8);
  if (!ids.length) return { items: [] };
  const t = await (await fetch('https://boardgamegeek.com/xmlapi2/thing?id=' + ids.join(','), { headers: H, signal: AbortSignal.timeout(9000) })).text();
  const items = [...t.matchAll(/<item\s[^>]*id="(\d+)"[^>]*>([\s\S]*?)<\/item>/g)].map(([, id, b]) => {
    const name = (b.match(/<name\s+type="primary"[^>]*value="([^"]*)"/) || [])[1] || '';
    const links = (type: string) => [...b.matchAll(new RegExp('<link\\s+type="' + type + '"[^>]*value="([^"]*)"', 'g'))].map(m => xmlDec(m[1]));
    const min = xmlAttr(b, 'minplayers'), max = xmlAttr(b, 'maxplayers'), time = xmlAttr(b, 'playingtime'), age = xmlAttr(b, 'minage');
    return { fuente: 'BoardGameGeek', id, titulo: xmlDec(name), anio: xmlAttr(b, 'yearpublished'), jugadores: min && min !== '0' ? (max && max !== min ? min + '-' + max : min) : '',
      duracion: time && time !== '0' ? time + ' min' : '', edad: age && age !== '0' ? age + '+' : '', autor: links('boardgamedesigner').slice(0, 3).join('; '),
      editorial: links('boardgamepublisher').slice(0, 2).join(', '), genero: links('boardgamecategory').slice(0, 2).join(', '),
      portada: ((b.match(/<image>([^<]*)<\/image>/) || [])[1] || '').trim(), miniatura: ((b.match(/<thumbnail>([^<]*)<\/thumbnail>/) || [])[1] || '').trim() };
  });
  return { items: ids.map(i => items.find(x => x.id === i)).filter(Boolean) };
}

if (typeof Deno !== 'undefined' && Deno.serve) {
  Deno.serve(async req => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    const u = new URL(req.url); const isbn = u.searchParams.get('isbn') || '';
    try {
      const ean = u.searchParams.get('ean'); if (ean) return /^\d{8,14}$/.test(ean) ? jsonResp(await eanLookup(ean)) : jsonResp({ error: 'código no válido' }, 400);
      const bgg = u.searchParams.get('bgg'); if (bgg) return jsonResp(await bggSearch(bgg.slice(0, 120)));
    } catch (e) { return jsonResp({ items: [], error: String((e as any)?.message || e) }); }
    if (!/^[0-9Xx-]{10,17}$/.test(isbn)) return new Response(JSON.stringify({ error: 'isbn no válido' }), { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' } });
    const only = u.searchParams.get('fuentes'); const data = await searchAll(isbn, only ? only.split(',') : null);
    return new Response(JSON.stringify(data), { headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
  });
}
