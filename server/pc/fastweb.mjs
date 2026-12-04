// Sahifalar tez ochilishi uchun (server kompyuteri va VPS):
//  1) Siqish — HTML, JS, CSS va API javoblari brotli/gzip bilan (3–5 baravar kichik). Fayllarning siqilgan
//     nusxasi xotirada saqlanadi (har so'rovda qayta siqilmaydi).
//  2) Versiya — sahifadagi JS/CSS manzillariga ?v=<mazmun xeshi> qo'shiladi va ular brauzerda 1 yil saqlanadi:
//     ikkinchi ochilishda fayllar serverdan umuman so'ralmaydi. Fayl o'zgarsa — xesh o'zgaradi, yangisi olinadi.
//     JS ichidagi import'lar ham versiyalanadi (bog'liq fayllar xeshi ham hisobga olinadi).
//  3) modulepreload — sahifa kerakli hamma JS fayllarini birdaniga so'raydi (ketma-ket 4 qavat emas).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);
const sha = (b) => crypto.createHash('sha1').update(b).digest('hex');

const TEXT_TYPE = /^(text\/|application\/(javascript|json|manifest\+json|xml|xhtml)|image\/svg\+xml)/i;
export const compressible = (type) => TEXT_TYPE.test(String(type || '')) && !/event-stream/i.test(String(type));

// q=0 bilan rad etilganini ham hisobga oladi
export function pickEncoding(req) {
  const ae = String(req.headers['accept-encoding'] || '').toLowerCase();
  const ok = (name) => ae.split(',').some((p) => {
    const [n, ...params] = p.trim().split(';');
    if (n.trim() !== name) return false;
    const q = params.map((x) => x.trim()).find((x) => x.startsWith('q='));
    return !q || Number(q.slice(2)) > 0;
  });
  return ok('br') ? 'br' : ok('gzip') ? 'gzip' : '';
}

/* ───────── siqilgan nusxalar (xotirada, ~48 MB gacha) ───────── */
const Z_LIMIT = 48 * 1024 * 1024;
const zcache = new Map(); // `${enc}|${key}` → Promise<Buffer>
let zbytes = 0;
function remember(k, p) {
  zcache.set(k, p);
  p.then((b) => {
    if (zcache.get(k) !== p) return;
    zbytes += b.length;
    for (const [old, op] of zcache) {
      if (zbytes <= Z_LIMIT) break;
      if (old === k) continue;
      zcache.delete(old);
      op.then((ob) => (zbytes -= ob.length), () => {});
    }
  }, () => zcache.delete(k));
}
// Fayllar uchun: bir marta, eng yaxshi siqish (natija saqlanadi)
export function compressStatic(key, buf, enc) {
  const k = `${enc}|${key}`;
  let p = zcache.get(k);
  if (p) {
    zcache.delete(k); // eng yaqinda ishlatilgan — oxiriga
    zcache.set(k, p);
    return p;
  }
  p = enc === 'br'
    ? brotli(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 10, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT } })
    : gzip(buf, { level: 9 });
  remember(k, p);
  return p;
}
// API javoblari uchun: tez (har safar yangi)
export function compressNow(buf, enc) {
  return enc === 'br'
    ? brotli(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT } })
    : gzip(buf, { level: 6 });
}

/* ───────── fayl mazmuni va JS bog'liqliklari ───────── */
const IMPORT_RE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"?#\s]+\.m?js)\2/g;
const info = new Map(); // fayl → { mtimeMs, size, text, hash, deps:{static:[],dynamic:[]} }

const RECHECK_MS = 1000; // fayl o'zgarganini tekshirish — ko'pi bilan soniyada bir marta
function fileInfo(file) {
  const old = info.get(file);
  const now = Date.now();
  if (old && now - old.checkedAt < RECHECK_MS) return old;
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    info.delete(file);
    return null;
  }
  if (old && old.mtimeMs === st.mtimeMs && old.size === st.size) {
    old.checkedAt = now;
    return old;
  }
  const buf = fs.readFileSync(file);
  const it = { mtimeMs: st.mtimeMs, size: st.size, checkedAt: now, buf, hash: sha(buf), deps: { all: [], static: [] } };
  if (/\.m?js$/.test(file)) {
    const text = buf.toString('utf8');
    it.text = text;
    for (const m of text.matchAll(IMPORT_RE)) {
      const dep = path.resolve(path.dirname(file), m[3]);
      if (!it.deps.all.includes(dep)) it.deps.all.push(dep);
      if (!/import\s*\(/.test(m[1]) && !it.deps.static.includes(dep)) it.deps.static.push(dep);
    }
  }
  info.set(file, it);
  return it;
}

// Faylning o'zi va u (to'g'ridan yoki bilvosita) import qiladigan hamma fayllar
function closure(file, kind = 'all') {
  const seen = new Set();
  const order = [];
  const walk = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    const it = fileInfo(f);
    if (!it) return;
    order.push(f);
    for (const d of it.deps[kind]) walk(d);
  };
  walk(file);
  return order;
}

// Versiya: CSS — o'z mazmuni; JS — o'zi va hamma bog'liq fayllari (biri o'zgarsa — hammasiga yangi versiya)
export function versionOf(file) {
  const it = fileInfo(file);
  if (!it) return '';
  if (!/\.m?js$/.test(file)) return it.hash.slice(0, 10);
  const files = closure(file).sort();
  return sha(files.map((f) => `${f}:${info.get(f)?.hash || ''}`).join('|')).slice(0, 10);
}

// JS ichidagi nisbiy import'larga ?v=... qo'shish
function rewriteJs(file, text) {
  return text.replace(IMPORT_RE, (all, pre, q, spec) => {
    const v = versionOf(path.resolve(path.dirname(file), spec));
    return v ? `${pre}${q}${spec}?v=${v}${q}` : all;
  });
}

// HTML: <script src> va <link href> (.js/.css) — ?v=...; module skriptlar uchun modulepreload
// resolve(urlPath) → diskdagi fayl (yoki null — o'zgarmaydi)
function rewriteHtml(text, pageUrl, resolve) {
  const preload = [];
  const out = text.replace(/<(script|link)\b[^>]*>/gi, (tagText, tag) => {
    const m = /\b(src|href)="([^"?#:]+\.(?:m?js|css))"/i.exec(tagText);
    if (!m || /^\/\//.test(m[2])) return tagText;
    const u = new URL(m[2], `http://x${pageUrl}`);
    const file = resolve(decodeURIComponent(u.pathname));
    if (!file) return tagText;
    const v = versionOf(file);
    if (!v) return tagText;
    if (tag.toLowerCase() === 'script' && /type="module"/i.test(tagText) && /\.m?js$/.test(file)) {
      for (const dep of closure(file, 'static').slice(1)) {
        const rel = path.relative(path.dirname(file), dep).split(path.sep).join('/');
        const du = new URL(rel.startsWith('.') ? rel : `./${rel}`, u);
        const dv = versionOf(dep);
        if (dv) preload.push(`<link rel="modulepreload" href="${du.pathname}?v=${dv}">`);
      }
    }
    return tagText.replace(m[0], `${m[1]}="${m[2]}?v=${v}"`);
  });
  if (!preload.length) return out;
  const uniq = [...new Set(preload)].join('\n  ');
  return out.replace(/<\/head>/i, `  ${uniq}\n</head>`);
}

/* ───────── fayl → yuboriladigan mazmun (o'zgartirilgan bo'lsa ham) ───────── */
const bodies = new Map(); // fayl|sahifa → { stamp, buf, etag }
// Yuborishdan oldin: brend nomi (transform), HTML/JS ichidagi versiyalar. Natija fayllar o'zgarmaguncha saqlanadi.
export function bodyFor(file, { urlPath = '', transform = null, tag = '', resolve = () => null } = {}) {
  const it = fileInfo(file);
  if (!it) return null;
  const ext = path.extname(file).toLowerCase();
  const html = ext === '.html';
  const js = ext === '.js' || ext === '.mjs';
  // HTML'ning natijasi bog'liq fayllar versiyasiga bog'liq — ularni ham tekshiramiz
  const stamp = js ? versionOf(file) : `${it.hash}`;
  const key = `${file}|${html ? urlPath : ''}|${transform ? 't' : ''}|${tag}`;
  const old = bodies.get(key);
  if (old && old.stamp === stamp && (!html || old.refs.every(([f, v]) => versionOf(f) === v))) return old;
  let text = null;
  let buf = it.buf;
  const refs = [];
  if (html || js || transform) {
    text = it.text ?? it.buf.toString('utf8');
    if (transform) text = transform(text);
    if (js) text = rewriteJs(file, text);
    if (html) {
      text = rewriteHtml(text, urlPath, (u) => {
        const f = resolve(u);
        if (f) refs.push([f, versionOf(f)]);
        return f;
      });
    }
    buf = Buffer.from(text);
  }
  const out = { stamp, refs, buf, etag: `W/"${sha(buf).slice(0, 16)}"` };
  bodies.set(key, out);
  if (bodies.size > 600) bodies.delete(bodies.keys().next().value);
  return out;
}

// ?v=... aynan joriy versiya bo'lsa — uzoq kesh (immutable)
export const IMMUTABLE = 'public, max-age=31536000, immutable';
export function cacheFor(file, v) {
  return v && v === versionOf(file) ? IMMUTABLE : null;
}
