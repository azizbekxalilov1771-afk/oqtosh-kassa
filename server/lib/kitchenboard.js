import { AppError } from './env.js';
import { getDb } from './firebase.js';
import { getMenu } from './menu.js';
import { getKitchen, splitByStation } from './kitchen.js';
import { liveItems } from './items.js';
import { listTechcards, DEFAULT_TIME_MIN } from './techcards.js';
import { str } from './validate.js';
import { fixLabel } from './seatlabel.js';

// Oshxona oynasi (KDS): qabul qilingan buyurtmalar tayyorlash joylari (Oshxona, Shashlik, Salat…) bo'yicha
// "chipta"larga bo'linadi. Har chiptada muddat bor: taomlarning texnik kartasidagi eng uzun tayyorlash vaqti
// (karta yo'q bo'lsa — 15 daqiqa). Oshpaz "Tayyor" bosadi — vaqtida yoki kechikib tayyorlangani hisobga olinadi.
//   orders/{id}.kitchenDone  { stationId: { atMs, byName, late } }
//   orders/{id}.kitchenTicks { idx: atMs } — chiptadagi alohida taom tayyor (belgi)

const HOURS = 14;
const tz = () => process.env.TIMEZONE || 'Asia/Tashkent';
const dayOf = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

async function needDb() {
  const db = await getDb();
  if (!db) throw new AppError(503, 'Firebase ulanmagan.');
  return db;
}

const OTHER = { id: 'all', name: 'Oshxona' };

async function tickets() {
  const db = await needDb();
  const since = Date.now() - HOURS * 3_600_000;
  // faqat oxirgi 14 soat (o'qishlar kam bo'lsin); baza ">=" so'rovini bilmasa — oxirgi 400 ta
  const recent = () => db.collection('orders').where('createdAtMs', '>=', since).orderBy('createdAtMs', 'desc').limit(400).get()
    .catch(() => db.collection('orders').orderBy('createdAtMs', 'desc').limit(400).get());
  const [snap, k, menu, cards] = await Promise.all([
    (async () => {
      try {
        return await recent();
      } catch {
        return db.collection('orders').orderBy('createdAtMs', 'desc').limit(400).get();
      }
    })(),
    getKitchen(),
    getMenu().catch(() => ({ items: [] })),
    listTechcards(),
  ]);
  const cat = new Map((menu.items || []).map((i) => [String(i.id), i.category || '']));
  const time = new Map(cards.map((c) => [c.itemId, c.timeMin || 0]));
  const stationsOn = (k.stations || []).filter((s) => s.on !== false);
  const out = [];
  for (const d of snap.docs) {
    const o = d.data();
    if ((o.createdAtMs || 0) < since) break;
    if (o.status !== 'qabul') continue;
    const items = liveItems(o.items);
    if (!items.length) continue;
    const groups = stationsOn.length ? splitByStation(items, k, (id) => cat.get(id) || '') : [{ station: OTHER, items }];
    const at = o.acceptedAtMs || o.createdAtMs;
    const ticks = o.kitchenTicks || {};
    for (const g of groups) {
      if (g.items.every((i) => i.taken)) continue; // hammasi oldin olingan ("olindi") — tayyorlanmaydi
      const due = Math.max(...g.items.map((i) => time.get(String(i.id)) || 0)) || DEFAULT_TIME_MIN;
      const done = o.kitchenDone?.[g.station.id] || null;
      out.push({
        key: `${d.id}:${g.station.id}`, orderId: d.id, number: o.checkNo || o.number || 0, orderNo: o.number || 0,
        where: o.mode === 'delivery' ? '🛵 Yetkazish' : o.takeaway ? '↗ O‘zi bilan' : fixLabel(o.tableLabel, o.tableHall) || `Stol ${o.table || ''}`,
        mode: o.mode || 'table', waiterName: o.createdByName || o.acceptedByName || '', comment: o.comment || '',
        station: { id: g.station.id, name: g.station.name }, at: new Date(at).toISOString(), atMs: at, dueMin: due,
        items: g.items.map((i) => ({ idx: i.idx, id: String(i.id), name: i.name, qty: i.qty, unit: i.unit || '', noUnit: Boolean(i.noUnit), mods: (i.mods || []).map((m) => (m.qty > 1 ? `${m.name} ×${m.qty}` : m.name)), comment: i.note || i.comment || '', ...(i.taken ? { taken: true } : {}), ready: Boolean(ticks[i.idx] || i.taken) })),
        done: done ? { at: new Date(done.atMs).toISOString(), byName: done.byName || '', late: Boolean(done.late), minutes: Math.round((done.atMs - at) / 60000) } : null,
      });
    }
  }
  return { out, stations: stationsOn.length ? stationsOn.map((s) => ({ id: s.id, name: s.name })) : [OTHER] };
}

export async function kitchenBoard() {
  const { out, stations } = await tickets();
  const today = dayOf(Date.now());
  const doneToday = out.filter((t) => t.done && dayOf(Date.parse(t.done.at)) === today);
  return {
    stations,
    active: out.filter((t) => !t.done).sort((a, b) => a.atMs - b.atMs),
    done: out.filter((t) => t.done).sort((a, b) => b.done.at.localeCompare(a.done.at)).slice(0, 40),
    stats: { done: doneToday.length, onTime: doneToday.filter((t) => !t.done.late).length, avgMin: doneToday.length ? Math.round(doneToday.reduce((a, t) => a + t.done.minutes, 0) / doneToday.length) : 0 },
    now: new Date().toISOString(),
  };
}

// Chipta tayyor (undo — qaytarish). Kechikdimi — muddat shu chiptaning o'zidan olinadi
export async function markKitchenDone(orderId, stationId, actor, { undo = false } = {}) {
  if (!/^[\w-]{4,40}$/.test(String(orderId || '')) || !/^[\w-]{1,20}$/.test(String(stationId || ''))) throw new AppError(404, 'Buyurtma topilmadi.');
  const db = await needDb();
  const ref = db.collection('orders').doc(String(orderId));
  const snap = await ref.get();
  if (!snap.exists) throw new AppError(404, 'Buyurtma topilmadi.');
  const o = snap.data();
  const done = { ...(o.kitchenDone || {}) };
  if (undo) delete done[stationId];
  else {
    const t = (await tickets()).out.find((x) => x.key === `${orderId}:${stationId}`);
    const at = o.acceptedAtMs || o.createdAtMs;
    const now = Date.now();
    done[stationId] = { atMs: now, byName: str(actor.name, 60), late: now - at > (t?.dueMin || 15) * 60_000 };
  }
  await ref.update({ kitchenDone: done });
  return { ok: true };
}

export async function tickKitchenItem(orderId, idx, on) {
  if (!/^[\w-]{4,40}$/.test(String(orderId || ''))) throw new AppError(404, 'Buyurtma topilmadi.');
  const i = Number(idx);
  if (!Number.isInteger(i) || i < 0 || i > 500) throw new AppError(400, 'Taom noto‘g‘ri.');
  const db = await needDb();
  const ref = db.collection('orders').doc(String(orderId));
  const snap = await ref.get();
  if (!snap.exists) throw new AppError(404, 'Buyurtma topilmadi.');
  const ticks = { ...(snap.data().kitchenTicks || {}) };
  if (on) ticks[i] = Date.now();
  else delete ticks[i];
  await ref.update({ kitchenTicks: ticks });
  return { ok: true };
}
