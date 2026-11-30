import { AppError, envNum } from './env.js';
import { getDb } from './firebase.js';
import { getConfig } from './config.js';
import { getRestaurantInfo } from './info.js';
import { normalizePhone, STAFF_ROLES } from './customers.js';
import { randomDigits, hmacHex, safeEqual } from './crypto.js';
import { str } from './validate.js';
import { sendSms, smsConfigured, smsText, smsCodeLength } from './sms.js';

// Saytga SMS orqali kirish (Eskiz.uz):
// 1) mijoz telefon raqamini yozadi → 4–6 xonali kod SMS bilan keladi (5 daqiqa amal qiladi; uzunlik Eskiz shabloniga mos)
// 2) kodni kiritadi → shu raqamli mijoz hisobiga kiradi (yo'q bo'lsa — yaratiladi)
// Faqat mijoz hisobi: xodimlar (ofitsiant, kassir…) SMS bilan kira olmaydi — ular PIN bilan kiradi.

const TTL = 5 * 60_000;
const RESEND = 60_000;
const MAX_ATTEMPTS = 5;
const DAY_LIMIT = 6; // bitta raqamga kuniga ko'pi bilan shuncha SMS (pul behuda ketmasin)
const TOTAL_LIMIT = () => envNum('SMS_DAILY_LIMIT', 400); // butun sayt bo'yicha kunlik chegara — kimdir ataylab SMS "yoqib" yubormasin

const codes = (db) => db.collection('sms_codes');
const hashOf = (digits, code) => hmacHex('sms-login', `${digits}:${code}`);
const today = () => new Date().toISOString().slice(0, 10);

async function needDb() {
  const db = await getDb();
  if (!db) throw new AppError(503, 'Firebase ulanmagan.');
  return db;
}

function cleanPhone(phone) {
  const p = normalizePhone(phone);
  if (!/^\+998\d{9}$/.test(p)) throw new AppError(400, 'Telefon raqamini to‘liq yozing: +998 90 123 45 67.');
  return p;
}

export async function smsLoginReady() {
  return smsConfigured(await getConfig());
}

export async function startSmsLogin({ phone } = {}) {
  const cfg = await getConfig();
  if (!smsConfigured(cfg)) throw new AppError(503, 'SMS orqali kirish hali sozlanmagan.');
  const p = cleanPhone(phone);
  const digits = p.slice(1);
  const db = await needDb();
  const ref = codes(db).doc(digits);
  const snap = await ref.get();
  const old = snap.exists ? snap.data() : null;
  const now = Date.now();
  if (old && now - (old.sentAtMs || 0) < RESEND) {
    const wait = Math.ceil((RESEND - (now - old.sentAtMs)) / 1000);
    throw new AppError(429, `Kod yuborildi. Yangisini ${wait} soniyadan keyin so‘rash mumkin.`);
  }
  const dayCount = old?.day === today() ? old.dayCount || 0 : 0;
  if (dayCount >= DAY_LIMIT) throw new AppError(429, 'Bugun bu raqamga ko‘p kod yuborildi. Ertaga urinib ko‘ring.');
  const statRef = db.collection('sms_stats').doc(today());
  const sent = (await statRef.get()).data()?.count || 0;
  if (sent >= TOTAL_LIMIT()) throw new AppError(429, 'SMS xizmati bugun band. Birozdan so‘ng urinib ko‘ring.');
  const len = smsCodeLength(cfg);
  const code = randomDigits(len);
  const name = (await getRestaurantInfo().catch(() => ({})))?.name || '';
  await sendSms(cfg, p, smsText(cfg, code, name));
  await statRef.set({ count: sent + 1, updatedAt: new Date() });
  await ref.set({ codeHash: hashOf(digits, code), len, attempts: 0, sentAtMs: now, expiresAtMs: now + TTL, day: today(), dayCount: dayCount + 1 });
  return { phone: p, length: len, expiresIn: TTL / 1000, resendIn: RESEND / 1000 };
}

// Kod to'g'ri bo'lsa — mijoz hisobi (bor bo'lsa o'sha, yo'q bo'lsa yangi)
export async function verifySmsLogin({ phone, code, name } = {}) {
  const p = cleanPhone(phone);
  const digits = p.slice(1);
  const db = await needDb();
  const ref = codes(db).doc(digits);
  const snap = await ref.get();
  const r = snap.exists ? snap.data() : null;
  const clean = String(code || '').replace(/\D/g, '');
  if (!r || !r.codeHash || Date.now() > r.expiresAtMs) throw new AppError(410, 'Kod eskirgan. Yangi kod so‘rang.');
  if ((r.attempts || 0) >= MAX_ATTEMPTS) throw new AppError(429, 'Kod ko‘p marta noto‘g‘ri kiritildi. Yangi kod so‘rang.');
  if (clean.length !== (r.len || 6) || !safeEqual(hashOf(digits, clean), r.codeHash)) {
    await ref.update({ attempts: (r.attempts || 0) + 1 });
    const left = MAX_ATTEMPTS - (r.attempts || 0) - 1;
    throw new AppError(400, left > 0 ? `Kod noto‘g‘ri. Yana ${left} marta urinish mumkin.` : 'Kod ko‘p marta noto‘g‘ri kiritildi. Yangi kod so‘rang.');
  }
  await ref.update({ codeHash: '', usedAtMs: Date.now() }); // bir martalik
  return customerForPhone(db, p, str(name, 60));
}

const isCustomer = (c) => !c.guest && !c.review && !STAFF_ROLES.includes(c.role) && (!c.role || c.role === 'customer');

async function customerForPhone(db, p, name) {
  const col = db.collection('customers');
  const found = await col.where('phone', '==', p).limit(20).get();
  const mine = found.docs.map((d) => ({ id: d.id, ...d.data() })).filter(isCustomer)
    .sort((a, b) => (a.via === 'sms') - (b.via === 'sms')); // avval Telegram orqali tasdiqlangan eski hisob (buyurtmalar tarixi o'sha yerda)
  if (mine.length) {
    const c = mine[0];
    if (!c.name && name.length >= 2) {
      await col.doc(c.id).update({ name, updatedAt: new Date() });
      c.name = name;
    }
    return c;
  }
  // yangi mijoz; shu id band bo'lsa (masalan admin uni xodim qilgan) — boshqa id
  let id = `p${p.slice(1)}`;
  if ((await col.doc(id).get()).exists) id = `${id}${Date.now().toString(36)}`;
  const doc = { phone: p, name, role: 'customer', sessionVersion: 0, via: 'sms', createdAt: new Date(), updatedAt: new Date() };
  await col.doc(id).set(doc);
  return { id, ...doc };
}
