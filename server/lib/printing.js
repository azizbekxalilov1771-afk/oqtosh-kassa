import { AppError } from './env.js';
import { getDb } from './firebase.js';
import { readSetting, writeSetting } from './settings.js';
import { getRestaurantInfo } from './info.js';
import { getTabForStaff, addTabLog } from './tabs.js';
import { getOrderForStaff } from './orders.js';
import { str } from './validate.js';
import { noteStationIp } from './workplace.js';
import { kassaPrinter, getKitchen, kassasOf } from './kitchen.js';
import { queueBill, getPrinter, listPrinters } from './agent.js';
import { ringInfo, ring } from './doorbell.js';
import { billFmt } from './receipt-settings.js';
import { text } from './validate.js';
import { env } from './env.js';
import { getTables, publicTables } from './tables.js';
import { accessView, getDeviceLock, deviceAccess } from './devicelock.js';

// Qurilmalar va chek printeri.
//  devices/{id}    — xodimlar kirgan brauzerlar (telefon, planshet, kompyuter). ID brauzerda saqlanadi
//                    va har so'rovda X-Oq-Device sarlavhasi bilan keladi.
//  settings/printing — { stationId, paper, footer }: admin tanlagan asosiy kassa kompyuteri.
//  print_jobs/{id} — telefondan bosilgan chek. Kassa kompyuteridagi sahifa navbatni olib, printerga chiqaradi.
// Admin "Tayyorlash joylari"da kassa printerini (printer dasturi orqali) tanlagan bo'lsa — hisob va to'lov
// cheklari o'sha printerga ESC/POS bilan boradi, brauzerdagi "chek printeri" esa ishlatilmaydi.

const ONLINE_MS = 3 * 60_000;
const JOB_TTL = 30 * 60_000;
export const PAPERS = [80, 58];
const DEFAULT_PRINTING = { stationId: '', paper: 80, footer: 'Rahmat! Yana kutib qolamiz.' };
const PAGES = { kassa: 'Kassa', ofitsiant: 'Ofitsiant', kuryer: 'Kuryer' };

async function needDb() {
  const db = await getDb();
  if (!db) throw new AppError(503, 'Firebase ulanmagan.');
  return db;
}

export const getPrinting = () => readSetting('printing', DEFAULT_PRINTING);

export function deviceIdOf(request) {
  const v = String(request.headers.get('x-oq-device') || '');
  return /^[A-Za-z0-9_-]{16,40}$/.test(v) ? v : '';
}

// User-Agent'dan qisqa nom: "Android telefon · Chrome", "Windows kompyuter · Chrome"
export function describeDevice(ua = '') {
  const tablet = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua));
  const phone = !tablet && /Mobi|iPhone|Android/.test(ua);
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? (tablet ? 'Android planshet' : 'Android telefon')
      : /Windows/.test(ua) ? 'Windows kompyuter' : /Mac OS X/.test(ua) ? 'Mac kompyuter'
        : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux kompyuter' : 'Qurilma';
  const model = /Android [\d.]+; ([^;)]+)\)/.exec(ua)?.[1]?.trim();
  const app = /OqtoshApp\//.test(ua) ? 'Oqtosh ilova' : /YaBrowser\//.test(ua) ? 'Yandex' : /Edg\//.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const name = [model && model !== 'K' ? `${os} (${model})` : os, app].filter(Boolean).join(' · ');
  return { kind: tablet ? 'tablet' : phone ? 'phone' : 'computer', name };
}

// Xodim so'rovi kelganda qurilmani "ko'rildi" deb belgilash (har qurilma uchun ~1 daqiqada bir yozuv)
const seen = new Map();
export async function touchDevice(request, staff, ip = '') {
  const id = deviceIdOf(request);
  if (!id) return;
  const now = Date.now();
  // kassa kompyuteri (chek printeri) — uning internet manzili "ishxona tarmog'i" bo'lib yangilanib turadi
  if (ip && id === (await getPrinting()).stationId) await noteStationIp(ip).catch((e) => console.error('[workplace]', e.message));
  const key = `${id}:${staff.id}`;
  if (now - (seen.get(key) || 0) < 50_000) return;
  seen.set(key, now);
  if (seen.size > 2000) seen.clear();
  try {
    const db = await getDb();
    if (!db) return;
    const ua = String(request.headers.get('user-agent') || '').slice(0, 300);
    const page = String(request.headers.get('x-oq-page') || '');
    const d = describeDevice(ua);
    await db.collection('devices').doc(id).set({
      ua, kind: d.kind, auto: d.name, page: PAGES[page] ? page : '',
      staffId: String(staff.id), staffName: staff.name || staff.firstName || '', role: staff.role || '', lastSeenMs: now,
    }, { merge: true });
  } catch (e) {
    console.error('[devices] touch:', e.message);
  }
}

const deviceView = (id, d, stationId, now = Date.now()) => ({
  ...accessView(d, now),
  id, name: d.name || d.reqLabel || d.auto || 'Qurilma', auto: d.auto || '', custom: Boolean(d.name), kind: d.kind || 'computer',
  staffName: d.staffName || '', role: d.role || '', page: d.page || '', pageLabel: PAGES[d.page] || '',
  lastSeenAt: d.lastSeenMs ? new Date(d.lastSeenMs).toISOString() : '', online: now - (d.lastSeenMs || 0) < ONLINE_MS,
  station: id === stationId, lastPrintAt: d.lastPrintMs ? new Date(d.lastPrintMs).toISOString() : '',
});

async function stationInfo(db, printing) {
  if (!printing.stationId) return null;
  const snap = await db.collection('devices').doc(printing.stationId).get();
  return snap.exists ? deviceView(snap.id, snap.data(), printing.stationId) : null;
}

/* ───────── Xodim sahifalari ───────── */

// /api/staff/orders javobiga: shu qurilma chek printerimi, printer umuman tanlanganmi
export async function printInfo(request) {
  const [p, kassa, k] = await Promise.all([getPrinting(), kassaPrinter().catch(() => null), getKitchen().catch(() => ({}))]);
  const kitchen = Boolean(k.enabled);
  if (kassa) return { configured: true, station: false, agent: true, kitchen };
  const id = deviceIdOf(request);
  const station = Boolean(id && id === p.stationId);
  if (!station) return { configured: Boolean(p.stationId), station: false, kitchen };
  // kassa kompyuteri: navbatda chek bormi (alohida so'rovsiz) va "qo'ng'iroq" manzili
  const db = await getDb();
  const snap = db ? await db.collection('print_jobs').where('status', '==', 'new').limit(20).get().catch(() => null) : null;
  const now = Date.now();
  const pending = Boolean(snap?.docs.some((d) => d.data().stationId === id && d.data().expiresAtMs > now));
  return { configured: true, station: true, pending, kitchen, ring: (await ringInfo())?.url || '' };
}

const jobView = (id, j) => ({
  id, kind: j.kind, data: j.data, paper: j.paper, footer: j.footer, brand: j.brand, fmt: j.fmt || {},
  byName: j.byName || '', createdAt: new Date(j.createdAtMs).toISOString(), number: id.slice(-4).toUpperCase(),
});

export async function brandOf() {
  const info = await getRestaurantInfo();
  const loc = (info.locations || [])[0] || {};
  return { name: info.name || 'Restoran', phone: info.phone || loc.phone || '', address: loc.address || '' };
}

// Qaysi kassaning printeri: so'rov kelgan qurilma biriktirilgan kassa, aks holda stol zali (lib/kitchen.js kassaFor)
// Kassa sahifasidan (kassa kompyuteri) — o'z kassasi yoki asosiy kassa; ofitsiant telefonidan — stol zalining kassasi.
async function whereOf(request, data) {
  const a = request ? await deviceAccess(request).catch(() => null) : null;
  const fromKassa = String(request?.headers.get('x-oq-page') || '') === 'kassa';
  return { kassaId: a?.kassaId || '', billPrinterId: a?.billPrinterId || '', deviceName: a?.billPrinterId ? await deviceNameOf(a.id) : '', hall: fromKassa ? '' : data?.hall || data?.tableHall || '' };
}
async function deviceNameOf(id) {
  const db = await getDb();
  const d = db ? await db.collection('devices').doc(id).get().catch(() => null) : null;
  return d?.exists ? d.data().name || d.data().auto || '' : '';
}

async function createJob(db, kind, data, by, where = {}) {
  const printing = await getPrinting();
  // zaldagi qurilmaning o'z hisob printeri (faqat stol hisobi): kassaga bormasdan, yonidagi printerdan
  if (kind === 'tab' && where.billPrinterId) {
    const own = await getPrinter(where.billPrinterId);
    if (own) {
      const r = await queueBill({ ...own, kassaName: where.deviceName || 'Zal' }, kind, data, { brand: await brandOf(), footer: printing.footer || '', byName: by.name || '', number: Date.now().toString(36).slice(-4).toUpperCase() });
      return { ...r, kassa: where.deviceName || '', own: true };
    }
  }
  const kassa = await kassaPrinter(where);
  if (kassa) {
    const r = await queueBill(kassa, kind, data, { brand: await brandOf(), footer: printing.footer || '', byName: by.name || '', number: Date.now().toString(36).slice(-4).toUpperCase() });
    return { ...r, kassa: kassa.kassaName || '' };
  }
  if (!printing.stationId) throw new AppError(409, 'Chek printeri tanlanmagan. Admin panel → Qurilmalar bo‘limida asosiy kassa kompyuterini tanlang.');
  const now = Date.now();
  const job = {
    kind, data, status: 'new', stationId: printing.stationId, paper: PAPERS.includes(printing.paper) ? printing.paper : 80,
    footer: printing.footer || '', brand: await brandOf(), byId: by.id, byName: by.name || '', createdAtMs: now, expiresAtMs: now + JOB_TTL,
    fmt: await billFmt(),
  };
  const ref = await db.collection('print_jobs').add(job);
  await ring();
  const station = await stationInfo(db, printing);
  return { id: ref.id, station: station ? { name: station.name, online: station.online } : { name: 'Kassa kompyuteri', online: false } };
}

// Printer hali tanlanmagan bo'lsa: kassir kompyuterdan birinchi marta chek bossa — shu kompyuter asosiy printer bo'ladi
async function ensureStation(db, request, staff) {
  const printing = await getPrinting();
  if (printing.stationId || (await kassaPrinter()) || !request || !(staff?.can ? staff.can.has('page.kassa') : staff?.role === 'cashier')) return;
  const id = deviceIdOf(request);
  if (!id) return;
  const d = await db.collection('devices').doc(id).get();
  const kind = d.exists ? d.data().kind : describeDevice(String(request.headers.get('user-agent') || '')).kind;
  if (kind !== 'computer') return;
  if (!d.exists) await touchDevice(request, staff);
  await savePrinting({ stationId: id });
}

// Telefondan "Chek chiqarish": stol hisobi yoki bitta buyurtma (masalan, yetkazib berish)
export async function requestPrint(body, actor, { request, staff } = {}) {
  const db = await needDb();
  await ensureStation(db, request, staff).catch((e) => console.error('[printing] avto-printer:', e.message));
  const r = await requestPrintJob(db, body, actor, request);
  if (r.own || (await kassaPrinter())) return { ...r, self: false, agent: true };
  // shu qurilmaning o'zi printer — sahifa navbatni darhol oladi
  return { ...r, self: Boolean(request && deviceIdOf(request) && deviceIdOf(request) === (await getPrinting()).stationId) };
}

async function requestPrintJob(db, body, actor, request = null) {
  if (body?.tabId) {
    const tab = await getTabForStaff(String(body.tabId));
    const where = await whereOf(request, tab);
    // yopilgan chek — to'lov chekining nusxasi (hisob cheki emas)
    if (tab.status === 'closed') {
      if (tab.cancelled || !tab.payment) throw new AppError(409, 'Bu chek to‘lovsiz yopilgan — chiqadigan to‘lov cheki yo‘q.');
      const job = await createJob(db, 'paid', { ...tab, copy: true }, actor, where);
      await addTabLog(tab.id, actor, 'print', `To‘lov cheki nusxasi chiqarildi · ${tab.total || 0} so‘m`);
      return job;
    }
    if (!tab.rounds.some((o) => o.status === 'qabul')) throw new AppError(409, 'Hisobda qabul qilingan buyurtma yo‘q — chekka chiqadigan narsa yo‘q.');
    const job = await createJob(db, 'tab', tab, actor, where);
    // stollar sahifasida "chek chiqqan" rangi uchun
    await db.collection('tabs').doc(tab.id).update({ billPrintedAtMs: Date.now(), billPrintedByName: actor.name || '' }).catch(() => {});
    await addTabLog(tab.id, actor, 'print', `Hisob cheki chiqarildi · ${tab.total || 0} so‘m`);
    return job;
  }
  if (body?.orderId) {
    const order = await getOrderForStaff(String(body.orderId));
    return createJob(db, 'order', order, actor, await whereOf(request, order));
  }
  throw new AppError(400, 'Qaysi chek chiqarilishini tanlang.');
}

// To'lov qilindi — "TO'LANDI" cheki (printer tanlangan bo'lsa). Virtual kassa ulanganda shu yerdan fiskal chek ham chiqadi.
//   kind: 'paid' (stol hisobi), 'paidorder' (yetkazish), 'shift' (X/Z hisobot)
export async function printDoc(kind, data, actor, { request, staff } = {}) {
  const db = await needDb();
  await ensureStation(db, request, staff).catch((e) => console.error('[printing] avto-printer:', e.message));
  const printing = await getPrinting();
  if (await kassaPrinter()) {
    const r = await createJob(db, kind, data, actor, await whereOf(request, data));
    return { printed: true, station: r.station, self: false, agent: true, kassa: r.kassa || '' };
  }
  if (!printing.stationId) return { printed: false, reason: 'printer tanlanmagan' };
  const r = await createJob(db, kind, data, actor);
  return { printed: true, station: r.station, self: Boolean(request && deviceIdOf(request) === printing.stationId) };
}
export const printPaid = (tab, actor, opts) => printDoc('paid', tab, actor, opts);

// Kassa kompyuteri: navbatdagi cheklar (faqat tanlangan qurilmaga)
export async function stationJobs(request) {
  const printing = await getPrinting();
  const id = deviceIdOf(request);
  if (!id || id !== printing.stationId || (await kassaPrinter())) return { station: false, jobs: [] };
  const db = await needDb();
  const snap = await db.collection('print_jobs').where('status', '==', 'new').limit(20).get();
  const now = Date.now();
  const jobs = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((j) => j.stationId === id && j.expiresAtMs > now)
    .sort((a, b) => a.createdAtMs - b.createdAtMs)
    .map((j) => jobView(j.id, j));
  return { station: true, jobs };
}

export async function finishJob(request, jobId, body) {
  const printing = await getPrinting();
  const id = deviceIdOf(request);
  if (!id || id !== printing.stationId) throw new AppError(403, 'Bu qurilma chek printeri emas.');
  const db = await needDb();
  const ref = db.collection('print_jobs').doc(String(jobId || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new AppError(404, 'Chek topilmadi.');
  const ok = body?.status !== 'error';
  await ref.update({ status: ok ? 'done' : 'error', error: ok ? '' : str(body?.error, 200), doneAtMs: Date.now() });
  if (ok) await db.collection('devices').doc(id).set({ lastPrintMs: Date.now() }, { merge: true });
  return { ok: true };
}

/* ───────── Admin: Qurilmalar ───────── */

const KIND_LABEL = { tab: 'Stol hisobi', order: 'Buyurtma', test: 'Sinov cheki', paid: 'To‘lov cheki', paidorder: 'To‘lov cheki (yetkazish)', shift: 'Smena hisoboti', qr: 'QR kod' };

export async function listDevicesForAdmin() {
  const db = await needDb();
  const printing = await getPrinting();
  const [ds, js] = await Promise.all([
    db.collection('devices').limit(300).get(),
    db.collection('print_jobs').orderBy('createdAtMs', 'desc').limit(60).get(),
  ]);
  const now = Date.now();
  const order = { pending: 0, approved: 1, none: 2, revoked: 3 };
  const items = ds.docs.map((d) => deviceView(d.id, d.data(), printing.stationId, now))
    .sort((a, b) => order[a.access] - order[b.access] || Number(b.station) - Number(a.station) || (b.lastSeenAt || b.requestedAt).localeCompare(a.lastSeenAt || a.requestedAt));
  const jobs = js.docs.map((d) => ({ id: d.id, ...d.data() }));
  // eski cheklarni tozalash (3 kundan oshgan)
  const old = jobs.filter((j) => now - j.createdAtMs > 3 * 86_400_000);
  await Promise.all(old.slice(0, 40).map((j) => db.collection('print_jobs').doc(j.id).delete().catch(() => {})));
  const recent = jobs.filter((j) => now - j.createdAtMs <= 3 * 86_400_000).slice(0, 12).map((j) => ({
    id: j.id, kind: KIND_LABEL[j.kind] || j.kind,
    title: j.kind === 'qr' ? j.data?.label : j.kind === 'tab' || j.kind === 'paid' ? j.data?.tableLabel : j.kind === 'order' || j.kind === 'paidorder' ? `#${j.data?.number}` : j.kind === 'shift' ? `Smena #${j.data?.number}` : '',
    byName: j.byName || '', createdAt: new Date(j.createdAtMs).toISOString(),
    status: j.status === 'new' && j.expiresAtMs <= now ? 'expired' : j.status, error: j.error || '',
  }));
  const k = await getKitchen().catch(() => ({}));
  return {
    items,
    lock: { enabled: Boolean((await getDeviceLock()).enabled) },
    kassas: kassasOf(k).map((x) => ({ id: x.id, name: x.name })),
    printers: (await listPrinters().catch(() => [])).map((p) => ({ id: p.id, name: p.name, found: p.found })),
    printing: { stationId: printing.stationId, paper: printing.paper, footer: printing.footer },
    station: items.find((d) => d.station) || null,
    queue: recent.filter((j) => j.status === 'new').length,
    jobs: recent,
  };
}

export async function savePrinting(body) {
  const current = await getPrinting();
  const next = { ...current };
  if (body.stationId !== undefined) {
    const id = String(body.stationId || '');
    if (id) {
      const db = await needDb();
      if (!(await db.collection('devices').doc(id).get()).exists) throw new AppError(404, 'Qurilma topilmadi.');
    }
    next.stationId = id;
  }
  if (body.paper !== undefined) {
    const paper = Number(body.paper);
    if (!PAPERS.includes(paper)) throw new AppError(400, 'Qog‘oz eni 80 yoki 58 mm bo‘ladi.');
    next.paper = paper;
  }
  if (body.footer !== undefined) next.footer = str(body.footer, 160);
  await writeSetting('printing', next);
  return next;
}

export async function renameDevice(id, name) {
  const db = await needDb();
  const ref = db.collection('devices').doc(String(id || ''));
  if (!(await ref.get()).exists) throw new AppError(404, 'Qurilma topilmadi.');
  await ref.update({ name: str(name, 60) });
  return { ok: true };
}

export async function deleteDevice(id) {
  const db = await needDb();
  const printing = await getPrinting();
  await db.collection('devices').doc(String(id || '')).delete();
  if (printing.stationId === id) await writeSetting('printing', { ...printing, stationId: '' });
  return { ok: true };
}

export async function testPrint(adminEmail) {
  const db = await needDb();
  const printing = await getPrinting();
  const station = await stationInfo(db, printing);
  return createJob(db, 'test', { deviceName: station?.name || '', printerName: 'Kassa printeri' }, { id: `admin:${adminEmail}`, name: 'Admin' });
}

/* ───────── Stol QR kodlari — kassa printeridan, har bir stol alohida chek ─────────
   Tepada stol raqami (va zal), o'rtada katta QR (stol buyurtma sahifasi), pastda admin yozgan yozuv.
   Sayt QR kodi: tepada restoran nomi, o'rtada buyurtma sahifasi QR'i, pastda yozuv. */
const QR_DEFAULT = { text: 'Skanerlang va buyurtma bering', siteText: 'Telefondan buyurtma bering' };
export async function getQrPrint() {
  // stolga onlayn buyurtma o'chiq bo'lsa, stol QR kodi menyuni ochadi — yozuv ham shunga mos
  const table = (await getRestaurantInfo()).tableOrdering === true;
  return { ...QR_DEFAULT, ...(table ? {} : { text: 'Skanerlang — menyu bilan tanishing' }), ...(await readSetting('qrprint', {})) };
}
// body: { tableIds: [...], site: true|false, text, siteText }
export async function printTableQr(body, actor) {
  const db = await needDb();
  const base = env('PUBLIC_SITE_URL').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) throw new AppError(409, 'Sayt manzili sozlanmagan (PUBLIC_SITE_URL) — QR kod qaysi manzilga olib borishini bilmaymiz.');
  const saved = await getQrPrint();
  const next = {
    text: body?.text !== undefined ? text(body.text, 200) : saved.text,
    siteText: body?.siteText !== undefined ? text(body.siteText, 200) : saved.siteText,
  };
  if (next.text !== saved.text || next.siteText !== saved.siteText) await writeSetting('qrprint', next);
  const jobs = [];
  if (body?.site) jobs.push({ hall: '', label: (await brandOf()).name, url: `${base}/buyurtma.html`, text: next.siteText });
  const ids = Array.isArray(body?.tableIds) ? new Set(body.tableIds.slice(0, 500).map((x) => str(x, 60))) : new Set();
  if (ids.size) {
    const { halls } = publicTables(await getTables());
    const many = halls.length > 1;
    for (const h of halls) {
      for (const x of h.tables) {
        if (!ids.has(String(x.id))) continue;
        // tepada: zal nomi (bir nechta zal bo'lsa, kichik) va stol raqami (katta)
        const name = String(x.name || '').trim();
        const label = name ? (/^\d+$/.test(name) ? `Stol ${name}` : name) : x.label || '';
        jobs.push({ hall: many ? h.name : '', label, url: `${base}/buyurtma.html?stol_id=${encodeURIComponent(x.id)}`, text: next.text });
      }
    }
  }
  if (!jobs.length) throw new AppError(400, 'Qaysi QR kod chiqarilishini tanlang.');
  let station = null;
  for (const d of jobs) station = (await createJob(db, 'qr', d, actor)).station;
  return { count: jobs.length, station, ...next };
}
