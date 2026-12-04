import crypto from 'node:crypto';
import { AppError } from './env.js';
import { getDb } from './firebase.js';
import { readSetting, writeSetting } from './settings.js';
import { getTables, fixLabel, tableLabel } from './tables.js';
import { tableKey } from './pos.js';
import { callView } from './calls.js';
import { liveItems, voidedItems, movedItems } from './items.js';
import { shiftForPayment, currentShiftId } from './shifts.js';
import { str } from './validate.js';
import { methodLabels } from './payments.js';
import { debtPayment, recordDebt } from './debts.js';
import { misonLive, ourExternalId } from './mison-live.js';

// Stol hisobi ("shot"): bitta stolni bitta mijoz egallaydi, keyingi buyurtmalari shu hisobga qo'shiladi.
// Ofitsiant "Mijoz ketdi" (yoki kassir "Yopish") bosganda hisob yopiladi va stol bo'shaydi.
//   tabs/{id}:          { status: open|closed|merged, tableIds, tableLabels, customerId, customerName, customerPhone,
//                         waiterId, waiterName, servicePct, openedAtMs, updatedAtMs, closedAtMs, closedByName, mergedInto }
//   table_state/{key}:  { tabId, customerId, tableLabel, sinceMs } — stol band (kim egallagani boshqa mijozga ko'rinmaydi)

const newId = () => (1e13 - Date.now()).toString(36).padStart(9, '0') + crypto.randomBytes(3).toString('hex');
export const stateKey = (where) => (where.misonTableId !== undefined && where.misonTableId !== null ? `m${where.misonTableId}` : `t${tableKey(where.table) || 'x'}`);

// Chek tarixi: hisobdagi har amal (ko'chirish, birlashtirish, ofitsiant, chegirma, chek chiqarish…) kim, qachon
const logOf = (tab, actor, kind, text) => [...(tab.log || []), { atMs: Date.now(), byName: actor?.name || '', kind, text: String(text || '').slice(0, 200) }].slice(-150);
export async function addTabLog(id, actor, kind, text) {
  const db = await getDb();
  if (!db || !/^[a-z0-9]{9,20}$/.test(String(id || ''))) return;
  const ref = db.collection('tabs').doc(String(id));
  const snap = await ref.get().catch(() => null);
  if (snap?.exists) await ref.update({ log: logOf(snap.data(), actor, kind, text) }).catch(() => {});
}

async function needDb() {
  const db = await getDb();
  if (!db) throw new AppError(503, 'Firebase ulanmagan.');
  return db;
}

/* ── xizmat foizi: admin panel → Stollar ── */
export const getServiceConfig = () => readSetting('tables_config', { defaultPct: 0, perTable: {} });
export async function saveServiceConfig(b) {
  const pct = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 50) throw new AppError(400, 'Xizmat foizi 0–50 oralig‘ida bo‘lsin.');
    return Math.round(n * 10) / 10;
  };
  const perTable = {};
  for (const [id, v] of Object.entries(b?.perTable || {}).slice(0, 500)) if (/^[\w-]{1,40}$/.test(id) && v !== '' && v !== null) perTable[id] = pct(v);
  return writeSetting('tables_config', { defaultPct: pct(b?.defaultPct ?? 0), perTable });
}
const pctFor = (conf, where) => {
  const id = where.misonTableId !== undefined && where.misonTableId !== null ? String(where.misonTableId) : '';
  return id && conf.perTable?.[id] !== undefined ? conf.perTable[id] : conf.defaultPct || 0;
};

/* ── chek raqami: har kuni 1 dan — 1, 2, 3… (stol hisobi, saboy, bo'lingan chek, yetkazish) ── */
// Bitta stoldagi hamma buyurtma (qo'shimchalar ham) shu raqam bilan oshxonaga, hisob va to'lov chekiga chiqadi.
export async function newCheckNo() {
  const db = await needDb();
  const day = dayOf(Date.now());
  return db.runTransaction(async (t) => {
    const ref = db.collection('counters').doc('checks');
    const snap = await t.get(ref);
    const cur = snap.exists ? snap.data() : {};
    const n = cur.day === day ? (cur.n || 0) + 1 : 1;
    t.set(ref, { day, n });
    return n;
  });
}

/** Hisob raqami (yo'q bo'lsa — beriladi: yangilanishdan oldin ochilgan hisoblar uchun) */
export async function tabCheckNo(tabId) {
  const db = await needDb();
  const ref = db.collection('tabs').doc(String(tabId));
  const snap = await ref.get();
  if (!snap.exists) return 0;
  if (snap.data().number) return snap.data().number;
  const n = await newCheckNo();
  await ref.update({ number: n });
  return n;
}

/* ── mijoz: stolni egallash yoki o'z hisobiga qo'shish ── */
export async function attachToTable(customer, where) {
  const db = await needDb();
  const key = stateKey(where);
  const mine = await db.collection('table_state').where('customerId', '==', customer.id).limit(3).get();
  const other = mine.docs.find((d) => d.id !== key);
  if (other) throw Object.assign(new AppError(409, `Siz hozir ${other.data().tableLabel || 'boshqa stol'}dasiz. Boshqa stolga o‘tish uchun ofitsiantga ayting.`), { code: 'table-busy' });
  const pct = pctFor(await getServiceConfig(), where);
  const tabId = await db.runTransaction(async (t) => {
    const sref = db.collection('table_state').doc(key);
    const snap = await t.get(sref);
    if (snap.exists) {
      const s = snap.data();
      // Ofitsiant/kassa ochgan stol (mijoz hali yo'q) — QR'ni skanerlagan mijoz shu hisobga qo'shiladi
      if (!s.customerId) {
        t.update(sref, { customerId: customer.id });
        t.update(db.collection('tabs').doc(s.tabId), { customerId: customer.id, customerName: customer.name || customer.firstName || '', customerPhone: customer.phone || '', updatedAtMs: Date.now() });
        return s.tabId;
      }
      if (s.customerId !== customer.id) throw Object.assign(new AppError(409, 'Bu stol band. Boshqa stolni tanlang yoki ofitsiantni chaqiring.'), { code: 'table-busy' });
      return s.tabId;
    }
    const tabId = newId();
    const now = Date.now();
    t.set(db.collection('tabs').doc(tabId), {
      status: 'open', tableIds: [key], tableLabels: [where.tableLabel], hall: where.tableHall || '',
      customerId: customer.id, customerName: customer.name || customer.firstName || '', customerPhone: customer.phone || '',
      waiterId: '', waiterName: '', servicePct: pct, openedAtMs: now, updatedAtMs: now,
    });
    t.set(sref, { tabId, customerId: customer.id, tableLabel: where.tableLabel, sinceMs: now });
    return tabId;
  });
  await tabCheckNo(tabId);
  return tabId;
}

/* ── xodim: bo'sh stolga buyurtma (mijozsiz hisob) va saboy ── */
export async function attachStaffTable(where, actor) {
  const db = await needDb();
  const key = stateKey(where);
  const pct = pctFor(await getServiceConfig(), where);
  const tabId = await db.runTransaction(async (t) => {
    const sref = db.collection('table_state').doc(key);
    const snap = await t.get(sref);
    if (snap.exists) return snap.data().tabId; // band stol — o'sha hisobga qo'shiladi
    const tabId = newId();
    const now = Date.now();
    t.set(db.collection('tabs').doc(tabId), {
      status: 'open', kind: 'table', tableIds: [key], tableLabels: [where.tableLabel], hall: where.tableHall || '',
      customerId: '', customerName: '', customerPhone: '', staffOpened: true, openedByName: actor.name,
      waiterId: actor.role === 'waiter' ? actor.id : '', waiterName: actor.role === 'waiter' ? actor.name : '',
      servicePct: pct, openedAtMs: now, updatedAtMs: now,
    });
    t.set(sref, { tabId, customerId: '', tableLabel: where.tableLabel, sinceMs: now });
    return tabId;
  });
  await tabCheckNo(tabId);
  return tabId;
}

// Saboy (olib ketish): stolga bog'lanmagan hisob, xizmat foizi yo'q. Nomi — chek raqami bilan: "Saboy #7"
export async function openSaboyTab(actor) {
  const db = await needDb();
  const tabId = newId();
  const now = Date.now();
  const number = await newCheckNo();
  await db.collection('tabs').doc(tabId).set({
    status: 'open', kind: 'saboy', number, tableIds: [], tableLabels: [`Saboy #${number}`], hall: '',
    customerId: '', customerName: '', customerPhone: '', staffOpened: true, openedByName: actor.name,
    waiterId: actor.role === 'waiter' ? actor.id : '', waiterName: actor.role === 'waiter' ? actor.name : '',
    servicePct: 0, openedAtMs: now, updatedAtMs: now,
  });
  return tabId;
}

export async function loadOpenTab(id) {
  const db = await needDb();
  const { tab } = await loadTab(db, id);
  if (tab.status !== 'open') throw new AppError(409, 'Bu hisob yopilgan.');
  return tab;
}

// Hisobni bo'lish: shu stolning yangi cheki (2-, 3-chek…). Stolga bog'lanmaydi — stolda asosiy hisob qoladi;
// ofitsiant, xizmat foizi va foizli chegirma asosiy hisobdan olinadi.
export async function openSplitTab(parentId, actor) {
  const db = await needDb();
  const { tab } = await loadTab(db, parentId);
  if (tab.status !== 'open') throw new AppError(409, 'Bu hisob yopilgan.');
  const rootId = tab.parentId || parentId;
  const siblings = await db.collection('tabs').where('parentId', '==', rootId).get();
  const splitNo = Math.max(1, ...siblings.docs.map((d) => d.data().splitNo || 1)) + 1;
  const id = newId();
  const now = Date.now();
  const number = await newCheckNo();
  await db.collection('tabs').doc(id).set({
    status: 'open', kind: tab.kind === 'saboy' ? 'saboy' : 'split', parentId: rootId, splitNo, number,
    tableIds: [], tableLabels: tab.tableLabels || [], hall: tab.hall || '',
    customerId: '', customerName: tab.customerName || '', customerPhone: tab.customerPhone || '', staffOpened: true, openedByName: actor.name || '',
    waiterId: tab.waiterId || '', waiterName: tab.waiterName || '', servicePct: tab.servicePct || 0,
    ...(tab.discount?.type === 'pct' ? { discount: tab.discount } : {}),
    openedAtMs: now, updatedAtMs: now,
  });
  await addTabLog(parentId, actor, 'split', `Hisob bo‘lindi: ${splitNo}-chek (#${number}) ochildi`);
  return { id, splitNo, number };
}

/* ── ko'rinishlar ── */
export async function openTabIds(db, ids) {
  const uniq = [...new Set(ids.filter(Boolean))];
  const snaps = await Promise.all(uniq.map((id) => db.collection('tabs').doc(id).get().catch(() => null)));
  return new Set(snaps.filter((s) => s?.exists && s.data().status === 'open').map((s) => s.id));
}

export async function tabIdForTable(misonTableId) {
  const db = await needDb();
  const snap = await db.collection('table_state').doc(`m${misonTableId}`).get();
  return snap.exists ? snap.data().tabId : null;
}

export async function tabOrdersOf(tabId) {
  return tabOrders(await needDb(), tabId);
}

async function tabOrders(db, tabId) {
  const snap = await db.collection('orders').where('tabId', '==', tabId).limit(100).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.createdAtMs - b.createdAtMs);
}

export function tabTotals(tab, orders) {
  const live = orders.filter((o) => o.status === 'qabul');
  const subtotal = live.reduce((s, o) => s + o.total, 0);
  const pending = orders.filter((o) => o.status === 'yangi').reduce((s, o) => s + o.total, 0);
  // Saboy (olib ketiladigan) taomlarga xizmat haqi qo'shilmaydi
  const takeaway = tab.kind === 'saboy' ? subtotal : live.filter((o) => o.takeaway).reduce((s, o) => s + o.total, 0);
  // Chegirma taomlarga beriladi; xizmat haqi chegirmadan keyingi summadan hisoblanadi
  const d = tab.discount;
  const discountAmt = !d || !subtotal ? 0 : Math.min(subtotal, d.type === 'pct' ? Math.round((subtotal * d.value) / 100) : Math.round(d.value));
  const ratio = subtotal ? (subtotal - discountAmt) / subtotal : 1;
  const service = tab.kind === 'saboy' ? 0 : Math.round(((subtotal - takeaway) * ratio * (tab.servicePct || 0)) / 100);
  return { subtotal, pending, takeaway, discountAmt, service, total: subtotal - discountAmt + service };
}

const roundView = (o) => ({
  id: o.id, number: o.number, checkNo: o.checkNo || 0, status: o.status, items: liveItems(o.items), voided: voidedItems(o.items), moved: movedItems(o.items), total: o.total, comment: o.comment || '',
  createdAt: o.createdAtMs ? new Date(o.createdAtMs).toISOString() : '', acceptedByName: o.acceptedByName || '',
  takeaway: Boolean(o.takeaway), byStaff: Boolean(o.byStaff),
});

export function tabView(id, tab, orders, { staff = false } = {}) {
  return {
    id, number: tab.number || 0, status: tab.status, kind: tab.kind || 'table', tableLabel: `${(tab.tableLabels || []).map((l) => fixLabel(l, tab.hall)).join(' + ')}${tab.splitNo ? ` · ${tab.splitNo}-chek` : ''}`, tableIds: tab.tableIds || [], hall: tab.hall || '',
    ...(tab.splitNo ? { splitNo: tab.splitNo, parentId: tab.parentId || '' } : {}),
    servicePct: tab.servicePct || 0, guests: tab.guests || 0, note: tab.note || '', ...tabTotals(tab, orders),
    discount: tab.discount ? { type: tab.discount.type, value: tab.discount.value, reason: tab.discount.reason || '', byName: tab.discount.byName || '' } : null,
    rounds: orders.map(roundView), openedAt: new Date(tab.openedAtMs).toISOString(),
    closedAt: tab.closedAtMs ? new Date(tab.closedAtMs).toISOString() : '',
    waiterName: tab.waiterName || '', call: tab.status === 'open' ? callView(tab.call) : null,
    ...(staff ? {
      waiterId: tab.waiterId || '', customerName: tab.customerName || '', customerPhone: tab.customerPhone || '', closedByName: tab.closedByName || '', mergedInto: tab.mergedInto || '', payment: tab.payment || null, shiftId: tab.shiftId || '', movedFrom: tab.movedFrom || '', billPrintedAt: tab.billPrintedAtMs ? new Date(tab.billPrintedAtMs).toISOString() : '',
      cancelled: tab.cancelledAtMs ? { at: new Date(tab.cancelledAtMs).toISOString(), reason: tab.cancelReason || '', byName: tab.cancelledByName || '', sum: tab.cancelledSum || 0 } : null,
      log: (tab.log || []).map((l) => ({ at: new Date(l.atMs).toISOString(), byName: l.byName || '', kind: l.kind || '', text: l.text || '' })),
      reopens: (tab.reopens || []).map((r) => ({ at: new Date(r.atMs).toISOString(), byName: r.byName || '', reason: r.reason || '', total: r.total || 0, payment: r.payment ? { label: r.payment.label || '', amount: r.payment.amount || 0 } : null, cancelled: Boolean(r.cancelled) })),
    } : {}),
  };
}

async function loadTab(db, id) {
  if (!/^[a-z0-9]{9,20}$/.test(String(id || ''))) throw new AppError(404, 'Hisob topilmadi.');
  const snap = await db.collection('tabs').doc(id).get();
  if (!snap.exists) throw new AppError(404, 'Hisob topilmadi.');
  return { ref: snap.ref, tab: snap.data() };
}

export async function getTabForStaff(id) {
  const db = await needDb();
  const { tab } = await loadTab(db, id);
  return tabView(id, tab, await tabOrders(db, id), { staff: true });
}

// Mijozning ochiq stol hisobi (bo'lmasa null)
export async function getCustomerTab(customer) {
  const db = await needDb();
  const snap = await db.collection('table_state').where('customerId', '==', customer.id).limit(1).get();
  if (snap.empty) return null;
  const tabId = snap.docs[0].data().tabId;
  const t = await db.collection('tabs').doc(tabId).get();
  if (!t.exists || t.data().status !== 'open') return null;
  return tabView(tabId, t.data(), await tabOrders(db, tabId));
}

// Mijozga: qaysi stollar band (kim egallagani ko'rsatilmaydi) va o'zining stoli
export async function tableOccupancy(customerId = '') {
  const db = await needDb();
  const snap = await db.collection('table_state').limit(500).get();
  const busy = [];
  let mine = null;
  for (const d of snap.docs) {
    if (!d.id.startsWith('m')) continue;
    const s = d.data();
    if (customerId && s.customerId === customerId) mine = { tableId: d.id.slice(1), tabId: s.tabId };
    else busy.push(d.id.slice(1));
  }
  return { busy, mine };
}

export async function listTabs({ scope = 'open', days = 1.5 } = {}) {
  const db = await needDb();
  const snap = await db.collection('tabs').orderBy('openedAtMs', 'desc').limit(scope === 'open' ? 200 : 500).get();
  const from = Date.now() - Math.min(31, Math.max(0.5, Number(days) || 1.5)) * 86_400_000;
  const docs = snap.docs.filter((d) => (scope === 'open' ? d.data().status === 'open' : d.data().status === 'closed' && (d.data().closedAtMs || 0) > from));
  return Promise.all(docs.map(async (d) => tabView(d.id, d.data(), await tabOrders(db, d.id), { staff: true })));
}

// Stol holati: band; hisob cheki chiqqan (chekdan keyin yangi buyurtma bo'lmagan) — boshqa rangda
const tableTab = (t) => {
  const last = t.rounds.reduce((m, r) => (r.createdAt > m ? r.createdAt : m), '');
  return {
    id: t.id, kind: t.kind, total: t.total, pending: t.pending, waiterId: t.waiterId || '', waiterName: t.waiterName, rounds: t.rounds.length, openedAt: t.openedAt,
    billPrinted: Boolean(t.billPrintedAt && t.billPrintedAt >= last), call: t.call || null,
  };
};

// Mison kassasining o'zida ochilgan stol cheklari (bizning sayt yubormagan) — stolga biriktiriladi
const lower = (v) => String(v || '').trim().toLowerCase();
function misonTableOf(halls, c) {
  for (const h of halls) for (const x of h.tables) if (c.tableId && String(x.id) === c.tableId) return x;
  // nom bo'yicha: "Основной зал / 8" yoki "8"
  const parts = String(c.tableName || '').split(' / ');
  const tName = parts.pop() || '';
  const hName = c.hallName || parts.join(' / ');
  const want = tableKey(tName);
  if (!want) return null;
  const hits = halls.filter((h) => !hName || lower(h.name) === lower(hName)).flatMap((h) => h.tables.filter((x) => tableKey(x.name) === want));
  return hits.length === 1 ? hits[0] : null;
}
const misonSum = (list) => ({
  count: list.length,
  total: list.reduce((a, c) => a + c.total, 0),
  guests: list.reduce((a, c) => a + (c.guests || 0), 0) || null,
  waiterName: [...new Set(list.map((c) => c.waiterName).filter(Boolean))].join(', '),
  openedAt: list.map((c) => c.openedAt).filter(Boolean).sort()[0] || '',
  ids: list.map((c) => c.id),
});

// Ofitsiant va kassa uchun: zal → stollar, har birining holati (sayt hisobi va Mison kassasidagi ochiq chek)
export async function staffTableMap() {
  const [tables, open, live] = await Promise.all([getTables(), listTabs({ scope: 'open' }), misonLive().catch(() => null)]);
  const byKey = new Map();
  for (const t of open) for (const k of t.tableIds) byKey.set(k, t);
  const halls = tables.halls.map((h) => ({
    id: h.id, name: h.name,
    tables: h.tables.map((x) => {
      const t = byKey.get(`m${x.id}`);
      const splits = t ? open.filter((o) => o.parentId === t.id).length : 0; // shu stolning qo'shimcha cheklari
      return { id: x.id, name: x.name, label: tableLabel(tables.halls, h, x), capacity: x.capacity || null, tab: t ? { ...tableTab(t), ...(splits ? { splits } : {}) } : null };
    }),
  }));
  // Mison'da yo'q (qo'lda yozilgan) stollardagi hisoblar
  const known = new Set(tables.halls.flatMap((h) => h.tables.map((x) => `m${x.id}`)));
  const loose = open.filter((t) => !t.tableIds.some((k) => known.has(k))).map((t) => ({ ...t, ...tableTab(t) }));
  if (!live) return { halls, loose };
  // Mison: zal cheklari (olib ketish va yetkazish — stolsiz, bu yerda ko'rsatilmaydi); saytdan yuborilganlari — tashlab ketiladi
  const cheques = live.cheques.filter((c) => (c.orderType === 1 || c.tableId) && !ourExternalId(c.externalId));
  const byTable = new Map();
  const misonLoose = [];
  for (const c of cheques) {
    const x = misonTableOf(halls, c);
    if (x) byTable.set(x.id, [...(byTable.get(x.id) || []), c]);
    else misonLoose.push({ id: `mison:${c.id}`, name: c.tableName || `Mison chek ${c.number || c.id}`, hall: c.hallName, mison: misonSum([c]) });
  }
  for (const h of halls) for (const x of h.tables) if (byTable.has(x.id)) x.mison = misonSum(byTable.get(x.id));
  return {
    halls, loose,
    mison: {
      error: live.error || '', onlineEnabled: live.onlineEnabled !== false, shiftOpen: live.shiftOpen !== false,
      lastSyncAt: live.lastSyncAt || '', at: live.atMs ? new Date(live.atMs).toISOString() : '',
      cheques, loose: misonLoose,
    },
  };
}

/* ── xodim amallari ── */
async function freeTables(db, tabId, keys) {
  for (const k of keys) {
    const s = await db.collection('table_state').doc(k).get();
    if (s.exists && s.data().tabId === tabId) await s.ref.delete();
  }
}

// Toshkent kuni (YYYY-MM-DD) — Owner hisobotlari kunlar bo'yicha yig'adi
const dayOf = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TIMEZONE || 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

export const PAY_METHODS = { naqd: 'Naqd', karta: 'Karta (terminal)', click: 'Click', payme: 'Payme', uzum: 'Uzum', boshqa: 'Boshqa' };

// methods: { key: label } — admin yoqqan to'lov turlari (bo'lmasa — standart ro'yxat)
export function paymentOf(raw, total, actor, methods = PAY_METHODS) {
  if (!raw) return null;
  if (raw.debt) return debtPayment(raw, total, actor, methods); // hammasi yoki bir qismi qarzga
  if (raw.method && !methods[raw.method]) throw new AppError(400, 'Bu to‘lov turi o‘chirilgan. Sahifani yangilang.');
  const method = methods[raw.method] ? raw.method : Object.keys(methods)[0] || 'naqd';
  const received = raw.received === undefined || raw.received === '' || raw.received === null ? total : Math.round(Number(String(raw.received).replace(/\s/g, '')));
  if (!Number.isFinite(received) || received < 0 || received > 1e9) throw new AppError(400, 'Berilgan summa noto‘g‘ri.');
  if (method === 'naqd' && received < total) throw new AppError(400, `Berilgan pul jamidan kam: ${total - received} so‘m yetmaydi.`);
  return { method, label: methods[method] || PAY_METHODS[method] || method, amount: total, received: method === 'naqd' ? received : total, change: method === 'naqd' ? received - total : 0, atMs: Date.now(), byName: actor.name };
}

export async function closeTab(id, actor, { payment: rawPayment } = {}) {
  const db = await needDb();
  const { ref, tab } = await loadTab(db, id);
  if (tab.status !== 'open') throw new AppError(409, 'Bu hisob allaqachon yopilgan.');
  const orders = await tabOrders(db, id);
  let payment = rawPayment ? paymentOf(rawPayment, tabTotals(tab, orders).total, actor, await methodLabels()) : null;
  // to'lov smenaga yoziladi (smena ochilmagan bo'lsa — sozlamaga qarab xato yoki o'zi ochiladi);
  // to'lovsiz yopilgan hisob (Mison'da to'langan, "Mijoz ketdi") ochiq smenaga "to'lovsiz" bo'lib tushadi
  if (!payment && tab.pendingCharge) throw new AppError(409, 'Bu hisobdan Click orqali pul yechilgan — to‘lov bilan (Click) yoping.');
  const shiftId = payment ? await shiftForPayment(actor) : await currentShiftId().catch(() => '');
  // Click Pass: mijoz QR'i skaner qilindi — pul shu yerda yechiladi (summa serverda hisoblangan, smena tekshirilgandan keyin)
  if (payment) {
    const { takeQrPayment } = await import('./clickpass.js');
    payment = await takeQrPayment({ rawPayment, payment, pending: tab.pendingCharge, txId: id, savePending: (r) => ref.update({ pendingCharge: r }) });
    payment = await recordDebt(payment, { kind: 'tab', id, label: (tab.tableLabels || []).join(' + ') || (tab.kind === 'saboy' ? 'Saboy' : 'Stol') }, shiftId, actor);
  }
  for (const o of orders.filter((x) => x.status === 'yangi')) {
    await db.collection('orders').doc(o.id).update({ status: 'bekor', rejectReason: 'Stol yopildi', updatedAtMs: Date.now() });
  }
  const now = Date.now();
  const totals = tabTotals(tab, orders);
  await ref.update({
    status: 'closed', closedAtMs: now, closedDay: dayOf(now), updatedAtMs: now, closedByName: actor.name, closedById: actor.id || '', ...totals, ...(payment ? { payment } : {}), ...(shiftId ? { shiftId } : {}),
    log: logOf(tab, actor, 'close', payment ? `Yopildi · ${payment.label || ''} · ${totals.total || 0} so‘m` : 'To‘lovsiz yopildi (mijoz ketdi)'),
  });
  // Hisob yopildi: buyurtmalar ofitsiant va mijoz ro'yxatidan yo'qoladi, faqat kassada qoladi
  for (const o of orders) await db.collection('orders').doc(o.id).update({ tabClosedAtMs: now }).catch(() => {});
  await freeTables(db, id, tab.tableIds || []);
  return tabView(id, { ...tab, status: 'closed', closedAtMs: now, closedByName: actor.name, ...(payment ? { payment } : {}), ...(shiftId ? { shiftId } : {}) }, await tabOrders(db, id), { staff: true });
}

// Yopilgan (yoki o'chirilgan) hisobni qayta ochish — xato yopilganda. To'lov bekor qilinadi (smenadan chiqadi),
// stol yana band bo'ladi (bo'sh bo'lsa; band bo'lsa — hisob stolsiz ochiladi, keyin "Birlashtirish"/"Ko'chirish").
// Bo'lmaydi: yopilgan smena (Z hisobot chiqqan), Click orqali yechilgan pul, to'lovi olingan qarz.
export async function reopenTabState(id, actor, { reason }) {
  const db = await needDb();
  const { ref, tab } = await loadTab(db, id);
  if (tab.status === 'merged') throw new AppError(409, 'Bu hisob boshqa hisobga qo‘shilgan — o‘sha hisobni oching.');
  if (tab.status !== 'closed') throw new AppError(409, 'Bu hisob ochiq.');
  if (tab.shiftId) {
    const sh = await db.collection('shifts').doc(tab.shiftId).get();
    if (sh.exists && sh.data().status === 'closed') throw new AppError(409, `Bu hisob yopilgan smenaga tegishli (${sh.data().number ? `${sh.data().number}-smena, ` : ''}Z hisobot chiqqan) — qayta ochib bo‘lmaydi.`);
  }
  const p = tab.payment || null;
  if (p?.ref) throw new AppError(409, 'Click (QR) orqali pul yechilgan — qayta ochib bo‘lmaydi. Pulni Click kabinetida qaytaring.');
  const debtRef = p?.debt?.id ? db.collection('debts').doc(String(p.debt.id)) : null;
  if (debtRef) {
    const d = await debtRef.get();
    if (d.exists && (d.data().paid || 0) > 0) throw new AppError(409, 'Bu hisobning qarzidan to‘lov olingan — qayta ochib bo‘lmaydi.');
  }
  const now = Date.now();
  if (debtRef) await debtRef.update({ status: 'bekor', left: 0, voidedAtMs: now, voidReason: 'Hisob qayta ochildi', voidedByName: actor.name || '' }).catch(() => {});
  // stollar: bo'sh bo'lsa — yana shu hisobniki
  const keep = [];
  const busy = [];
  for (const [i, k] of (tab.tableIds || []).entries()) {
    const label = (tab.tableLabels || [])[i] || '';
    const took = await db.runTransaction(async (t) => {
      const sref = db.collection('table_state').doc(k);
      const s = await t.get(sref);
      if (s.exists && s.data().tabId !== id) return false;
      t.set(sref, { tabId: id, customerId: '', tableLabel: label, sinceMs: now });
      return true;
    });
    if (took) keep.push(k);
    else busy.push(label || k);
  }
  const entry = { atMs: now, byId: actor.id || '', byName: actor.name || '', reason, payment: p, total: tab.total || 0, closedAtMs: tab.closedAtMs || 0, closedByName: tab.closedByName || '', cancelled: Boolean(tab.cancelledAtMs) };
  await ref.update({
    status: 'open', closedAtMs: 0, closedDay: '', closedByName: '', closedById: '', payment: null, shiftId: '', tableIds: keep, updatedAtMs: now,
    cancelledAtMs: 0, cancelReason: '', cancelledByName: '', cancelledSum: 0, reopens: [...(tab.reopens || []), entry].slice(-20),
    log: logOf(tab, actor, 'reopen', `Qayta ochildi · ${reason}${p ? ` · bekor qilingan to‘lov ${p.amount || 0} so‘m (${p.label || ''})` : ''}`),
  });
  for (const o of await tabOrders(db, id)) await db.collection('orders').doc(o.id).update({ tabClosedAtMs: 0 }).catch(() => {});
  if (!tab.number) await tabCheckNo(id);
  return { busy, payment: p, wasCancelled: Boolean(tab.cancelledAtMs), cancelledAtMs: tab.cancelledAtMs || 0, cancelReason: tab.cancelReason || '', label: (tab.tableLabels || []).join(' + '), number: tab.number || 0 };
}

// Ikki stolni bitta hisob qilish: manba hisobidagi buyurtmalar va stollar maqsad hisobga o'tadi
export async function mergeTabs(targetId, sourceId, actor = null) {
  if (targetId === sourceId) throw new AppError(400, 'Boshqa hisobni tanlang.');
  const db = await needDb();
  const a = await loadTab(db, targetId);
  const b = await loadTab(db, sourceId);
  if (a.tab.status !== 'open' || b.tab.status !== 'open') throw new AppError(409, 'Faqat ochiq hisoblarni birlashtirish mumkin.');
  const targetNo = a.tab.number || (await tabCheckNo(targetId));
  for (const o of await tabOrders(db, sourceId)) await db.collection('orders').doc(o.id).update({ tabId: targetId, checkNo: targetNo });
  for (const k of b.tab.tableIds || []) await db.collection('table_state').doc(k).set({ tabId: targetId, customerId: a.tab.customerId, tableLabel: (a.tab.tableLabels || [])[0] || '', sinceMs: Date.now() });
  const now = Date.now();
  const bLabel = (b.tab.tableLabels || []).join(' + ') || 'hisob';
  // stol nomlari: faqat stoli bor hisobniki qo'shiladi (bo'lingan chek / saboyning stoli yo'q — "Stol 5 + Stol 1" bo'lib qolmasin),
  // bir stol ikki marta yozilmaydi ("Stol 1 + Stol 1")
  const bLabels = (b.tab.tableIds || []).length ? b.tab.tableLabels || [] : [];
  await a.ref.update({ tableIds: [...new Set([...(a.tab.tableIds || []), ...(b.tab.tableIds || [])])], tableLabels: [...new Set([...(a.tab.tableLabels || []), ...bLabels])], updatedAtMs: now, log: logOf(a.tab, actor, 'merge', `${bLabel} (#${b.tab.number || '—'}) shu hisobga qo‘shildi`) });
  await b.ref.update({ status: 'merged', mergedInto: targetId, closedAtMs: now, updatedAtMs: now, log: logOf(b.tab, actor, 'merge', `${(a.tab.tableLabels || []).join(' + ')} (#${a.tab.number || '—'}) hisobiga qo‘shildi`) });
  return getTabForStaff(targetId);
}

export async function setTabWaiter(id, staff, actor = null) {
  const db = await needDb();
  const { ref, tab } = await loadTab(db, id);
  if (tab.status !== 'open') throw new AppError(409, 'Hisob yopilgan.');
  await ref.update({ waiterId: staff.id, waiterName: staff.name, updatedAtMs: Date.now(), log: logOf(tab, actor, 'waiter', `Ofitsiant: ${tab.waiterName || '—'} → ${staff.name}`) });
  return getTabForStaff(id);
}

export async function setTabService(id, pct, actor = null) {
  const n = Number(pct);
  if (!Number.isFinite(n) || n < 0 || n > 50) throw new AppError(400, 'Xizmat foizi 0–50 oralig‘ida bo‘lsin.');
  const db = await needDb();
  const { ref, tab } = await loadTab(db, id);
  if (tab.status !== 'open') throw new AppError(409, 'Hisob yopilgan.');
  if (tab.kind === 'saboy') throw new AppError(409, 'Saboyga xizmat haqi olinmaydi.');
  const v = Math.round(n * 10) / 10;
  await ref.update({ servicePct: v, updatedAtMs: Date.now(), log: logOf(tab, actor, 'service', `Xizmat foizi: ${tab.servicePct || 0}% → ${v}%`) });
  return getTabForStaff(id);
}

// Birinchi qabul qilgan ofitsiant — stol ofitsianti (kassir keyin almashtira oladi). Kassir stol egasi bo'lmaydi.
export async function noteTabActivity(tabId, actor) {
  const db = await needDb();
  const snap = await db.collection('tabs').doc(tabId).get();
  if (!snap.exists) return;
  const t = snap.data();
  await snap.ref.update({ updatedAtMs: Date.now(), ...(!t.waiterId && actor && !actor.admin && actor.role !== 'cashier' ? { waiterId: actor.id, waiterName: actor.name } : {}) });
}

// Ofitsiant faqat o'z stoliga (yoki hali hech kim qaramagan stolga) kiradi — boshqasining hisobiga emas.
// Kassir va "boshqa stollar" ruxsati borlar tekshirilmaydi (api.js).
export async function assertTabOwner(tabId, actor) {
  if (!tabId) return;
  const db = await needDb();
  const snap = await db.collection('tabs').doc(String(tabId)).get();
  if (!snap.exists) return;
  const t = snap.data();
  if (t.waiterId && t.waiterId !== actor.id) {
    throw Object.assign(new AppError(409, `Bu stolga ${t.waiterName || 'boshqa ofitsiant'} qarayapti. Kerak bo‘lsa kassir stolni sizga o‘tkazadi.`), { code: 'tab-other' });
  }
}

/** Ochiq hisoblarning ofitsiantlari: { tabId: waiterId } (ofitsiant ro'yxatini filtrlash uchun) */
export async function tabWaiters(db, ids) {
  const uniq = [...new Set(ids.filter(Boolean))];
  const snaps = await Promise.all(uniq.map((id) => db.collection('tabs').doc(id).get().catch(() => null)));
  return Object.fromEntries(snaps.filter((x) => x?.exists).map((x) => [x.id, x.data().waiterId || '']));
}

// Chegirma: foiz (0–100) yoki summa. value 0 — chegirmani olib tashlash. Sabab majburiy.
export async function setTabDiscount(id, body, actor) {
  const db = await needDb();
  const { ref, tab } = await loadTab(db, id);
  if (tab.status !== 'open') throw new AppError(409, 'Hisob yopilgan.');
  const type = body?.type === 'sum' ? 'sum' : 'pct';
  const value = Math.round(Number(String(body?.value ?? '').replace(/\s/g, '').replace(',', '.')) * (type === 'pct' ? 10 : 1)) / (type === 'pct' ? 10 : 1);
  if (!Number.isFinite(value) || value < 0 || (type === 'pct' && value > 100) || value > 1e9) throw new AppError(400, type === 'pct' ? 'Chegirma 0–100% oralig‘ida bo‘lsin.' : 'Chegirma summasi noto‘g‘ri.');
  if (!value) {
    await ref.update({ discount: null, updatedAtMs: Date.now(), log: logOf(tab, actor, 'discount', 'Chegirma olib tashlandi') });
    return getTabForStaff(id);
  }
  const reason = str(body?.reason, 120);
  if (!reason) throw new AppError(400, 'Chegirma sababini yozing (masalan: doimiy mijoz, tug‘ilgan kun).');
  await ref.update({ discount: { type, value, reason, byId: actor.id || '', byName: actor.name || '', atMs: Date.now() }, updatedAtMs: Date.now(), log: logOf(tab, actor, 'discount', `Chegirma ${value}${type === 'pct' ? '%' : ' so‘m'} · ${reason}`) });
  return getTabForStaff(id);
}

/* ── ofitsiant "Amallar" menyusi: mehmonlar soni, chekka izoh, mijoz, buyurtma turi ── */
async function openTabOf(id) {
  const db = await needDb();
  const t = await loadTab(db, id);
  if (t.tab.status !== 'open') throw new AppError(409, 'Hisob yopilgan.');
  return { db, ...t };
}

export async function setTabGuests(id, n, actor) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v) || v < 1 || v > 200) throw new AppError(400, 'Mehmonlar soni 1 dan 200 gacha bo‘lsin.');
  const { ref, tab } = await openTabOf(id);
  await ref.update({ guests: v, updatedAtMs: Date.now(), log: logOf(tab, actor, 'guests', `Mehmonlar: ${tab.guests || '—'} → ${v} kishi`) });
  return getTabForStaff(id);
}

// Chekka izoh: hisob va to'lov chekida chiqadi (masalan: "Tug‘ilgan kun", "Firma hisobiga")
export async function setTabNote(id, text, actor) {
  const note = str(text, 200);
  const { ref, tab } = await openTabOf(id);
  await ref.update({ note, updatedAtMs: Date.now(), log: logOf(tab, actor, 'note', note ? `Chekka izoh: ${note}` : 'Chekdagi izoh olib tashlandi') });
  return getTabForStaff(id);
}

// Mijozni hisobga biriktirish (ism, telefon) — chekda va qarz yozishda ko'rinadi
export async function setTabCustomer(id, { name, phone } = {}, actor) {
  const nm = str(name, 60);
  const digits = String(phone || '').replace(/\D/g, '');
  const ph = !digits ? '' : digits.length === 9 ? `+998${digits}` : digits.length === 12 && digits.startsWith('998') ? `+${digits}` : null;
  if (ph === null) throw new AppError(400, 'Telefon raqami noto‘g‘ri (masalan: 90 123 45 67).');
  const { ref, tab } = await openTabOf(id);
  await ref.update({ customerName: nm, customerPhone: ph, updatedAtMs: Date.now(), log: logOf(tab, actor, 'customer', nm || ph ? `Mijoz: ${[nm, ph].filter(Boolean).join(' · ')}` : 'Mijoz olib tashlandi') });
  return getTabForStaff(id);
}

// Buyurtma turi: zal ↔ saboy (olib ketish). Zaldan saboyga — stol bo'shaydi, xizmat foizi 0;
// saboydan zalga — bo'sh stol tanlanadi, o'sha zalning xizmat foizi qo'yiladi. Buyurtmalar ham yangilanadi.
export async function setTabType(id, type, actor, where = null) {
  const { db, ref, tab } = await openTabOf(id);
  if (tab.kind === 'split') throw new AppError(409, 'Bo‘lingan chekning turini o‘zgartirib bo‘lmaydi — asosiy chekni o‘zgartiring.');
  const now = Date.now();
  const orders = await tabOrders(db, id);
  if (type === 'saboy') {
    if (tab.kind === 'saboy') throw new AppError(409, 'Bu hisob allaqachon saboy.');
    const number = tab.number || (await tabCheckNo(id));
    const label = `Saboy #${number}`;
    const from = (tab.tableLabels || []).join(' + ');
    await freeTables(db, id, tab.tableIds || []);
    await ref.update({ kind: 'saboy', tableIds: [], tableLabels: [label], hall: '', servicePct: 0, movedFrom: from, updatedAtMs: now, log: logOf(tab, actor, 'type', `Buyurtma turi: zal (${from}) → saboy`) });
    for (const o of orders) await db.collection('orders').doc(o.id).update({ mode: 'saboy', takeaway: true, table: '', tableLabel: label, tableHall: '' }).catch(() => {});
  } else {
    if (tab.kind !== 'saboy') throw new AppError(409, 'Bu hisob allaqachon zalda.');
    if (!where) throw new AppError(400, 'Qaysi stolga o‘tirishini tanlang.');
    const key = stateKey(where);
    await db.runTransaction(async (t) => {
      const sref = db.collection('table_state').doc(key);
      const s = await t.get(sref);
      if (s.exists && s.data().tabId !== id) throw new AppError(409, `${where.tableLabel} band. Bo‘sh stolni tanlang yoki “Birlashtirish”dan foydalaning.`);
      t.set(sref, { tabId: id, customerId: tab.customerId || '', tableLabel: where.tableLabel, sinceMs: now });
    });
    const pct = pctFor(await getServiceConfig(), where);
    await ref.update({ kind: 'table', tableIds: [key], tableLabels: [where.tableLabel], hall: where.tableHall || '', servicePct: pct, updatedAtMs: now, log: logOf(tab, actor, 'type', `Buyurtma turi: saboy → zal (${where.tableLabel})`) });
    for (const o of orders) {
      await db.collection('orders').doc(o.id).update({ mode: 'table', takeaway: false, table: where.table, tableLabel: where.tableLabel, tableHall: where.tableHall || '', ...(where.misonTableId !== undefined ? { misonTableId: where.misonTableId } : {}) }).catch(() => {});
    }
  }
  return { tab: await getTabForStaff(id), misonOrders: orders.filter((o) => o.status === 'qabul' && o.misonOrderId).length };
}

// Bo'lingan chekni stolga bog'lash (boshqa stolga ajratish): bo'sh stol — shu chek o'sha stolniki bo'ladi
export async function bindTabToTable(id, where, actor) {
  const { db, ref, tab } = await openTabOf(id);
  const key = stateKey(where);
  const now = Date.now();
  await db.runTransaction(async (t) => {
    const sref = db.collection('table_state').doc(key);
    const s = await t.get(sref);
    if (s.exists && s.data().tabId !== id) throw new AppError(409, `${where.tableLabel} band.`);
    t.set(sref, { tabId: id, customerId: '', tableLabel: where.tableLabel, sinceMs: now });
  });
  const pct = pctFor(await getServiceConfig(), where);
  const { parentId, splitNo, ...rest } = tab;
  await ref.set({
    ...rest, kind: 'table', tableIds: [key], tableLabels: [where.tableLabel], hall: where.tableHall || '', servicePct: pct, updatedAtMs: now,
    log: logOf(tab, actor, 'move', `Boshqa stoldan ajratildi → ${where.tableLabel}`),
  });
  for (const o of await tabOrders(db, id)) {
    await db.collection('orders').doc(o.id).update({ mode: 'table', table: where.table, tableLabel: where.tableLabel, tableHall: where.tableHall || '', ...(where.misonTableId !== undefined ? { misonTableId: where.misonTableId } : {}) }).catch(() => {});
  }
  return getTabForStaff(id);
}

// Stolni ko'chirish: hisob (buyurtmalari bilan) bo'sh stolga o'tadi, eski stol bo'shaydi
export async function moveTab(id, where, actor) {
  const db = await needDb();
  const { ref, tab } = await loadTab(db, id);
  if (tab.status !== 'open') throw new AppError(409, 'Hisob yopilgan.');
  if (tab.kind === 'saboy') throw new AppError(409, 'Saboy hisobini stolga ko‘chirib bo‘lmaydi.');
  const key = stateKey(where);
  if ((tab.tableIds || []).length === 1 && tab.tableIds[0] === key) throw new AppError(409, 'Hisob shu stolning o‘zida.');
  await db.runTransaction(async (t) => {
    const sref = db.collection('table_state').doc(key);
    const s = await t.get(sref);
    if (s.exists && s.data().tabId !== id) throw new AppError(409, `${where.tableLabel} band. Ikkala stolni bitta hisob qilish uchun “Birlashtirish”dan foydalaning.`);
    t.set(sref, { tabId: id, customerId: tab.customerId || '', tableLabel: where.tableLabel, sinceMs: Date.now() });
  });
  const from = (tab.tableLabels || []).join(' + ');
  await freeTables(db, id, (tab.tableIds || []).filter((k) => k !== key));
  await ref.update({ tableIds: [key], tableLabels: [where.tableLabel], hall: where.tableHall || '', movedFrom: from, movedByName: actor.name || '', updatedAtMs: Date.now(), log: logOf(tab, actor, 'move', `Stol: ${from} → ${where.tableLabel}`) });
  const orders = await tabOrders(db, id);
  for (const o of orders) {
    await db.collection('orders').doc(o.id).update({ table: where.table, tableLabel: where.tableLabel, tableHall: where.tableHall || '', ...(where.misonTableId !== undefined ? { misonTableId: where.misonTableId } : {}) }).catch(() => {});
  }
  return { tab: await getTabForStaff(id), from, misonOrders: orders.filter((o) => o.status === 'qabul' && o.misonOrderId).length };
}
