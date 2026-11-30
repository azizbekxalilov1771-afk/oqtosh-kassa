import crypto from 'node:crypto';
import { AppError, env } from './env.js';
import { getDb } from './firebase.js';
import { readSetting, writeSetting } from './settings.js';
import { listStaff } from './customers.js';
import { getMenu } from './menu.js';
import { str } from './validate.js';

// Xodim xarajatlari: har bir ishchi nima olgani (ovqat, ichimlik, sigaret — menyudan; yoki naqd avans) yozib boriladi
// va ish haqidan ushlanadi. Ro'yxatda hamma ishchi: kassaga kiradigan xodimlar (ofitsiant, kassir, kuryer, omborchi)
// + kassaga kirmaydiganlar (oshpaz, shashlikchi, idish yuvuvchi…) — ularni kassir yoki admin qo'shadi.
//   settings/workers      { items: [{ id: 'w…', name, position, on }] }
//   staff_expenses/{id}   { workerId, workerName, position, day, atMs, lines: [{ itemId, name, qty, price, sum }],
//                           cash, total, note, byId, byName }
// Menyudan olingani ombordagi "hisob bo'yicha qoldiq"dan ham ayiriladi (sotilgandek) — stock.js.

export const POSITIONS = ['Oshpaz', 'Shashlikchi', 'Somsapaz', 'Nonvoy', 'Salatchi', 'Idish yuvuvchi', 'Farrosh', 'Qorovul', 'Administrator', 'Boshqa'];
const ROLE_LABEL = { waiter: 'Ofitsiant', cashier: 'Kassir', courier: 'Kuryer', storekeeper: 'Omborchi', cook: 'Oshpaz' };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: env('TIMEZONE', 'Asia/Tashkent'), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const newId = () => (1e13 - Date.now()).toString(36).padStart(9, '0') + crypto.randomBytes(3).toString('hex');
const money = (v, what = 'Summa') => {
  const n = Math.round(Number(String(v ?? '').replace(/\s/g, '')) || 0);
  if (n < 0 || n > 100_000_000) throw new AppError(400, `${what} noto‘g‘ri.`);
  return n;
};

async function needDb() {
  const db = await getDb();
  if (!db) throw new AppError(503, 'Ma’lumotlar bazasi ulanmagan.');
  return db;
}

// Oy: "2026-11" → 1-kundan oxirgi kungacha
export function monthRange(m) {
  const month = /^\d{4}-\d{2}$/.test(String(m || '')) ? String(m) : today().slice(0, 7);
  const [y, mm] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  return { month, from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

async function extraWorkers() {
  const s = await readSetting('workers', { items: [] });
  return (s.items || []).filter((w) => w && /^w[a-z0-9]{6,20}$/.test(w.id));
}

/** Hamma ishchi: xodimlar (tg:…) + qo'shilgan ishchilar (w…) */
export async function allWorkers() {
  const [staff, extra] = await Promise.all([listStaff().catch(() => []), extraWorkers()]);
  return [
    ...staff.map((s) => ({ id: `tg:${s.id}`, name: s.name || s.phone || 'Xodim', position: ROLE_LABEL[s.role] || 'Xodim', role: s.role, kind: 'staff', on: true })),
    ...extra.map((w) => ({ id: w.id, name: w.name, position: w.position || 'Ishchi', role: '', kind: 'extra', on: w.on !== false })),
  ];
}

const addDay = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
// kunma-kun (faqat "==" so'rovi — har qanday baza va indekssiz ishlaydi); ko'pi bilan 62 kun
async function rangeDocs(from, to) {
  const db = await needDb();
  const days = [];
  for (let d = from; d <= to && days.length < 62; d = addDay(d, 1)) days.push(d);
  const snaps = await Promise.all(days.map((d) => db.collection('staff_expenses').where('day', '==', d).limit(2000).get()));
  return snaps.flatMap((snap) => snap.docs.map((x) => ({ id: x.id, ...x.data() })));
}

/** Ishchilar ro'yxati va oy bo'yicha jami */
export async function listWorkers({ month } = {}) {
  const r = monthRange(month);
  const [workers, docs] = await Promise.all([allWorkers(), rangeDocs(r.from, r.to)]);
  const tot = new Map();
  for (const d of docs) {
    const t = tot.get(d.workerId) || { total: 0, count: 0, last: 0 };
    tot.set(d.workerId, { total: t.total + (d.total || 0), count: t.count + 1, last: Math.max(t.last, d.atMs || 0) });
  }
  const items = workers.filter((w) => w.on || tot.has(w.id)).map((w) => ({ ...w, total: tot.get(w.id)?.total || 0, count: tot.get(w.id)?.count || 0 }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return { month: r.month, items, total: items.reduce((s, w) => s + w.total, 0), positions: POSITIONS };
}

export async function saveWorker(id, body) {
  const name = str(body?.name, 60);
  if (name.length < 2) throw new AppError(400, 'Ishchining ismini yozing.');
  const position = str(body?.position, 40) || 'Ishchi';
  const items = await extraWorkers();
  if (id) {
    const i = items.findIndex((w) => w.id === id);
    if (i < 0) throw new AppError(404, 'Ishchi topilmadi.');
    items[i] = { ...items[i], name, position, on: body?.on !== false };
  } else {
    if (items.some((w) => w.on !== false && w.name.toLowerCase() === name.toLowerCase())) throw new AppError(409, `“${name}” allaqachon bor.`);
    items.push({ id: `w${crypto.randomBytes(5).toString('hex')}`, name, position, on: true });
  }
  if (items.length > 300) throw new AppError(400, 'Ishchilar juda ko‘p.');
  await writeSetting('workers', { items });
  return items.find((w) => (id ? w.id === id : w.name === name && w.on !== false));
}

/** Ishchi olgan narsa: menyudan (narxi menyudagidek) va/yoki naqd avans */
export async function addExpense(actor, body) {
  const workers = await allWorkers();
  const w = workers.find((x) => x.id === String(body?.workerId || ''));
  if (!w) throw new AppError(404, 'Ishchi topilmadi.');
  const menu = await getMenu();
  const byId = new Map((menu.items || []).map((i) => [String(i.id), i]));
  const lines = [];
  for (const l of (Array.isArray(body?.lines) ? body.lines : []).slice(0, 50)) {
    const m = byId.get(String(l?.id || ''));
    if (!m) throw new AppError(409, 'Menyu yangilangan — ro‘yxatni qayta oching.');
    const qty = Math.round((Number(String(l.qty ?? 1).replace(',', '.')) || 0) * 1000) / 1000;
    if (!(qty > 0) || qty > 100) throw new AppError(400, `“${m.name}” miqdori noto‘g‘ri.`);
    const price = Math.round(Number(m.price) || 0);
    lines.push({ itemId: String(m.id), name: m.name, qty, price, sum: Math.round(qty * price) });
  }
  const cash = money(body?.cash, 'Avans summasi');
  const total = lines.reduce((s, l) => s + l.sum, 0) + cash;
  if (!total) throw new AppError(400, 'Nima olganini tanlang yoki avans summasini yozing.');
  const note = str(body?.note, 200);
  if (cash && !lines.length && !note) throw new AppError(400, 'Avans uchun izoh yozing (masalan: “avans”, “yo‘l kira”).');
  const doc = {
    workerId: w.id, workerName: w.name, position: w.position, day: today(), atMs: Date.now(), lines, cash, total, note,
    byId: actor?.id || '', byName: actor?.name || '',
  };
  const db = await needDb();
  const id = newId();
  await db.collection('staff_expenses').doc(id).set(doc);
  return { id, ...doc };
}

const view = (d) => ({ id: d.id, workerId: d.workerId, workerName: d.workerName, position: d.position || '', day: d.day, at: new Date(d.atMs).toISOString(), lines: d.lines || [], cash: d.cash || 0, total: d.total || 0, note: d.note || '', byName: d.byName || '' });

export async function workerExpenses(workerId, { month } = {}) {
  const r = monthRange(month);
  const workers = await allWorkers();
  const w = workers.find((x) => x.id === String(workerId || ''));
  if (!w) throw new AppError(404, 'Ishchi topilmadi.');
  const items = (await rangeDocs(r.from, r.to)).filter((d) => d.workerId === w.id).sort((a, b) => b.atMs - a.atMs).map(view);
  return { month: r.month, worker: w, items, total: items.reduce((s, d) => s + d.total, 0) };
}

// Xato yozilgan bo'lsa: kassir — faqat bugungisini, admin — istalganini
export async function deleteExpense(id, { admin = false } = {}) {
  if (!/^[a-z0-9]{9,20}$/.test(String(id || ''))) throw new AppError(404, 'Yozuv topilmadi.');
  const db = await needDb();
  const ref = db.collection('staff_expenses').doc(String(id));
  const snap = await ref.get();
  if (!snap.exists) throw new AppError(404, 'Yozuv topilmadi.');
  if (!admin && snap.data().day !== today()) throw new AppError(409, 'Faqat bugungi yozuvni o‘chirish mumkin. Eskisini admin o‘chiradi.');
  await ref.delete();
  return { ok: true };
}

/** Ish haqi hisobi uchun: davrdagi har ishchining xarajati */
export async function expensesByWorker(from, to) {
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) return new Map();
  const out = new Map();
  for (const d of await rangeDocs(from, to).catch(() => [])) {
    const t = out.get(d.workerId) || { total: 0, name: d.workerName, position: d.position };
    out.set(d.workerId, { ...t, total: t.total + (d.total || 0) });
  }
  return out;
}

/** Ombor uchun: kunlar bo'yicha ishchilar olgan menyu taomlari { day: { itemId: qty } } */
export async function takenByDay(from, to) {
  const out = {};
  for (const d of await rangeDocs(from, to).catch(() => [])) {
    for (const l of d.lines || []) {
      const day = (out[d.day] ||= {});
      day[l.itemId] = (day[l.itemId] || 0) + (Number(l.qty) || 0);
    }
  }
  return out;
}
