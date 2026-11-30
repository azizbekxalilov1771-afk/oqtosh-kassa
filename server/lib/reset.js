import { AppError } from './env.js';
import { getDb } from './firebase.js';

// "Ishni noldan boshlash" — sinovdan keyin, haqiqiy ochilishdan oldin kunlik savdo/hisob ma'lumotlarini tozalaydi.
// Sozlamalar saqlanadi: menyu, taomlar, narxlar, xodimlar, stollar, ta'minotchilar, ombor mahsulotlari (ta'riflari),
// kalitlar, restoran ma'lumoti, mijozlar (haqiqiy akkauntlar), printerlar, qurilmalar, yangiliklar, bo'limlar.
// O'chiriladi (test savdosi): buyurtmalar, stol hisoblari, smenalar, ombor kirim/sanoqlari, ishchi xarajatlari,
// qarzlar, shikoyatlar, chek navbati, hisobot keshi, chek raqami hisoblagichi va shu kabilar.

// Butunlay tozalanadigan kolleksiyalar (har bir hujjat o'chiriladi)
const WIPE = [
  'orders', 'tabs', 'table_state', 'shifts',
  'stock_moves', 'stock_counts', 'staff_expenses',
  'debts', 'debt_payments', 'complaints',
  'print_jobs', 'agent_jobs',
  'mison_cheques', 'mison_backup', 'mison_backup_raw',
  'owner_cache', 'owner_days', 'counters',
  'login_requests', 'pin_guard',
];
// Saqlanadigan muhim kolleksiyalar (adashib o'chirmaslik uchun ro'yxat — bu yerga tegilmaydi)
export const KEEP = [
  'settings', 'menu', 'stock_products', 'stock_suppliers', 'customers',
  'devices', 'printers', 'desktops', 'media', 'media_chunks', 'media_index',
  'news', 'telegram_chats', 'admin_log', 'agent_status', 'owner', 'owners',
];

async function wipeCollection(db, name) {
  let removed = 0;
  const canBatch = typeof db.batch === 'function';
  // hujjatlarni to'plamlab o'chiramiz (katta kolleksiyada ham ishlaydi)
  for (let guard = 0; guard < 2000; guard += 1) {
    const snap = await db.collection(name).limit(400).get().catch(() => null);
    if (!snap || !snap.docs.length) break;
    if (canBatch) {
      const batch = db.batch();
      for (const d of snap.docs) batch.delete(d.ref);
      await batch.commit();
    } else {
      for (const d of snap.docs) await d.ref.delete();
    }
    removed += snap.docs.length;
    if (snap.docs.length < 400) break;
  }
  return removed;
}

/** Faqat kunlik savdo/hisob ma'lumotini tozalaydi; sozlama va ta'riflarga tegmaydi */
export async function launchReset(actor) {
  const db = await getDb();
  if (!db) throw new AppError(503, 'Ma’lumotlar bazasi ulanmagan.');
  const result = {};
  let total = 0;
  for (const name of WIPE) {
    const n = await wipeCollection(db, name);
    if (n) result[name] = n;
    total += n;
  }
  return { ok: true, total, cleared: result, at: new Date().toISOString(), by: actor?.email || '' };
}
