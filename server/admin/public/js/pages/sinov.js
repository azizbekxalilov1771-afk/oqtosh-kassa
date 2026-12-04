import { api } from '../auth.js';
import { el, btn, busy, pageHead, card } from '../ui.js';

// 🧪 Sinov rejimi: haqiqiy saytning alohida nusxasi (lib/sandbox.js). Kirgach — manzil o'sha, lekin hamma narsa nusxada:
// buyurtma, to'lov, menyu o'zgarishi haqiqiy saytga ta'sir qilmaydi. Chap chetda sariq "SINOV REJIMI" yorlig'i turadi.

const PRINT = { bills: 'hisob va to‘lov cheklari “SINOV” belgisi bilan chiqadi, oshxona cheklari chiqmaydi', all: 'hamma cheklar “SINOV” belgisi bilan chiqadi (oshxona ham)', none: 'cheklar chiqmaydi' };
const when = (iso) => (iso ? new Date(iso).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

export async function render(root) {
  const s = await api('/sinov');
  const enter = async (e, next) => busy(e.currentTarget, 'Kirilmoqda…', async () => {
    await api('/sinov/kirish', { method: 'POST', body: {} });
    location.assign(next);
  });
  const head = pageHead('Sinov rejimi', 'Yangi narsalarni haqiqiy saytga ta’sir qilmasdan sinash va xodimlarni o‘rgatish uchun — haqiqiy ma’lumotlarning nusxasi.');

  if (s.here) {
    root.append(head,
      el('div', { className: 'notice sinov-here' }, el('b', { textContent: '🧪 Siz hozir sinov nusxasidasiz.' }), ' Bu yerda nima qilsangiz ham haqiqiy saytga ta’sir qilmaydi.'),
      card('Nusxa', '', el('dl', { className: 'kv-list' },
        el('dt', { textContent: 'Kod versiyasi' }), el('dd', { textContent: s.release || '—' }),
        el('dt', { textContent: 'Ma’lumotlar olingan' }), el('dd', { textContent: when(s.seededAt) }),
        el('dt', { textContent: 'Cheklar' }), el('dd', { textContent: PRINT[s.print] || PRINT.bills })),
        el('div', { className: 'row wrap' },
          el('a', { className: 'btn btn-primary', href: '/sinov/chiqish?next=/', textContent: '← Haqiqiy saytga qaytish' }),
          el('a', { className: 'btn btn-ghost', href: '/xodim/kassa.html', textContent: '🧾 Kassani ochish (sinov)' }))));
    return;
  }

  if (!s.on) {
    root.append(head,
      card('Sinov nusxasi hali yaratilmagan', 'U serverda (VPS) yaratiladi — bir marta, keyin xohlagan paytda yangilanadi.',
        el('ol', { className: 'steps' },
          el('li', {}, 'Termux’da: ', el('code', { textContent: 'bash scripts/restopro.sh <IP> sinov' }), ' — eng yangi kod faqat sinov nusxasiga o‘rnatiladi, haqiqiy ma’lumotlar nusxalanadi.'),
          el('li', {}, 'yoki Markaz paneli → mijoz → “🧪 Sinov” → “Sinov nusxasini yaratish”.'),
          el('li', {}, 'Keyin shu sahifada “Sinov rejimiga kirish” tugmasi paydo bo‘ladi.'))));
    return;
  }

  root.append(head,
    card('🧪 Sinov nusxasi tayyor', 'Kirsangiz — shu brauzerda sayt, admin panel va kassa sinov nusxasidan ochiladi (12 soat yoki “Chiqish” bosilguncha). Boshqa xodimlar va mijozlar haqiqiy saytda qoladi.',
      el('dl', { className: 'kv-list' },
        el('dt', { textContent: 'Kod versiyasi' }), el('dd', { textContent: s.release || '—' }),
        el('dt', { textContent: 'Ma’lumotlar olingan' }), el('dd', { textContent: when(s.seededAt) }),
        el('dt', { textContent: 'Cheklar' }), el('dd', { textContent: PRINT[s.print] || PRINT.bills })),
      el('div', { className: 'row wrap' },
        btn('🧪 Sinov rejimiga kirish', (e) => enter(e, '/'), 'btn-primary'),
        btn('🧾 Kassani sinovda ochish', (e) => enter(e, '/xodim/kassa.html'), 'btn-ghost'))),
    card('Nima o‘zgaradi, nima o‘zgarmaydi', '', el('ul', { className: 'steps' },
      el('li', {}, 'Buyurtma, to‘lov, smena, menyu, sozlamalar — faqat nusxada. Haqiqiy hisob va hisobotlarga tushmaydi.'),
      el('li', {}, 'Telegram xabarlari, SMS, Click/Payme, Mison — sinovda o‘chiq.'),
      el('li', {}, 'Sahifa atrofida sariq ramka, chap chetida “SINOV REJIMI” yorlig‘i turadi — undagi “Chiqish” bosilsa haqiqiy saytga qaytasiz.'),
      el('li', {}, 'Nusxani yangilash (haqiqiy saytning bugungi holati) — Termux: ', el('code', { textContent: 'bash scripts/restopro.sh <IP> sinov' })))));
}
