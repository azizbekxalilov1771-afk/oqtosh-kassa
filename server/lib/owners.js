import { AppError } from './env.js';
import { getFirebaseApp } from './firebase.js';
import { readSetting, writeSetting } from './settings.js';
import { adminEmails, verifyUser } from './auth.js';
import { str } from './validate.js';
import { notInSandbox } from './sandbox.js';

// Owner (egasi) hisoblari: faqat hisobotlarni ko'radi (admin-sayt/owner). Admin panel → "Owner kirishi"da qo'shiladi.
// Kirish — Firebase email + parol (admin yaratadi, email tasdiqlangan deb belgilanadi). settings/owners: { list: [{ email, name, addedAtMs }] }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

let authProvider = null; // faqat testlar uchun
export function __setOwnerAuth(fake) {
  authProvider = fake;
}
async function fbAuth() {
  if (authProvider) return authProvider;
  const app = await getFirebaseApp();
  if (!app) throw new AppError(503, 'Firebase ulanmagan.');
  const { getAuth } = await import('firebase-admin/auth');
  const auth = getAuth(app);
  // Sinov nusxasi Firebase'dagi hisoblarni (ular haqiqiy sayt bilan umumiy) o'zgartirmasin — faqat o'qish
  return new Proxy(auth, {
    get(t, k) {
      if (['createUser', 'updateUser', 'deleteUser', 'deleteUsers', 'setCustomUserClaims', 'revokeRefreshTokens', 'importUsers'].includes(k)) notInSandbox('admin hisoblari va parollarini o‘zgartirish');
      const v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

export async function listOwners() {
  const s = await readSetting('owners', { list: [] });
  return (s.list || []).map((o) => ({ email: o.email, name: o.name || '', addedAt: o.addedAtMs ? new Date(o.addedAtMs).toISOString() : '' }));
}

export async function isOwnerEmail(email) {
  const e = String(email || '').toLowerCase();
  if (!e) return false;
  if (adminEmails().includes(e)) return true;
  if ((await helperAdmin(e))?.pages.includes('hisobot')) return true; // "Hisobotlar" ochilgan yordamchi admin
  return (await listOwners()).some((o) => o.email === e);
}

/* ───────── Yordamchi adminlar (super adminning yordamchisi — faqat ochib berilgan bo'limlar) ─────────
   Super admin — .env'dagi ADMIN_EMAILS. Yordamchi admin — shu ro'yxatda: settings/admins { list: [{ email, name, pages, addedAtMs }] }.
   Hech qachon ochilmaydigan bo'limlar (faqat super admin): kalitlar, adminlar va direktorlar, xodim PIN'lari, tozalash. */
export const ADMIN_PAGES = [
  ['', 'Bosh panel'], ['hisobot', 'Hisobotlar (direktor hisoboti)'], ['buyurtmalar', 'Buyurtmalar'], ['yetkazish', 'Yetkazib berish'], ['mehmonlar', 'Mehmonlar'],
  ['shikoyatlar', 'Shikoyatlar'], ['menyu-tahrir', 'Menyu tahriri'], ['texkarta', 'Texnik kartalar'], ['menyu', 'Kg bilan sotiladigan'], ['misonsiz', 'Misonsiz ishlash'],
  ['stol-menyu', 'Bosma menyu dizayni'], ['stollar', 'Stollar'], ['xodimlar', 'Xodimlar va ruxsatlar'], ['tolovlar', 'To‘lovlar va smena'], ['ombor', 'Ombor'],
  ['kompyuterlar', 'Kompyuterlar (asosiy kompyuter)'], ['printerlar', 'Chek printerlar'], ['kassalar', 'Kassalar'],
  ['qurilmalar', 'Qurilmalar (ruxsat)'], ['tayyorlash', 'Tayyorlash joylari'], ['chek', 'Chek ko‘rinishi'], ['restoran', 'Restoran ma’lumotlari'],
  ['manzillar', 'Manzillar'], ['yangiliklar', 'Yangiliklar'], ['bolimlar', 'Sayt bo‘limlari'],
];
const PAGE_KEYS = ADMIN_PAGES.map(([k]) => k);
const cleanPages = (pages) => [...new Set((Array.isArray(pages) ? pages : []).map(String).filter((k) => PAGE_KEYS.includes(k)))];

export async function listAdmins() {
  const s = await readSetting('admins', { list: [] });
  return (s.list || []).map((a) => ({ email: a.email, name: a.name || '', pages: cleanPages(a.pages), addedAt: a.addedAtMs ? new Date(a.addedAtMs).toISOString() : '' }));
}

export async function helperAdmin(email) {
  const e = String(email || '').toLowerCase();
  if (!e || adminEmails().includes(e)) return null;
  return (await listAdmins()).find((a) => a.email === e) || null;
}

export async function addAdmin({ email, name, password, pages }) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new AppError(400, 'Email noto‘g‘ri yozilgan.');
  if (adminEmails().includes(e)) throw new AppError(409, 'Bu super admin — hamma bo‘lim unga ochiq.');
  const auth = await fbAuth();
  let existed = false;
  try {
    await auth.getUserByEmail(e);
    existed = true;
  } catch (err) {
    if (err?.code && err.code !== 'auth/user-not-found') throw new AppError(502, `Firebase: ${err.message}`);
  }
  if (!existed) {
    try {
      await auth.createUser({ email: e, password: checkPassword(password), emailVerified: true, displayName: str(name, 60) || undefined });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(502, err?.code === 'auth/operation-not-allowed'
        ? 'Firebase’da email/parol bilan kirish yoqilmagan: Authentication → Sign-in method → Email/Password → Enable.'
        : `Firebase: ${err.message}`);
    }
  }
  const s = await readSetting('admins', { list: [] });
  const list = (s.list || []).filter((a) => a.email !== e);
  list.push({ email: e, name: str(name, 60), pages: cleanPages(pages), addedAtMs: Date.now() });
  await writeSetting('admins', { list: list.slice(-30) });
  return { email: e, existed };
}

export async function setAdminPages(email, pages) {
  const e = String(email || '').toLowerCase();
  const s = await readSetting('admins', { list: [] });
  if (!(s.list || []).some((a) => a.email === e)) throw new AppError(404, 'Admin topilmadi.');
  await writeSetting('admins', { list: s.list.map((a) => (a.email === e ? { ...a, pages: cleanPages(pages) } : a)) });
  return (await listAdmins()).find((a) => a.email === e);
}

export async function setAdminPassword(email, password) {
  const e = String(email || '').toLowerCase();
  if (!(await listAdmins()).some((a) => a.email === e)) throw new AppError(404, 'Admin topilmadi.');
  const auth = await fbAuth();
  const u = await auth.getUserByEmail(e).catch(() => null);
  if (!u) throw new AppError(404, 'Firebase’da bu email topilmadi.');
  await auth.updateUser(u.uid, { password: checkPassword(password) });
  return { ok: true };
}

export async function removeAdmin(email) {
  const e = String(email || '').toLowerCase();
  const s = await readSetting('admins', { list: [] });
  await writeSetting('admins', { list: (s.list || []).filter((a) => a.email !== e) });
  return { ok: true };
}

const checkPassword = (p) => {
  const v = String(p || '');
  if (v.length < 8) throw new AppError(400, 'Parol kamida 8 belgi bo‘lsin.');
  if (v.length > 64) throw new AppError(400, 'Parol juda uzun.');
  return v;
};

export async function addOwner({ email, name, password }) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new AppError(400, 'Email noto‘g‘ri yozilgan.');
  const auth = await fbAuth();
  let existed = false;
  try {
    await auth.getUserByEmail(e);
    existed = true;
  } catch (err) {
    if (err?.code && err.code !== 'auth/user-not-found') throw new AppError(502, `Firebase: ${err.message}`);
  }
  if (!existed) {
    const pw = checkPassword(password);
    try {
      await auth.createUser({ email: e, password: pw, emailVerified: true, displayName: str(name, 60) || undefined });
    } catch (err) {
      throw new AppError(502, err?.code === 'auth/operation-not-allowed'
        ? 'Firebase’da email/parol bilan kirish yoqilmagan: Authentication → Sign-in method → Email/Password → Enable.'
        : `Firebase: ${err.message}`);
    }
  }
  const s = await readSetting('owners', { list: [] });
  const list = (s.list || []).filter((o) => o.email !== e);
  list.push({ email: e, name: str(name, 60), addedAtMs: Date.now() });
  await writeSetting('owners', { list: list.slice(-20) });
  return { email: e, existed };
}

export async function setOwnerPassword(email, password) {
  const e = String(email || '').toLowerCase();
  if (!(await listOwners()).some((o) => o.email === e)) throw new AppError(404, 'Owner topilmadi.');
  if (adminEmails().includes(e)) throw new AppError(409, 'Bu admin hisobi — parolini shu yerdan o‘zgartirib bo‘lmaydi.');
  const auth = await fbAuth();
  const u = await auth.getUserByEmail(e).catch(() => null);
  if (!u) throw new AppError(404, 'Firebase’da bu email topilmadi.');
  await auth.updateUser(u.uid, { password: checkPassword(password) });
  return { ok: true };
}

export async function removeOwner(email) {
  const e = String(email || '').toLowerCase();
  const s = await readSetting('owners', { list: [] });
  const list = (s.list || []).filter((o) => o.email !== e);
  await writeSetting('owners', { list });
  // Firebase hisobi o'chirilmaydi (admin bo'lishi yoki boshqa joyda ishlatilishi mumkin) — faqat ruxsat olinadi
  return { ok: true };
}

// Owner sahifasi: admin yoki ro'yxatdagi owner. Email tasdiqlangan bo'lishi shart (admin yaratganda tasdiqlangan bo'ladi).
export async function verifyOwner(request, verifier) {
  const user = await verifyUser(request, verifier);
  const email = String(user.email || '').toLowerCase();
  if (!(await isOwnerEmail(email))) throw new AppError(403, `Bu hisobga (${email || 'email yo‘q'}) hisobotlarga ruxsat yo‘q. Super admin “Direktor va adminlar” bo‘limida qo‘shishi kerak.`);
  if (!user.email_verified) throw new AppError(403, 'Email tasdiqlanmagan.');
  return { email, uid: user.uid, admin: adminEmails().includes(email) };
}
