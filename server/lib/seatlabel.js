// Kabina, hovli, karavat, ayvon (topchan, so'ri) — alohida o'tiradigan joylar: "Kabina 3", "Xovli 2" ("Stol" so'zisiz).
// Oddiy zallar (1-etaj, 2-etaj, banket) — avvalgidek "1-etaj zal · Stol 3".
const SEAT_HALL = /kabin|xovli|hovli|karavat|kravat|ayvon|topchan|so['‘’`ʻ]?ri(?!\p{L})|кабин|ховли|ҳовли|айвон|топчан/iu;
export const seatHall = (name) => SEAT_HALL.test(String(name || ''));
// "KABINA" → "Kabina" (Mison'da katta harf bilan yozilgan bo'lsa)
const nice = (s) => (s === s.toUpperCase() && /\p{L}/u.test(s) ? s.charAt(0) + s.slice(1).toLowerCase() : s);
export function seatLabel(hallName, tableName) {
  const h = nice(String(hallName || '').trim());
  const n = String(tableName || '').trim().replace(/^(stol|стол)\s*№?\s*/iu, '');
  if (!n) return h;
  // nomida joy nomi bor ("Kabina 3", "KABINA-3") — o'zi
  if (n.toLowerCase().startsWith(h.toLowerCase().slice(0, 4))) return nice(n);
  return `${h} ${n}`;
}
// Oldin yozilgan nomlar ("Kabina · Stol 12") — ko'rsatishda yangi ko'rinishga ("Kabina 12")
export function fixLabel(label, hallName = '') {
  const l = String(label || '');
  if (!l) return l;
  const m = l.match(/^(.+?) · (.+)$/);
  if (m && seatHall(m[1])) return seatLabel(m[1], m[2]);
  if (!m && seatHall(hallName) && /^(stol|стол)(?!\p{L})/iu.test(l)) return seatLabel(hallName, l);
  return l;
}
