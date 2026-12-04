import crypto from 'node:crypto';
import { AppError } from './env.js';
import { getDb } from './firebase.js';
import { readSetting, writeSetting } from './settings.js';
import { str } from './validate.js';

// Xodim qurilmalariga ruxsat: kassa, ofitsiant, oshxona, ombor, kuryer faqat admin ruxsat bergan qurilmada ishlaydi.
//  • Dastur (kompyuter) yoki Android ilova birinchi ochilganda o'zi uchun maxfiy kalit yaratadi
//    (X-Oq-Device + X-Oq-Device-Key) va ruxsat so'raydi — ekranda 4 xonali raqam chiqadi.
//  • Admin cabinet → Qurilmalar'da shu raqamni ko'rib "Ruxsat berish"ni bosadi (nom va kassa tanlaydi).
//  • Yoqilgan bo'lsa (settings/device_lock.enabled) — ruxsatsiz qurilmada PIN ham, xodim so'rovlari ham ishlamaydi.
//    Ruxsat bekor qilinsa — o'sha qurilma darhol chiqib ketadi. Brauzerdan (sayt orqali) ruxsat so'rab bo'lmaydi.
//  devices/{id}: { keyHash, access: pending|approved|revoked, reqCode, requestedAtMs, app, approvedAtMs, approvedBy, kassaId, ... }

const KEY_RE = /^[A-Za-z0-9_-]{32,64}$/;
const ID_RE = /^[A-Za-z0-9_-]{16,40}$/;
const PENDING_MS = 12 * 3_600_000; // so'rov (raqam) 12 soat amal qiladi
const CACHE_MS = 15_000;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function needDb() {
  const db = await getDb();
  if (!db) throw new AppError(503, 'Ma’lumotlar bazasi ulanmagan.');
  return db;
}

export const getDeviceLock = () => readSetting('device_lock', { enabled: false });

// Qaysi dasturdan: Android ilova ("OqtoshApp/"), kompyuter dasturi ("OqtoshDesktop/" yoki eski Electron) yoki brauzer
export function appOf(ua = '') {
  if (/OqtoshApp\//.test(ua)) return 'android';
  if (/OqtoshDesktop\/|Electron\//.test(ua)) return 'desktop';
  return 'browser';
}
export const APP_LABEL = { android: 'Android ilova', desktop: 'Kompyuter dasturi', browser: 'Brauzer' };

function idsOf(request) {
  const id = String(request.headers.get('x-oq-device') || '');
  const key = String(request.headers.get('x-oq-device-key') || '');
  return { id: ID_RE.test(id) ? id : '', key: KEY_RE.test(key) ? key : '' };
}

// Qurilma holati (15 soniya xotirada — har so'rovda bazaga bormaslik uchun)
const mem = new Map();
export const forgetDeviceAccess = (id) => (id ? mem.delete(String(id)) : mem.clear());
async function readDevice(id) {
  const hit = mem.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.d;
  const db = await needDb();
  const snap = await db.collection('devices').doc(id).get();
  const d = snap.exists ? snap.data() : null;
  mem.set(id, { at: Date.now(), d });
  if (mem.size > 2000) mem.clear();
  return d;
}

// { id, status: none|pending|approved|revoked|other, kassaId }
export async function deviceAccess(request) {
  const { id, key } = idsOf(request);
  if (!id || !key) return { id, status: 'none', kassaId: '' };
  const d = await readDevice(id);
  if (!d || !d.keyHash) return { id, status: 'none', kassaId: '' };
  if (!safeEq(d.keyHash, sha(key))) return { id, status: 'other', kassaId: '' }; // boshqa qurilma shu ID bilan
  const status = d.access === 'approved' ? 'approved' : d.access === 'revoked' ? 'revoked'
    : d.access === 'pending' && Date.now() - (d.requestedAtMs || 0) < PENDING_MS ? 'pending' : 'none';
  return { id, status, kassaId: status === 'approved' ? d.kassaId || '' : '', billPrinterId: status === 'approved' ? d.billPrinterId || '' : '', reqCode: status === 'pending' ? d.reqCode || '' : '' };
}

// Xodim so'rovlari oldidan: yoqilgan bo'lsa — faqat ruxsat berilgan qurilma
export async function requireDevice(request) {
  const lock = await getDeviceLock();
  if (!lock.enabled) return null;
  const a = await deviceAccess(request);
  if (a.status === 'approved') return a;
  const e = new AppError(403, a.status === 'revoked' ? 'Bu qurilmaning ruxsati bekor qilingan. Admin bilan bog‘laning.'
    : 'Bu qurilma ulanmagan. Ekrandagi raqamni adminga ayting — u cabinet → Qurilmalar’da ruxsat beradi.');
  e.code = 'device';
  throw e;
}

export async function deviceStatus(request) {
  const lock = await getDeviceLock();
  const a = await deviceAccess(request);
  const app = appOf(String(request.headers.get('user-agent') || ''));
  return { enforced: Boolean(lock.enabled), status: a.status === 'other' ? 'none' : a.status, code: a.reqCode || '', app, appOk: app !== 'browser' };
}

// Ruxsat so'rash (qurilma o'zi). Bir IP'dan soatiga ko'pi bilan 60 ta yangi so'rov, bir vaqtda 40 tagacha kutilayotgan so'rov.
// Qulf o'chiq bo'lsa ham dastur/ilova ochilganda so'rov yuboriladi — admin qulfni yoqishdan oldin qurilmalarga ruxsat berib qo'yadi.
const reqLimit = new Map();
export async function requestDeviceAccess(request, ip = '', { label = '', describe } = {}) {
  const { id, key } = idsOf(request);
  if (!id || !key) throw new AppError(400, 'Qurilma belgisi yo‘q. Sahifani yangilang.');
  const ua = String(request.headers.get('user-agent') || '').slice(0, 300);
  const app = appOf(ua);
  if (app === 'browser') throw new AppError(403, 'Xodim sahifalari faqat Oqtosh dasturida (kompyuter) va Android ilovalarida ishlaydi.');
  const now = Date.now();
  const db = await needDb();
  const ref = db.collection('devices').doc(id);
  const snap = await ref.get();
  const d = snap.exists ? snap.data() : {};
  if (d.keyHash && !safeEq(d.keyHash, sha(key)) && (d.access === 'approved' || d.access === 'revoked')) {
    throw new AppError(409, 'Bu qurilma belgisi boshqa qurilmada band. Dasturni qayta o‘rnating.');
  }
  if (d.access === 'approved' && d.keyHash) return { status: 'approved' };
  if (d.access === 'revoked' && d.keyHash) throw new AppError(403, 'Bu qurilmaning ruxsati bekor qilingan. Admin bilan bog‘laning.');
  if (d.access === 'pending' && d.keyHash && safeEq(d.keyHash, sha(key)) && now - (d.requestedAtMs || 0) < PENDING_MS) {
    return { status: 'pending', code: d.reqCode };
  }
  // faqat yangi so'rov sanaladi (qayta so'rash — o'sha raqam)
  const k = String(ip || '-');
  const hits = (reqLimit.get(k) || []).filter((t) => now - t < 3_600_000);
  if (hits.length >= 60) throw new AppError(429, 'Juda ko‘p so‘rov. Birozdan keyin urinib ko‘ring.');
  hits.push(now);
  reqLimit.set(k, hits);
  if (reqLimit.size > 5000) reqLimit.clear();
  const pend = await db.collection('devices').where('access', '==', 'pending').limit(100).get();
  if (pend.docs.filter((x) => now - (x.data().requestedAtMs || 0) < PENDING_MS).length >= 40) {
    throw new AppError(429, 'Kutilayotgan so‘rovlar juda ko‘p. Admin avvalgilarini ko‘rib chiqsin.');
  }
  const used = new Set(pend.docs.map((x) => x.data().reqCode));
  let code;
  do code = String(crypto.randomInt(1000, 10000)); while (used.has(code));
  const info = describe ? describe(ua) : { kind: 'computer', name: '' };
  await ref.set({
    keyHash: sha(key), access: 'pending', reqCode: code, requestedAtMs: now, reqIp: String(ip || '').slice(0, 60), app,
    ua, kind: info.kind, auto: info.name, ...(label ? { reqLabel: str(label, 60) } : {}),
  }, { merge: true });
  forgetDeviceAccess(id);
  return { status: 'pending', code };
}

/* ───────── admin ───────── */

export async function setDeviceLock(enabled) {
  const next = { enabled: Boolean(enabled), changedAtMs: Date.now() };
  if (next.enabled) {
    const db = await needDb();
    const ok = await db.collection('devices').where('access', '==', 'approved').limit(1).get();
    if (!ok.docs.length) throw new AppError(409, 'Avval kamida bitta qurilmaga (kassa kompyuteriga) ruxsat bering — aks holda hech kim kira olmaydi.');
  }
  await writeSetting('device_lock', next);
  forgetDeviceAccess();
  return next;
}

export async function approveDevice(id, body, actor) {
  const db = await needDb();
  const ref = db.collection('devices').doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists || !snap.data().keyHash) throw new AppError(404, 'Qurilma topilmadi.');
  const d = snap.data();
  if (d.access === 'pending' && Date.now() - (d.requestedAtMs || 0) > PENDING_MS) throw new AppError(409, 'So‘rov eskirgan. Qurilmada sahifani yangilang — yangi raqam chiqadi.');
  // admin ko'rgan raqam bilan hozirgi so'rov bir xil bo'lishi shart (oradagi boshqa so'rov almashtirib qo'ymasin)
  if (d.access === 'pending' && String(body?.code || '') !== String(d.reqCode || '')) {
    throw new AppError(409, 'Qurilmadagi raqam o‘zgargan. Ro‘yxatni yangilang va ekrandagi raqam bilan solishtiring.');
  }
  const patch = { access: 'approved', approvedAtMs: Date.now(), approvedBy: str(actor?.name || actor?.email || 'Admin', 80), reqCode: '' };
  if (body?.name !== undefined) patch.name = str(body.name, 60);
  if (body?.kassaId !== undefined) patch.kassaId = str(body.kassaId, 40);
  await ref.update(patch);
  forgetDeviceAccess(id);
  return { ok: true };
}

export async function revokeDevice(id) {
  const db = await needDb();
  const ref = db.collection('devices').doc(String(id || ''));
  if (!(await ref.get()).exists) throw new AppError(404, 'Qurilma topilmadi.');
  await ref.update({ access: 'revoked', revokedAtMs: Date.now(), reqCode: '' });
  forgetDeviceAccess(id);
  return { ok: true };
}

export async function setDeviceKassa(id, kassaId) {
  const db = await needDb();
  const ref = db.collection('devices').doc(String(id || ''));
  if (!(await ref.get()).exists) throw new AppError(404, 'Qurilma topilmadi.');
  await ref.update({ kassaId: str(kassaId, 40) });
  forgetDeviceAccess(id);
  return { ok: true };
}

// Zaldagi qurilma (monoblok, ofitsiant telefoni) uchun hisob printeri: shu qurilmadan chiqarilgan stol hisobi
// (faqat hisob — to'lov cheki emas) yonidagi printerdan chiqadi. '' — odatdagidek (kassa printeri)
export async function setDeviceBillPrinter(id, printerId) {
  const db = await needDb();
  const ref = db.collection('devices').doc(String(id || ''));
  if (!(await ref.get()).exists) throw new AppError(404, 'Qurilma topilmadi.');
  const pid = str(printerId, 80);
  if (pid && !(await db.collection('printers').doc(pid).get()).exists) throw new AppError(404, 'Printer topilmadi. Sahifani yangilang.');
  await ref.update({ billPrinterId: pid });
  forgetDeviceAccess(id);
  return { ok: true };
}

// Admin ro'yxati uchun: ruxsat ma'lumotlari
export function accessView(d, now = Date.now()) {
  const pending = d.access === 'pending' && d.keyHash && now - (d.requestedAtMs || 0) < PENDING_MS;
  return {
    access: pending ? 'pending' : d.access === 'approved' || d.access === 'revoked' ? d.access : 'none',
    reqCode: pending ? d.reqCode || '' : '', requestedAt: d.requestedAtMs ? new Date(d.requestedAtMs).toISOString() : '',
    app: d.app || appOf(d.ua || ''), appLabel: APP_LABEL[d.app || appOf(d.ua || '')] || '',
    approvedAt: d.approvedAtMs ? new Date(d.approvedAtMs).toISOString() : '', approvedBy: d.approvedBy || '', kassaId: d.kassaId || '', billPrinterId: d.billPrinterId || '',
  };
}
