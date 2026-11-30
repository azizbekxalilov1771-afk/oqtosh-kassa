import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card } from '../ui.js';
import { qrSvg } from '../vendor/qrcode.js';

// Mison POS'dagi zal va stollar: xizmat foizi (umumiy va har bir stolga) + har bir stol uchun QR stiker
export async function render(root) {
  let [data, conf] = await Promise.all([api('/tables'), api('/tables/config')]);
  const body = el('div', { className: 'stack' });
  const link = (t) => `${data.siteUrl || location.origin}/buyurtma.html?stol_id=${encodeURIComponent(t.id)}`;
  const pctInputs = new Map(); // tableId → input
  const siteLink = () => `${data.siteUrl || location.origin}/buyurtma.html`;

  /* — QR kodlarni kassa printeridan chiqarish: har bir stol alohida chek (tepada stol raqami, o'rtada QR, pastda yozuv) — */
  const qp = data.qrPrint || { text: 'Skanerlang va buyurtma bering', siteText: 'Telefondan buyurtma bering' };
  const qrText = el('textarea', { id: 'qr-text', rows: 2, maxLength: 200, value: qp.text, placeholder: 'Masalan: Skanerlang va buyurtma bering' });
  const siteText = el('textarea', { id: 'qr-site-text', rows: 2, maxLength: 200, value: qp.siteText, placeholder: 'Masalan: Telefondan buyurtma bering' });
  const paintSubs = () => {
    for (const n of body.querySelectorAll('.qr-tile:not(.is-site) .qr-sub')) n.textContent = qrText.value.trim();
    const s2 = body.querySelector('.qr-tile.is-site .qr-sub');
    if (s2) s2.textContent = siteText.value.trim();
  };
  qrText.addEventListener('input', paintSubs);
  siteText.addEventListener('input', paintSubs);
  async function sendQr(button, what, label) {
    return busy(button, 'Yuborilmoqda…', async () => {
      try {
        const r = await api('/tables/qr-print', { method: 'POST', body: { ...what, text: qrText.value, siteText: siteText.value } });
        toast(`${label}: ${r.count} ta QR kassa printeriga yuborildi${r.station && r.station.online === false ? ` — “${r.station.name}” hozir o‘chiq, yoqilganda chiqadi` : ''}.`);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }
  const allIds = () => data.halls.flatMap((h) => h.tables.map((t) => t.id));
  const defInput = el('input', { type: 'number', min: 0, max: 50, step: 0.5, value: conf.defaultPct ?? 0, className: 'pct-input', inputMode: 'decimal', id: 'svc-default' });

  const save = btn('Foizlarni saqlash', (e) => busy(e.currentTarget, 'Saqlanmoqda…', async () => {
    const perTable = {};
    for (const [id, input] of pctInputs) if (input.value.trim() !== '') perTable[id] = Number(input.value);
    try {
      conf = await api('/tables/config', { method: 'PUT', body: { defaultPct: Number(defInput.value || 0), perTable } });
      toast('Saqlandi. Yangi ochilgan stol hisoblariga qo‘llanadi; ochiq hisobni kassa o‘zgartiradi.');
    } catch (err) {
      toast(err.message, 'error');
    }
  }));

  function paint() {
    if (!data.halls.length) {
      body.replaceChildren(card('Stollar olinmadi',
        data.error === 'ruxsat'
          ? 'Mison API kalitida stollar (bron) ruxsati yo‘q. Mison kabineti → Tashqi xizmatlar → API → "Sayt uchun" kaliti → ruxsatlar: "Бронирование столов"ni yoqing, keyin "Mison’dan yangilash"ni bosing. Shungacha mijoz stol raqamini qo‘lda yozadi.'
          : `Mison’dan zal va stollar kelmadi${data.error ? `: ${data.error}` : ''}. Kalitlar → Mison → "Tekshirish" bilan ulanishni tekshiring. Shungacha mijoz stol raqamini qo‘lda yozadi.`));
      return;
    }
    const total = data.halls.reduce((s, h) => s + h.tables.length, 0);
    pctInputs.clear();
    body.replaceChildren(
      el('section', { className: 'card qr-hall qr-site-hall' },
        el('h2', { textContent: 'Sayt — buyurtma berish' }),
        el('div', { className: 'qr-grid' }, el('figure', { className: 'qr-tile is-site' },
          el('strong', { className: 'qr-top', textContent: data.restaurantName || 'Restoran' }),
          qrSvg(siteLink(), { label: 'Buyurtma sahifasi QR kodi', margin: 2 }),
          el('figcaption', {},
            el('span', { className: 'qr-sub', textContent: siteText.value.trim() }),
            el('span', { className: 'qr-cap muted no-print', textContent: siteLink().replace(/^https?:\/\//, '') }),
            btn('🖨 Printerdan chiqarish', (e) => sendQr(e.currentTarget, { site: true }, 'Sayt'), 'btn-ghost btn-small qr-print no-print'))))),
      el('p', { className: 'muted no-print', textContent: `${data.halls.length} ta zal, ${total} ta stol${data.updatedAt ? ` · Mison’dan olingan: ${new Date(data.updatedAt).toLocaleString('ru-RU')}` : ''}. ${data.tableOrdering ? 'Mijoz avval zalni, keyin stolni tanlaydi; QR stikerni skanerlasa — stol o‘zi tanlanadi. Bitta stolda bitta mijoz.' : 'Stolga onlayn buyurtma o‘chiq: buyurtmani ofitsiant yozadi, stol QR kodi esa menyuni ko‘rsatadi (yoqish — Restoran ma’lumotlari → Onlayn buyurtma).'}` }),
      ...data.halls.map((h) => el('section', { className: 'card qr-hall' },
        el('h2', { textContent: h.name }),
        el('div', { className: 'qr-grid' }, h.tables.map((t) => {
          const input = el('input', { type: 'number', min: 0, max: 50, step: 0.5, value: conf.perTable?.[t.id] ?? '', placeholder: String(conf.defaultPct ?? 0), className: 'pct-input', inputMode: 'decimal', ariaLabel: `${t.label}: xizmat foizi` });
          pctInputs.set(t.id, input);
          return el('figure', { className: 'qr-tile' },
            el('strong', { className: 'qr-top', textContent: t.label }),
            qrSvg(link(t), { label: `${t.label} QR kodi`, margin: 2 }),
            el('figcaption', {},
              el('span', { className: 'qr-sub', textContent: qrText.value.trim() }),
              t.capacity ? el('span', { className: 'qr-cap muted no-print', textContent: `${t.capacity} kishilik` }) : '',
              el('label', { className: 'pct-field no-print' }, el('span', { textContent: 'Xizmat %' }), input),
              btn('🖨 Printerdan chiqarish', (e) => sendQr(e.currentTarget, { tableIds: [t.id] }, t.label), 'btn-ghost btn-small qr-print no-print')));
        })))));
  }

  const refresh = btn('Mison’dan yangilash', (e) => busy(e.currentTarget, 'Yangilanmoqda…', async () => {
    try {
      data = await api('/tables?fresh=1');
      paint();
      toast(data.halls.length ? 'Stollar yangilandi.' : 'Stollar olinmadi.', data.halls.length ? '' : 'error');
    } catch (err) {
      toast(err.message, 'error');
    }
  }), 'btn-ghost');
  const print = btn('QR stikerlarni chop etish (A4)', () => window.print(), 'btn-ghost');
  const qrCard = card('QR kodlarni kassa printeridan chiqarish',
    'Har bir stol alohida chek bo‘lib chiqadi: tepada stol raqami, o‘rtada QR kod, pastda siz yozgan yozuv. Bitta stolnikini — stol kartasidagi “Printerdan chiqarish” bilan. Printer — Qurilmalar bo‘limida tanlangan kassa printeri.',
    el('div', { className: 'qr-print-fields no-print' },
      el('div', { className: 'field' }, el('label', { htmlFor: 'qr-text', textContent: 'Stol QR kodi ostidagi yozuv' }), qrText),
      el('div', { className: 'field' }, el('label', { htmlFor: 'qr-site-text', textContent: 'Sayt QR kodi ostidagi yozuv' }), siteText)),
    el('div', { className: 'row wrap no-print' },
      btn('🖨 Hamma stollarnikini chiqarish', (e) => {
        const ids = allIds();
        if (!ids.length) return toast('Stollar yo‘q.', 'error');
        if (ids.length > 5 && !confirm(`${ids.length} ta stol QR kodi kassa printeridan ketma-ket chiqadi. Davom etamizmi?`)) return;
        return sendQr(e.currentTarget, { tableIds: ids }, 'Hamma stollar');
      }),
      btn('🖨 Sayt QR kodini chiqarish', (e) => sendQr(e.currentTarget, { site: true }, 'Sayt'), 'btn-ghost')));
  qrCard.classList.add('no-print');
  paint();
  root.append(
    pageHead('Stollar', 'Mison POS’dagi zallar va stollar — saytda ham xuddi shunday. Xizmat foizi mijozning oxirgi hisobida ko‘rinadi.'),
    card('Xizmat foizi', 'Hamma stollar uchun umumiy foiz. Alohida stolga boshqa foiz kerak bo‘lsa — pastdagi stol kartasida yozing (bo‘sh qoldirilsa — umumiy foiz).',
      el('div', { className: 'row align-end wrap no-print' },
        el('div', { className: 'field' }, el('label', { htmlFor: 'svc-default', textContent: 'Umumiy foiz, %' }), defInput),
        save)),
    qrCard,
    el('div', { className: 'card-actions no-print' }, refresh, print),
    body);
}
