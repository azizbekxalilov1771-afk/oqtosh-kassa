import { getOwnMenu, replaceOwnMenu } from './ownpos.js';
import { getKitchen, saveKitchen } from './kitchen.js';
import { DRINKS } from './menu-presets.js';
import { getMenu, clearMenuMemory } from './menu.js';
import { listProducts, listSuppliers, saveProduct, saveSupplier, patchProduct } from './stock.js';
import { str } from './validate.js';

// Ombor → "Tayyor yetkazib beruvchilar": ta'minotchilar, ularning mahsulotlari (blokda nechta) va menyu.
//   Coca-Cola       — menyudagi Coca-Cola, Fanta, Sprite, Schweppes, Fuse Tea
//   Сочная Долина   — menyudagi qadoqli sharbatlar (Chortoq va Lal Anar'dan tashqari)
//   Lal Anar        — Chortoq suvlari va sharbatlari + Lal Anar sharbatlari
//   Sayhun          — gazli va gazsiz suvlar
//   Shahrisabz aroq savdo — spirtli ichimliklar (faqat zalda)
//   Sigaret yetkazuvchi   — sigaretalar (faqat zalda), 1 blok = 10 pachka
// Har bir mahsulot menyudagi o'z bo'limiga tushadi (Gazli ichimliklar, Sharbatlar, Suvlar, Aroq, Konyak, Vino, Pivo,
// Sigaretalar) — ta'minotchi nomi bilan alohida bo'lim ochilmaydi. Narxlar Toshkent bo'yicha taxminiy, menyuda tahrirlanadi.
// Spirtli ichimlik va sigaret "faqat zalda": saytda, Telegram'da va yetkazishda ko'rinmaydi — onlayn sotish taqiqlangan.
// Qayta bosilsa — bori qayta qo'shilmaydi (nomi bo'yicha), faqat yetishmagani qo'shiladi va ta'minotchiga bog'lanadi.
//
// Menyu ↔ ombor (ensureMenuStock): menyudagi har bir tayyor ichimlik va sigaret (dona bilan sotiladigan) omborda
// xuddi shu nomli bitta mahsulot — o'sha bo'limda, menyudagi tartibda, taomga bog'langan. Sotilgani va ishchilar
// olgani ombordagi hisob qoldig'idan o'zi ayiriladi. Menyuda nomi o'zgarsa — omborda ham; yangi ichimlik qo'shilsa —
// omborda ham paydo bo'ladi; menyudan olib tashlansa — ombordan yashiriladi (tarixi saqlanadi, qaytsa o'zi ko'rinadi).
// Ombor sahifasi ochilganda va menyu o'zgarganda ishlaydi.

const D = (name, price, weight, description) => ({ name, price, weight, description });
const norm = (s) => String(s || '').toLowerCase().replace(/[‘’ʻʼ`']/g, "'").replace(/\s+/g, ' ').trim();

// Hajmdan qadoq: 1 blok nechta (ichimliklar). Shisha aroq/konyak/vino — yashik.
function packFor(name) {
  const n = norm(name);
  if (/banka/.test(n)) return { unit: 'blok', size: 12 };
  const v = /(\d+(?:[.,]\d+)?)\s*l\b/.exec(n);
  const l = v ? Number(v[1].replace(',', '.')) : 0;
  if (!l) return { unit: 'blok', size: 12 };
  if (l <= 0.25) return { unit: 'blok', size: 27 }; // 0,2 L karton sharbat
  if (l <= 0.6) return { unit: 'blok', size: 12 };
  if (l <= 1.1) return { unit: 'blok', size: 12 };
  if (l <= 2) return { unit: 'blok', size: 6 };
  return { unit: 'blok', size: 2 };
}

const COLA_RE = /^(coca-cola|fanta|sprite|schweppes|fuse tea)\b/i;
const LALANAR_RE = /chortoq|lal ?an[ao]r/i;
const PACKED_RE = /\d+(?:[.,]\d+)?\s*l\b/i;

export const SUPPLIERS = [
  {
    name: 'Coca-Cola', note: 'Coca-Cola, Fanta, Sprite, Schweppes, Fuse Tea',
    fromMenu: (i) => COLA_RE.test(i.name),
    // menyuda hali yo'q bo'lsa — "Ichimliklar to'plami"dagi shu brendlar qo'shiladi
    seed: DRINKS.flatMap((c) => c.items.filter((i) => COLA_RE.test(i.name)).map((i) => ({ ...i, category: c.category }))),
  },
  {
    name: 'Сочная Долина', note: 'Qadoqli sharbat va nektarlar',
    fromMenu: (i) => i.category === 'Sharbatlar' && PACKED_RE.test(i.name) && !LALANAR_RE.test(i.name),
    seed: DRINKS.flatMap((c) => c.items.filter((i) => c.category === 'Sharbatlar').map((i) => ({ ...i, category: c.category }))),
  },
  {
    name: 'Lal Anar', note: 'Chortoq mineral suvlari va sharbatlari, Lal Anar sharbatlari',
    fromMenu: (i) => LALANAR_RE.test(i.name),
    seed: [
      ...DRINKS.flatMap((c) => c.items.filter((i) => /chortoq/i.test(i.name)).map((i) => ({ ...i, category: c.category }))),
      { ...D('Chortoq SUV gazli 0,5 L', 5000, '0,5 L', 'Chortoq kuchli gazlangan ichimlik suvi.'), category: 'Suvlar' },
      { ...D('Chortoq SUV gazsiz 1,5 L', 9000, '1,5 L', 'Chortoq gazsiz ichimlik suvi, katta shisha — butun stolga.'), category: 'Suvlar' },
      { ...D('Chortoq mineral suvi 1,5 L', 14000, '1,5 L', 'Chortoq tabiiy mineral suvi, gazli, katta shisha — butun stolga.'), category: 'Suvlar' },
      { ...D('Chortoq sharbati Apelsin 0,5 L', 14000, '0,5 L', 'Chortoq apelsin sharbati, 0,5 litrli shisha.'), category: 'Sharbatlar' },
      { ...D('Chortoq sharbati Olma 0,5 L', 14000, '0,5 L', 'Chortoq olma sharbati, 0,5 litrli shisha.'), category: 'Sharbatlar' },
      { ...D('Chortoq sharbati Gilos 0,5 L', 14000, '0,5 L', 'Chortoq gilos sharbati, 0,5 litrli shisha.'), category: 'Sharbatlar' },
      { ...D('Chortoq sharbati Anor 0,5 L', 14000, '0,5 L', 'Chortoq anor sharbati, 0,5 litrli shisha.'), category: 'Sharbatlar' },
      { ...D('Lal Anar anor sharbati 1 L', 26000, '1 L', 'Lal Anar anor sharbati, 1 litrli qadoq. Sovuq holda stakanlar bilan beriladi.'), category: 'Sharbatlar' },
      { ...D('Lal Anar qovun sharbati 1 L', 26000, '1 L', 'Lal Anar qovun sharbati, 1 litrli qadoq. Sovuq holda beriladi.'), category: 'Sharbatlar' },
    ],
    // Chortoq zavodi qadoqlari: 0,5 L — 12, 1 L — 8, 1,5 L — 6
    pack: (name) => (/chortoq/i.test(name) && /\b1 l\b/i.test(norm(name)) ? { unit: 'blok', size: 8 } : null),
  },
  {
    name: 'Sayhun', note: 'Gazli va gazsiz ichimlik suvlari',
    fromMenu: (i) => /sayhun/i.test(i.name),
    seed: [
      { ...D('Sayhun gazli 0,5 L', 5000, '0,5 L', 'Sayhun gazli ichimlik suvi.'), category: 'Suvlar' },
      { ...D('Sayhun gazsiz 0,5 L', 5000, '0,5 L', 'Sayhun gazsiz ichimlik suvi.'), category: 'Suvlar' },
      { ...D('Sayhun gazli 1 L', 7000, '1 L', 'Sayhun gazli ichimlik suvi, 1 litr.'), category: 'Suvlar' },
      { ...D('Sayhun gazsiz 1 L', 7000, '1 L', 'Sayhun gazsiz ichimlik suvi, 1 litr.'), category: 'Suvlar' },
      { ...D('Sayhun gazli 1,5 L', 9000, '1,5 L', 'Sayhun gazli ichimlik suvi, katta shisha — butun stolga.'), category: 'Suvlar' },
      { ...D('Sayhun gazsiz 1,5 L', 9000, '1,5 L', 'Sayhun gazsiz ichimlik suvi, katta shisha — butun stolga.'), category: 'Suvlar' },
    ],
  },
  {
    name: 'Shahrisabz aroq savdo', note: 'Aroq, konyak, vino, pivo — faqat zalda sotiladi (21 yoshdan)',
    staffOnly: true,
    fromMenu: (i) => ['Aroq', 'Konyak', 'Vino', 'Pivo'].includes(i.category),
    seed: [
      { ...D('Shahrisabz aroq 0,45 L', 80000, '0,45 L', 'Shahrisabz aroqi, 40%. Sovuq holda.'), category: 'Aroq' },
      { ...D('Absolut 0,5 L', 260000, '0,5 L', 'Shved aroqi Absolut, 40%.'), category: 'Aroq' },
      { ...D('Finlandia 0,5 L', 240000, '0,5 L', 'Fin aroqi Finlandia, 40%.'), category: 'Aroq' },
      { ...D('Shahrisabz Reserve konyak 0,45 L', 120000, '0,45 L', 'Shahrisabz Reserve konyagi, 40%.'), category: 'Konyak' },
      { ...D('Ararat 5* 0,5 L', 320000, '0,5 L', 'Arman konyagi Ararat, 5 yillik, 40%.'), category: 'Konyak' },
      { ...D('Gulyakandoz 0,75 L', 150000, '0,75 L', 'O‘zbek desert vinosi (Xovrenko).'), category: 'Vino' },
      { ...D('Qizil quruq vino 0,75 L', 140000, '0,75 L', 'Mahalliy qizil quruq vino, go‘sht taomlariga.'), category: 'Vino' },
      { ...D('Oq quruq vino 0,75 L', 140000, '0,75 L', 'Mahalliy oq quruq vino.'), category: 'Vino' },
      { ...D('Sarbast pivo 0,5 L', 25000, '0,5 L', 'O‘zbek pivosi Sarbast, sovuq holda.'), category: 'Pivo' },
      { ...D('Tuborg Green 0,5 L', 28000, '0,5 L', 'Tuborg Green pivosi, sovuq holda.'), category: 'Pivo' },
      { ...D('Pulsar pivo 0,5 L', 25000, '0,5 L', 'Pulsar pivosi, sovuq holda.'), category: 'Pivo' },
    ],
    // aroq/konyak — 1 yashik = 20 (0,5 L) / 12; vino — 6 ta; pivo — 20 ta
    pack: (name, category) => ({ Aroq: { unit: 'yashik', size: 20 }, Konyak: { unit: 'yashik', size: 12 }, Vino: { unit: 'yashik', size: 6 }, Pivo: { unit: 'yashik', size: 20 } })[category] || { unit: 'yashik', size: 12 },
  },
  {
    name: 'Sigaret yetkazuvchi', note: 'Sigaretalar — faqat zalda sotiladi (21 yoshdan)',
    staffOnly: true, unit: 'pachka',
    fromMenu: (i) => i.category === 'Sigaretalar',
    seed: [
      ['Marlboro Red', 30000], ['Marlboro Gold', 30000], ['Parliament Aqua Blue', 38000], ['Parliament Night Blue', 38000],
      ['L&M Red', 22000], ['L&M Blue', 22000], ['Bond Street Blue', 20000], ['Chesterfield Blue', 24000],
      ['Kent Blue', 30000], ['Kent Silver', 30000], ['Dunhill Blue', 34000], ['Pall Mall Red', 22000], ['Rothmans Blue', 20000],
      ['Winston Blue', 26000], ['Winston Silver', 26000], ['Camel Blue', 26000], ['LD Blue', 20000], ['Sobranie Black', 38000],
      ['Esse Change', 26000],
    ].map(([n, p]) => ({ ...D(n, p, '1 pachka', `${n} sigaretasi, 1 pachka (20 dona).`), category: 'Sigaretalar' })),
    pack: () => ({ unit: 'blok', size: 10 }),
  },
];

export function supplierPresetSummary() {
  return { suppliers: SUPPLIERS.map((s) => ({ name: s.name, note: s.note, count: s.seed.length, staffOnly: Boolean(s.staffOnly) })) };
}

const newMenuId = () => `o${Math.floor(1e8 + Math.random() * 9e8)}`;

export async function applySupplierPreset() {
  // 1) menyu: yetishmagan mahsulotlar o'z bo'limiga
  const m = (await getOwnMenu()) || { items: [], categories: [], categoryImages: {} };
  const items = [...m.items];
  const categories = [...m.categories];
  const have = new Map(items.map((i) => [norm(i.name), i]));
  let menuAdded = 0;
  let menuMarked = 0;
  const touched = new Set();
  for (const s of SUPPLIERS) {
    // Coca-Cola va sharbatlar — "menyudagi": menyuda shu brend bo'lsa, faqat o'shalar olinadi
    const existing = items.filter((i) => s.fromMenu(i));
    const seed = ['Coca-Cola', 'Сочная Долина'].includes(s.name) && existing.length ? [] : s.seed;
    for (const it of seed) {
      const cur = have.get(norm(it.name));
      if (cur) continue;
      const item = { id: newMenuId(), name: it.name, price: it.price, weight: it.weight, description: it.description, category: it.category, available: true, ...(s.staffOnly ? { staffOnly: true } : {}) };
      items.push(item);
      have.set(norm(it.name), item);
      if (!categories.includes(it.category)) categories.push(it.category);
      touched.add(it.category);
      menuAdded += 1;
    }
    // spirtli ichimlik va sigaret — menyuda bor bo'lsa ham "faqat zalda"
    if (s.staffOnly) {
      for (let k = 0; k < items.length; k += 1) {
        if (s.fromMenu(items[k]) && !items[k].staffOnly) {
          items[k] = { ...items[k], staffOnly: true };
          menuMarked += 1;
        }
      }
    }
  }
  if (menuAdded || menuMarked) await replaceOwnMenu({ ...m, items, categories });
  // tayyor ichimlik va sigaret oshxonaga chek bo'lib chiqmasin
  if (touched.size) {
    const k = await getKitchen();
    const mapped = new Set((k.stations || []).flatMap((x) => x.categories || []));
    const skip = new Set(k.skip?.categories || []);
    const add = [...touched].filter((c) => !mapped.has(c) && !skip.has(c));
    if (add.length) await saveKitchen({ skip: { categories: [...skip, ...add], items: k.skip?.items || [] } });
  }

  // 2) ombor: ta'minotchilar; mahsulotlar — menyudan (menyu bilan bir xil ro'yxat, blokda nechtaligi bilan)
  const sups = new Map((await listSuppliers({ all: true })).map((x) => [norm(x.name), x]));
  let suppliersAdded = 0;
  for (const s of SUPPLIERS) {
    if (sups.has(norm(s.name))) continue;
    sups.set(norm(s.name), await saveSupplier('', { name: s.name, note: s.note }));
    suppliersAdded += 1;
  }
  clearMenuMemory();
  const sync = await ensureMenuStock({ force: true });
  const prods = await listProducts();
  const report = SUPPLIERS.map((s) => ({ name: s.name, products: prods.filter((p) => p.supplierId === sups.get(norm(s.name))?.id).length }));
  return {
    menuAdded, menuMarked, categories: [...touched], suppliersAdded, suppliers: report,
    productsAdded: sync.added, productsLinked: sync.linked, tracked: sync.tracked, hidden: sync.hidden, problems: sync.problems,
  };
}

/* ───────── menyu ↔ ombor ───────── */
const PIECE = new Set(['dona', 'pachka', 'shisha', 'butilka', 'banka', 'porsiya']);
const DRINK_CAT_RE = /ichimlik|sharbat|(^|\s)suv|energetik|sovuq choy|pivo|aroq|konyak|vino|viski|spirtli|sigaret|напит|сок|вод[аы]|пиво|водк|коньяк|вино|виски|сигарет/i;
const HOT_CAT_RE = /issiq|qahva|kofe|^choy|кофе|^чай|горяч/i;
// o'zimiz tayyorlaydigan yoki quyib beriladigan — donalab omborga kirmaydi
const MADE_RE = /kompot|limonad|fresh|mors|ayron|kokteyl|mojito|moxito|smuzi|choynak|razliv|kran|компот|лимонад|фреш|морс|айран|коктейл|мохито|смузи|чайник|разлив/i;
const PORTION_RE = /\d+\s*(?:g|gr|gramm)\b|\d+\s*(?:гр|г)(?![а-яё])/i;
const VOLUME_RE = /\d+(?:[.,]\d+)?\s*(?:l|litr|ml|л|литр|мл)(?![a-zа-яё])/i;
const STRONG_CAT_RE = /sigaret|aroq|konyak|vino|pivo|spirtli|viski|сигарет|водк|коньяк|вино|пиво|виски/i;

/** Menyudagi taom donalab sotiladigan tayyor ichimlik/sigaretmi (omborda alohida mahsulot bo'ladi) */
export function isPackaged(i) {
  if (!i || i.perKg) return false;
  const name = String(i.name || '');
  const cat = String(i.category || '');
  if (MADE_RE.test(name) || PORTION_RE.test(name)) return false;
  if (SUPPLIERS.some((s) => s.fromMenu(i))) return true;
  if (!DRINK_CAT_RE.test(cat) || HOT_CAT_RE.test(cat)) return false;
  if (STRONG_CAT_RE.test(cat)) return true;
  return VOLUME_RE.test(name) || /banka|shisha|butilka|банка|бутыл/i.test(name);
}

function packOf(it, s) {
  const cat = String(it.category || '');
  if (/sigaret|сигарет/i.test(cat)) return { unit: 'blok', size: 10 };
  const own = s?.pack?.(it.name, it.category);
  if (own) return own;
  if (/aroq|водк|viski|виски/i.test(cat)) return { unit: 'yashik', size: 20 };
  if (/konyak|коньяк/i.test(cat)) return { unit: 'yashik', size: 12 };
  if (/vino|вино/i.test(cat)) return { unit: 'yashik', size: 6 };
  if (/pivo|пиво/i.test(cat)) return { unit: 'yashik', size: 20 };
  return packFor(it.name);
}

async function syncMenuStock() {
  const menu = await getMenu();
  const items = menu.items || [];
  // menyu yuklanmagan bo'lsa — hech narsaga tegilmaydi (aks holda hamma ichimlik yashirilib ketardi)
  if (!items.length || menu.source === 'none') return { tracked: 0, added: 0, linked: 0, renamed: 0, shown: 0, hidden: [], problems: [], skipped: true, at: Date.now() };
  const [products, suppliers] = await Promise.all([listProducts({ all: true }), listSuppliers({ all: true })]);
  const sups = new Map(suppliers.filter((x) => x.on).map((x) => [norm(x.name), x]));
  const menuIds = new Set(items.map((i) => String(i.id)));
  const menuNames = new Set(items.map((i) => norm(i.name)));
  const byLink = new Map(products.filter((p) => p.menuItemId && menuIds.has(p.menuItemId)).map((p) => [p.menuItemId, p]));
  const byName = new Map(products.map((p) => [norm(p.name), p]));
  const used = new Set();
  const cats = new Set(['ichimliklar', 'spirtli ichimliklar', 'sigaretalar']);
  const r = { tracked: 0, added: 0, linked: 0, renamed: 0, shown: 0, hidden: [], problems: [] };
  for (const [order, it] of items.entries()) {
    if (!isPackaged(it)) continue;
    r.tracked += 1;
    const id = String(it.id);
    const name = str(it.name, 60);
    const category = str(it.category, 40);
    cats.add(norm(category));
    const s = SUPPLIERS.find((x) => x.fromMenu(it));
    const sup = s ? sups.get(norm(s.name)) : null;
    const cig = /sigaret|сигарет/i.test(category);
    let p = byLink.get(id);
    if (!p) {
      const same = byName.get(norm(name));
      if (same && (used.has(same.id) || (same.menuItemId && menuIds.has(same.menuItemId) && same.menuItemId !== id))) {
        r.problems.push(`${name}: menyuda shu nomli taom ikkita — birining nomini o‘zgartiring`);
        continue;
      }
      p = same;
    }
    if (!p) {
      const pack = packOf(it, s);
      try {
        const saved = await saveProduct('', { name, unit: cig ? 'pachka' : 'dona', category, packs: [pack], minQty: pack.size, supplierId: sup?.id || '', menuItemId: id, order });
        used.add(saved.id);
        byName.set(norm(name), saved);
        r.added += 1;
      } catch (e) {
        r.problems.push(`${name}: ${e.message}`);
      }
      continue;
    }
    used.add(p.id);
    if (!PIECE.has(p.unit)) {
      r.problems.push(`${p.name}: asosiy o‘lchovi “${p.unitLabel}” — menyuda donalab sotiladi. Ombor → Mahsulotlar → Tahrirlash: asosiy o‘lchovni “${cig ? 'pachka' : 'dona'}” qiling, qadoqqa “1 blok = …” yozing`);
      continue;
    }
    const patch = {};
    if (p.menuItemId !== id) patch.menuItemId = id;
    if (p.name !== name) {
      const other = byName.get(norm(name));
      if (other && other.id !== p.id) r.problems.push(`${p.name}: omborda “${name}” degan boshqa mahsulot ham bor — ortiqchasining nomini o‘zgartiring`);
      else patch.name = name;
    }
    if (p.category !== category) patch.category = category;
    if (p.order !== order) patch.order = order;
    if (!p.supplierId && sup) patch.supplierId = sup.id;
    if (!p.packs.length) patch.packs = [packOf(it, s)];
    if (!p.on && p.autoOff) Object.assign(patch, { on: true, autoOff: false });
    if (!Object.keys(patch).length) continue;
    await patchProduct(p.id, patch);
    if (patch.name) byName.set(norm(name), { ...p, name });
    if (patch.menuItemId && !p.menuItemId) r.linked += 1;
    if (patch.name) r.renamed += 1;
    if (patch.on) r.shown += 1;
  }
  // menyuda yo'q ichimlik/sigaret — ombor ro'yxatidan yashiriladi (o'chirilmaydi: kirim va qoldiq tarixi qoladi)
  for (const p of products) {
    if (!p.on || used.has(p.id) || !PIECE.has(p.unit)) continue;
    if ((p.menuItemId && menuIds.has(p.menuItemId)) || menuNames.has(norm(p.name))) continue;
    if (!p.menuItemId && !cats.has(norm(p.category))) continue;
    await patchProduct(p.id, { on: false, autoOff: true });
    r.hidden.push(p.name);
  }
  return { ...r, at: Date.now() };
}

let pending = null;
let again = false;
let last = null;
/** Menyu bilan omborni moslash. Odatda 20 soniyada bir martadan ko'p emas; menyu o'zgarganda — force */
export async function ensureMenuStock({ force = false } = {}) {
  if (pending) {
    if (force) again = true;
    return pending;
  }
  if (!force && last && Date.now() - last.at < 20_000) return last;
  pending = (async () => {
    try {
      do {
        again = false;
        last = await syncMenuStock();
      } while (again);
      return last;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/** Menyu o'zgardi — javobni kutdirmasdan orqada moslanadi */
export function menuStockSoon() {
  setTimeout(() => ensureMenuStock({ force: true }).catch((e) => console.warn('[ombor] menyu bilan moslash:', e.message)), 0);
}
