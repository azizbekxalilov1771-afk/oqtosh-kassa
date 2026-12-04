// 🧪 Sinov rejimi (test nusxasi). VPS'da Markaz har bir restoran uchun alohida "sinov nusxasi"ni ishga tushira oladi:
// o'sha kod (yoki hali hammaga chiqarilmagan yangi versiya) + haqiqiy ma'lumotlarning nusxasi, alohida jarayonda.
// Brauzerda oq_sinov=<kalit> cookie bo'lsa Caddy so'rovni sinov nusxasiga yuboradi — manzil o'sha-o'sha
// (cabinet.<domen>, /xodim/kassa.html), lekin u yerda nima qilinsa ham haqiqiy saytga ta'sir qilmaydi.
//   • kirish: admin panel → "Sinov rejimi" yoki kassa → ⚙ → "Sinov (o'quv) rejimi" (cookie shu yerda beriladi);
//   • chiqish: sahifadagi sariq "SINOV" yorlig'idagi "Chiqish" (/sinov/chiqish) — cookie o'chadi.
// Sinov nusxasi tashqi internetga chiqmaydi (Telegram, SMS, to'lov, Mison — o'chiq), admin hisoblarini o'zgartirmaydi;
// cheklar haqiqiy printerga "SINOV" belgisi bilan chiqadi (oshxona cheklari — sukut bo'yicha chiqmaydi).
// Bu fayl umumiy: Netlify va kompyuter rejimida sinov nusxasi yo'q — hamma narsa "o'chiq" qaytaradi.

import { AppError } from './env.js';

export const IS_SANDBOX = process.env.OQ_SANDBOX === '1';
export const SINOV_COOKIE = 'oq_sinov';

// server (pc/server.mjs) beradi: () => ({ on, token, release, seededAt, print })
let provider = null;
export function setSandboxProvider(fn) {
  provider = typeof fn === 'function' ? fn : null;
}
function raw() {
  try {
    return (provider && provider()) || {};
  } catch {
    return {};
  }
}

// Hamma ko'rishi mumkin bo'lgan holat (kalitsiz): kassa va admin "Sinov rejimi" tugmasini shunga qarab ko'rsatadi
export function sandboxStatus() {
  const s = raw();
  return {
    on: IS_SANDBOX || Boolean(s.on && s.token),
    here: IS_SANDBOX,
    release: String(s.release || ''),
    seededAt: String(s.seededAt || ''),
    print: ['none', 'bills', 'all'].includes(s.print) ? s.print : 'bills',
  };
}

// Cookie butun domen uchun (sayt ham, cabinet ham) — so'rov o'sha domendan kelgan bo'lsa
function cookieDomain(host) {
  let root = '';
  try {
    root = new URL(process.env.PUBLIC_SITE_URL || '').hostname.replace(/^www\./, '').toLowerCase();
  } catch {}
  const h = String(host || '').toLowerCase();
  return root.includes('.') && (h === root || h.endsWith(`.${root}`)) ? root : '';
}
export function sinovCookie(request, value, maxAgeSec) {
  const u = new URL(request.url);
  const dom = cookieDomain(u.hostname);
  return `${SINOV_COOKIE}=${value}; Path=/;${dom ? ` Domain=${dom};` : ''} HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${u.protocol === 'https:' ? '; Secure' : ''}`;
}

// Kirish: cookie (12 soat). Sinov nusxasining o'zida — allaqachon ichkarida.
export function sandboxEnterCookie(request) {
  if (IS_SANDBOX) return '';
  const s = raw();
  if (!s.on || !/^[a-f0-9]{16,64}$/.test(String(s.token || ''))) {
    throw new AppError(404, 'Sinov nusxasi hali yaratilmagan. Termux: bash scripts/restopro.sh <IP> sinov');
  }
  return sinovCookie(request, s.token, 12 * 3600);
}
export const sandboxExitCookie = (request) => sinovCookie(request, '', 0);

// Sinov nusxasida qilib bo'lmaydigan amallar (masalan, Firebase'dagi admin hisoblari — ular umumiy)
export function notInSandbox(what) {
  if (IS_SANDBOX) throw new AppError(409, `Sinov rejimida ${what} mumkin emas — buni haqiqiy saytda qiling.`);
}
