import { api } from './common.js';

// 🧪 Sinov (o'quv) rejimi — xodim sahifalari uchun: haqiqiy saytning alohida nusxasi (server: lib/sandbox.js).
// Kirilganda shu brauzer (12 soat yoki "Chiqish"gacha) nusxadan ishlaydi: buyurtma va to'lovlar haqiqiy hisobga tushmaydi.
// Sariq ramka va chap chetdagi "SINOV REJIMI · Chiqish" yorlig'ini server qo'yadi.

let cached = null;
export async function sinovStatus() {
  cached ||= api('/api/staff/sinov').catch(() => ({ on: false }));
  return cached;
}
export async function enterSinov(next = location.pathname) {
  await api('/api/staff/sinov', { method: 'POST', body: '{}' });
  location.assign(next);
}
export const exitSinovHref = (next = location.pathname) => `/sinov/chiqish?next=${encodeURIComponent(next)}`;
