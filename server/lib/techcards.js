import { AppError } from './env.js';
import { getDb } from './firebase.js';
import { readSetting, writeSetting } from './settings.js';
import { str } from './validate.js';

// Texnik kartalar (iiko'dagidek): taomning tarkibi — qaysi mahsulotdan qancha (brutto / netto), chiqishi (g),
// tayyorlash vaqti (oshxona oynasida "vaqtida tayyor" shu bilan o'lchanadi) va tayyorlash tartibi.
//   techcards/{menuItemId} { itemId, name, timeMin, yieldG, process, lines: [{ productId, name, unit, gross, net }], updatedAtMs, updatedByName }
// Stop-list (oshxona): taomni yoki mahsulotni "tugadi" deb belgilash. Mahsulot tugasa — texnik kartasida shu
// mahsulot bor hamma taom o'zi stopga tushadi (sayt, ofitsiant, kassa — hammasida "tugadi").
//   settings/kitchen_stop { items: { menuItemId: { atMs, byName, reason } }, products: { key: { atMs, byName, name } } }
// Mahsulot kaliti: ombordagi mahsulot bo'lsa — uning ID'si, bo'lmasa — nomi ("n:piyoz").

const UNITS = ['g', 'kg', 'ml', 'l', 'dona'];
export const DEFAULT_TIME_MIN = 15;

async function needDb() {
  const db = await getDb();
  if (!db) throw new AppError(503, 'Firebase ulanmagan.');
  return db;
}
const idOk = (id) => /^[\w.:-]{1,60}$/.test(String(id || ''));
const num = (v, max = 100000) => {
  const n = Math.round(Number(String(v ?? '').replace(',', '.')) * 1000) / 1000;
  return Number.isFinite(n) && n >= 0 && n <= max ? n : 0;
};
const fold = (s) => String(s || '').trim().toLowerCase().replace(/[‘’ʻʼ`']/g, '').replace(/\s+/g, ' ');
export const productKey = (l) => (l.productId ? String(l.productId) : `n:${fold(l.name)}`);

let mem = { at: 0, cards: null };
export function forgetTechcards() {
  mem = { at: 0, cards: null };
}

export async function listTechcards() {
  if (mem.cards && Date.now() - mem.at < 60_000) return mem.cards;
  const db = await getDb();
  if (!db) return [];
  const snap = await db.collection('techcards').limit(2000).get().catch(() => ({ docs: [] }));
  const cards = snap.docs.map((d) => cardView(d.id, d.data()));
  mem = { at: Date.now(), cards };
  return cards;
}

const cardView = (id, c) => ({
  itemId: id, name: c.name || '', timeMin: c.timeMin || 0, yieldG: c.yieldG || 0, process: c.process || '',
  lines: (c.lines || []).map((l) => ({ productId: l.productId || '', name: l.name || '', unit: l.unit || 'g', gross: l.gross || 0, net: l.net || 0 })),
  updatedAt: c.updatedAtMs ? new Date(c.updatedAtMs).toISOString() : '', updatedByName: c.updatedByName || '',
});

export async function getTechcard(itemId) {
  if (!idOk(itemId)) throw new AppError(404, 'Taom topilmadi.');
  return (await listTechcards()).find((c) => c.itemId === String(itemId)) || null;
}

export async function saveTechcard(itemId, body, actor = {}) {
  if (!idOk(itemId)) throw new AppError(404, 'Taom topilmadi.');
  const lines = (Array.isArray(body?.lines) ? body.lines : []).slice(0, 60).map((l) => ({
    productId: idOk(l?.productId) ? String(l.productId) : '',
    name: str(l?.name, 60),
    unit: UNITS.includes(l?.unit) ? l.unit : 'g',
    gross: num(l?.gross),
    net: num(l?.net),
  })).filter((l) => l.name.length >= 2 && (l.gross > 0 || l.net > 0)).map((l) => ({ ...l, gross: l.gross || l.net, net: l.net || l.gross }));
  const card = {
    itemId: String(itemId), name: str(body?.name, 80), timeMin: Math.min(240, Math.round(num(body?.timeMin, 240))), yieldG: Math.round(num(body?.yieldG, 100000)),
    process: str(body?.process, 2000), lines, updatedAtMs: Date.now(), updatedByName: str(actor.name, 60),
  };
  const db = await needDb();
  await db.collection('techcards').doc(String(itemId)).set(card);
  forgetTechcards();
  return cardView(card.itemId, card);
}

export async function deleteTechcard(itemId) {
  if (!idOk(itemId)) throw new AppError(404, 'Taom topilmadi.');
  const db = await needDb();
  await db.collection('techcards').doc(String(itemId)).delete();
  forgetTechcards();
  return { ok: true };
}

/* ───────── Oshxona stop-listi ───────── */
export const getKitchenStop = async () => {
  const s = await readSetting('kitchen_stop', {});
  return { items: s.items || {}, products: s.products || {} };
};

export async function setItemStop(id, stopped, actor = {}, reason = '') {
  if (!idOk(id)) throw new AppError(404, 'Taom topilmadi.');
  const s = await getKitchenStop();
  const items = { ...s.items };
  if (stopped) items[String(id)] = { atMs: Date.now(), byName: str(actor.name, 60), reason: str(reason, 120) };
  else delete items[String(id)];
  await writeSetting('kitchen_stop', { ...s, items });
  return getKitchenStop();
}

export async function setProductStop(key, stopped, actor = {}, name = '') {
  const k = String(key || '');
  if (!/^(n:.{1,60}|[\w.-]{1,60})$/.test(k)) throw new AppError(400, 'Mahsulot noto‘g‘ri.');
  const s = await getKitchenStop();
  const products = { ...s.products };
  if (stopped) products[k] = { atMs: Date.now(), byName: str(actor.name, 60), name: str(name, 60) };
  else delete products[k];
  await writeSetting('kitchen_stop', { ...s, products });
  return getKitchenStop();
}

// Menyuga: oshxona to'xtatgan taomlar va tugagan mahsulotli taomlar — "tugadi"
export async function applyKitchenStop(items) {
  const s = await getKitchenStop().catch(() => ({ items: {}, products: {} }));
  const outProducts = Object.keys(s.products);
  if (!Object.keys(s.items).length && !outProducts.length) return items;
  const cards = outProducts.length ? new Map((await listTechcards()).map((c) => [c.itemId, c])) : new Map();
  const out = new Set(outProducts);
  return items.map((i) => {
    const id = String(i.id);
    const own = s.items[id];
    const lack = cards.get(id)?.lines.find((l) => out.has(productKey(l)));
    if (!own && !lack) return i;
    return { ...i, available: false, left: 0, kitchenStop: own ? { by: own.byName, reason: own.reason || '' } : { product: lack.name } };
  });
}

// Mahsulotning oxirgi kirim narxi (asosiy birlikda) — tannarx uchun
export async function lastPrices() {
  const db = await getDb();
  if (!db) return {};
  const snap = await db.collection('stock_moves').orderBy('atMs', 'desc').limit(300).get().catch(() => ({ docs: [] }));
  const out = {};
  for (const d of snap.docs) {
    for (const l of d.data().lines || []) {
      if (out[l.productId] === undefined && l.qty > 0 && l.sum > 0) out[l.productId] = l.sum / l.qty;
    }
  }
  return out;
}

const toBase = { g: ['kg', 0.001], kg: ['kg', 1], ml: ['l', 0.001], l: ['l', 1], dona: ['dona', 1] };
// Kartaning tannarxi: brutto × oxirgi kirim narxi (birliklar mos kelganda)
export function cardCost(card, products, prices) {
  let sum = 0;
  let known = 0;
  for (const l of card.lines) {
    const p = l.productId ? products.get(l.productId) : null;
    const price = p ? prices[p.id] : undefined;
    if (!p || !price) continue;
    const [bu, f] = toBase[l.unit] || [l.unit, 1];
    const pu = p.unit === 'g' ? 'kg' : p.unit === 'ml' ? 'l' : p.unit;
    const pf = p.unit === 'g' || p.unit === 'ml' ? 1000 : 1; // narx 1 g uchun saqlangan bo'lsa — 1 kg ga
    if (bu !== pu) continue;
    sum += l.gross * f * price * pf;
    known += 1;
  }
  return { cost: Math.round(sum), known, total: card.lines.length };
}
