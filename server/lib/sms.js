import { env, AppError } from './env.js';
import { readSetting, writeSetting } from './settings.js';
import { encrypt, decrypt } from './crypto.js';

// Eskiz.uz SMS shlyuzi (https://notify.eskiz.uz/api): email + parol bilan token olinadi (taxminan 30 kun amal qiladi),
// token saqlanadi va eskirsa (401) qayta olinadi. Eskiz SMS matnini oldindan tasdiqlaydi (moderatsiya): admin panelga
// Eskiz kabinetida tasdiqlangan shablonni yozing — kod o'rnida {code}.
const BASE = () => env('ESKIZ_API_URL', 'https://notify.eskiz.uz/api').replace(/\/+$/, '');
const TOKEN_DAYS = 25;
export const smsConfigured = (cfg) => Boolean(cfg?.eskizEmail && cfg?.eskizPassword);

let mem = null; // { token, email, at }

function eskizError(d, status) {
  const msg = String(d?.message || d?.error || d?.status || status || '');
  if (/модерац|moderat|shablon|template|шаблон/i.test(msg)) {
    return `Eskiz: SMS matni hali tasdiqlanmagan. Eskiz kabinetida shablon yuboring va tasdiqlangan matnni “SMS matni” maydoniga aynan yozing (kod o‘rniga {code}). Eskiz javobi: ${msg}`;
  }
  if (/balance|баланс|limit|insufficient|недостат/i.test(msg)) return `Eskiz: hisobda mablag‘ yetarli emas. Eskiz javobi: ${msg}`;
  return `Eskiz: SMS yuborilmadi (${msg || 'noma’lum xato'}).`;
}

async function call(path, { method = 'POST', fields = null, token = '' } = {}) {
  let body;
  if (fields) {
    body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, String(v));
  }
  const r = await fetch(`${BASE()}${path}`, {
    method, body, headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(12_000),
  }).catch((e) => {
    throw new AppError(502, `Eskiz bilan bog‘lanib bo‘lmadi (${e.name === 'TimeoutError' ? 'javob kelmadi' : e.message}).`);
  });
  const d = await r.json().catch(() => ({}));
  return { r, d };
}

async function login(cfg) {
  const { r, d } = await call('/auth/login', { fields: { email: cfg.eskizEmail, password: cfg.eskizPassword } });
  const token = d?.data?.token;
  if (!r.ok || !token) throw new AppError(502, `Eskiz: kirib bo‘lmadi — email yoki parolni tekshiring (${d?.message || r.status}).`);
  mem = { token, email: cfg.eskizEmail, at: Date.now() };
  await writeSetting('eskizToken', { v: encrypt(token), email: cfg.eskizEmail, at: mem.at }).catch(() => {});
  return token;
}

async function tokenFor(cfg, fresh = false) {
  const okAge = (at) => Date.now() - at < TOKEN_DAYS * 86_400_000;
  if (!fresh && mem?.email === cfg.eskizEmail && okAge(mem.at)) return mem.token;
  if (!fresh) {
    const s = await readSetting('eskizToken', null).catch(() => null);
    const t = s?.email === cfg.eskizEmail && okAge(s.at) ? decrypt(s.v) : '';
    if (t) {
      mem = { token: t, email: s.email, at: s.at };
      return t;
    }
  }
  return login(cfg);
}

export const smsDigits = (phone) => String(phone || '').replace(/\D/g, '');

export async function sendSms(cfg, phone, message) {
  if (!smsConfigured(cfg)) throw new AppError(503, 'SMS xizmati (Eskiz) sozlanmagan.');
  const mobile = smsDigits(phone);
  if (!/^998\d{9}$/.test(mobile)) throw new AppError(400, 'Telefon raqamini to‘liq yozing: +998 90 123 45 67.');
  const fields = { mobile_phone: mobile, message, from: cfg.eskizFrom || '4546' };
  let { r, d } = await call('/message/sms/send', { fields, token: await tokenFor(cfg) });
  if (r.status === 401) ({ r, d } = await call('/message/sms/send', { fields, token: await tokenFor(cfg, true) })); // token eskirgan
  if (!r.ok || d?.status === 'error') throw new AppError(502, eskizError(d, r.status));
  return { id: d?.id || '', status: d?.status || 'waiting' };
}

// SMS matni: {code} — tasdiqlash kodi, {name} — restoran nomi, {site} — sayt manzili (masalan oqtoshrestoran.uz).
// Eskiz qoidasi: kodli SMS'da sayt (resurs) nomi va kod nima uchunligi yozilishi shart.
export const SMS_DEFAULT = '{site} saytiga kirish uchun tasdiqlash kodi: {code}. Kodni hech kimga bermang.';
export const siteHost = () => env('PUBLIC_SITE_URL').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
export const smsCodeLength = (cfg) => Math.min(6, Math.max(4, Number(cfg?.smsCodeLength) || 6));
export const smsText = (cfg, code, name = '') => String(cfg.smsText || SMS_DEFAULT)
  .replaceAll('{code}', code).replaceAll('{name}', name).replaceAll('{site}', siteHost() || name).slice(0, 480);
