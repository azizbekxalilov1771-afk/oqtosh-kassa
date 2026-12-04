import { qrMatrix } from './vendor/qrcode.js';
// Termoprinter uchun chek (80 yoki 58 mm). Kassa kompyuterida yashirin oynada chop etiladi.
// Bu — to'lov uchun hisob (oldindan chek). Fiskal chekni Mison kassasi beradi.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const kg = (q) => `${String(Math.round(q * 1000) / 1000).replace('.', ',')} kg`;
const qn = (q) => String(Math.round(Number(q) * 1000) / 1000).replace('.', ',');
const showKg = (i) => i.unit === 'kg' && !i.noUnit; // "hamma mahsulot" rejimida birligi yozilmaydi
const when = (iso) => new Date(iso || Date.now()).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const mods = (m) => (m?.length ? m.map((x) => (x.qty > 1 ? `${x.name} ×${x.qty}` : x.name)).join(', ') : '');

// Bir xil taomlar (nomi, qo'shimchasi va narxi bir xil) bitta qatorga yig'iladi
function mergeItems(items) {
  const map = new Map();
  for (const i of items) {
    const unit = i.qty ? i.sum / i.qty : i.sum;
    const key = `${i.name}|${mods(i.mods)}|${i.unit || ''}|${Math.round(unit)}`;
    const m = map.get(key);
    if (m) {
      m.qty += i.qty;
      m.sum += i.sum;
    } else map.set(key, { name: i.name, mods: mods(i.mods), unit: i.unit || '', price: unit, qty: i.qty, sum: i.sum });
  }
  return [...map.values()];
}

const row = (a, b, cls = '') => `<div class="row ${cls}"><span>${a}</span><span>${b}</span></div>`;

// Admin → "Chek ko'rinishi" sozlamalari (job.fmt). Berilmagan bo'lsa — odatdagi ko'rinish.
const FMT = { title: '', extra: '', showAddress: true, showPhone: true, showWaiter: true, showDate: true, showMods: true, showUnitPrice: true, footer: '', showFiscalNote: true, showCheckNo: false };
let F = FMT;

const itemRows = (items) => mergeItems(items).map((i) => {
  const mods = F.showMods && i.mods ? ` <small>(${esc(i.mods)})</small>` : '';
  return F.showUnitPrice
    ? `<div class="item"><div class="name">${esc(i.name)}${mods}</div>${row(showKg(i) ? kg(i.qty) : `${qn(i.qty)} × ${num(i.price)}`, num(i.sum), 'qty')}</div>`
    : `<div class="item">${row(`${showKg(i) ? kg(i.qty) : `${qn(i.qty)} ×`} <span class="name">${esc(i.name)}</span>${mods}`, num(i.sum))}</div>`;
}).join('');

function head(job, title, right) {
  const b = job.brand || {};
  const extra = String(F.extra || '').split('\n').filter(Boolean).map((l) => `<div class="c small">${esc(l)}</div>`).join('');
  return `<div class="c brand">${esc(F.title || b.name || 'Restoran')}</div>${F.showAddress && b.address ? `<div class="c small">${esc(b.address)}</div>` : ''}${F.showPhone && b.phone ? `<div class="c small">${esc(b.phone)}</div>` : ''}${extra}
<hr>${row(`<b>${esc(title)}</b>`, `<b>${esc(right)}</b>`)}${F.showDate ? row('Sana', esc(when(job.createdAt))) : ''}`;
}

function foot(job, extra = '') {
  const footer = F.footer || job.footer;
  return `${extra}<hr>${footer ? `<div class="c">${esc(footer)}</div>` : ''}
${F.showFiscalNote ? `<div class="c small">${job.kind === 'paid' ? 'Fiskal chek alohida beriladi' : 'To‘lov uchun hisob · fiskal chek kassada beriladi'}</div>` : ''}
${F.showCheckNo ? `<div class="c small">Chek ${esc(job.number || '')}${job.byName ? ` · ${esc(job.byName)}` : ''}</div>` : ''}`;
}

// Stol hisobi taomlari: zalda yeyilgani va saboy (olib ketiladigan) alohida
function tabLines(t) {
  const accepted = t.rounds.filter((o) => o.status === 'qabul');
  const hall = accepted.filter((o) => !o.takeaway).flatMap((o) => o.items);
  const away = accepted.filter((o) => o.takeaway).flatMap((o) => o.items);
  const saboyTab = t.kind === 'saboy';
  return {
    accepted,
    html: `${itemRows(saboyTab ? away : hall)}${!saboyTab && away.length ? `<div class="sub-head">SABOY (olib ketadi)</div>${itemRows(away)}` : ''}`,
    sums: `${row('Taomlar', num(t.subtotal))}${t.discountAmt ? row(`Chegirma${t.discount?.type === 'pct' ? ` ${String(t.discount.value).replace('.', ',')}%` : ''}`, `−${num(t.discountAmt)}`) : ''}${t.servicePct && t.kind !== 'saboy' ? row(`Xizmat haqi ${String(t.servicePct).replace('.', ',')}%${t.takeaway ? ' (saboydan tashqari)' : ''}`, num(t.service)) : ''}`,
  };
}

// Mehmonlar soni, mijoz (Amallar menyusidan) — hisob va to'lov chekida
const tabInfo = (t) => `${t.guests ? row('Mehmonlar', `${esc(t.guests)} kishi`) : ''}${t.customerName || t.customerPhone ? row('Mijoz', esc([t.customerName, t.customerPhone].filter(Boolean).join(', '))) : ''}`;
const tabNote = (t) => (t.note ? `<div class="small">Izoh: ${esc(t.note)}</div>` : '');

function tabBody(job) {
  const t = job.data;
  const L = tabLines(t);
  return `${head(job, t.kind === 'saboy' ? 'SABOY' : 'HISOB', t.tableLabel || '')}
${t.number ? `<div class="c checkno">CHEK #${esc(t.number)}</div>` : ''}${F.showWaiter && t.waiterName ? row('Ofitsiant', esc(t.waiterName)) : ''}${tabInfo(t)}
<hr>${L.html}<hr>
${L.sums}
<div class="total">${row('JAMI', `${num(t.total)} so‘m`)}</div>
${tabNote(t)}
${foot(job, t.pending ? `<div class="small">Tasdiqlanmagan: ${num(t.pending)} so‘m (jamiga kirmagan)</div>` : '')}`;
}

// To'lov qatorlari: oddiy to'lov yoki qarz (to'liq yoki qisman)
function payRows(p) {
  if (p.debt) {
    return `${p.paid ? `${row(`To‘landi (${esc(String(p.label || 'Naqd').replace(/ \+ qarz$/, ''))})`, num(p.paid))}${p.method === 'naqd' && p.change ? row('Qaytim', num(p.change)) : ''}` : ''}
<div class="total">${row('QARZ', `${num(p.debt.amount)} so‘m`)}</div>
<div class="small">Qarzdor: ${esc(`${p.debt.name || ''} ${p.debt.phone || ''}`.trim())}</div>
<div class="c paid">${p.paid ? 'QISMAN TO‘LANDI' : 'QARZGA YOZILDI'}</div>`;
  }
  return `${row('To‘lov turi', esc(p.label || 'Naqd'))}${p.method === 'naqd' ? `${row('Berildi', num(p.received))}${row('Qaytim', num(p.change))}` : ''}
<div class="c paid">✓ TO‘LANDI</div>`;
}

// To'lov qilindi — mijozga beriladigan chek
function paidBody(job) {
  const t = job.data;
  const p = t.payment || {};
  const L = tabLines(t);
  return `${head(job, 'TO‘LOV CHEKI', t.tableLabel || '')}
${t.number ? `<div class="c checkno">CHEK #${esc(t.number)}</div>` : ''}${t.copy ? '<div class="c"><b>*** NUSXA ***</b></div>' : ''}${F.showWaiter && t.waiterName ? row('Ofitsiant', esc(t.waiterName)) : ''}${row('Kassir', esc(p.byName || t.closedByName || ''))}${tabInfo(t)}
<hr>${L.html}<hr>
${L.sums}
<div class="total">${row('JAMI', `${num(t.total)} so‘m`)}</div>
${payRows(p)}
${tabNote(t)}
${foot(job)}`;
}

function orderBody(job) {
  const o = job.data;
  const paid = job.kind === 'paidorder';
  const p = o.payment || {};
  const delivery = o.mode === 'delivery';
  const fee = delivery ? o.deliveryFee || 0 : 0;
  const addr = delivery && o.address ? [o.address.text, o.address.apartment && `kv. ${o.address.apartment}`, o.address.entrance && `${o.address.entrance}-podyezd`, o.address.floor && `${o.address.floor}-qavat`].filter(Boolean).join(', ') : '';
  return `${head(job, paid ? 'TO‘LOV CHEKI' : 'BUYURTMA', delivery ? 'Yetkazish' : o.tableLabel || '')}
<div class="c checkno">CHEK #${esc(o.checkNo || o.number)}</div>
${o.customerName || o.customerPhone ? row('Mijoz', esc([o.customerName, delivery ? o.deliveryPhone : o.customerPhone].filter(Boolean).join(', '))) : ''}
${addr ? `<div class="small">Manzil: ${esc(addr)}</div>` : ''}${o.courierName ? row('Kuryer', esc(o.courierName)) : ''}
<hr>${itemRows(o.items)}<hr>
${delivery ? `${row('Taomlar', num(o.total - fee))}${row(`Yetkazish${o.deliveryKm ? ` (${String(o.deliveryKm).replace('.', ',')} km)` : ''}`, num(fee))}` : ''}
<div class="total">${row('JAMI', `${num(o.total)} so‘m`)}</div>
${o.comment ? `<div class="small">Izoh: ${esc(o.comment)}</div>` : ''}${!paid && o.statusLabel ? row('Holat', esc(o.statusLabel)) : ''}
${paid ? payRows(p) : ''}
${foot(job)}`;
}

// Smena hisoboti (X — smena davomida, Z — yopilganda)
const dt = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
function shiftBody(job) {
  const r = job.data;
  const b = job.brand || {};
  const sec = (title, rows) => (rows ? `<hr><div class="sub-head">${title}</div>${rows}` : '');
  return `<div class="c brand">${esc(F.title || b.name || 'Restoran')}</div>
<div class="c total">${r.status === 'closed' ? 'Z' : 'X'}-HISOBOT</div><div class="c">Smena #${esc(r.number)}</div><hr>
${row('Ochildi', esc(`${dt(r.openedAt)} ${r.openedByName || ''}`))}${r.status === 'closed' ? row('Yopildi', esc(`${dt(r.closedAt)} ${r.closedByName || ''}`)) : row('Hozir', dt(new Date().toISOString()))}<hr>
<div class="total">${row('Savdo', num(r.revenue))}</div>${row('Cheklar', r.checks)}${row('O‘rtacha chek', num(r.avg))}${r.service ? row('Xizmat haqi', num(r.service)) : ''}${r.discount ? row(`Chegirmalar (${r.discountCount})`, `−${num(r.discount)}`) : ''}${r.delivery ? row('Yetkazishlar', r.delivery) : ''}
${sec('TO‘LOV TURLARI', (r.methods || []).map((m) => row(`${esc(m.label)} (${m.count})`, num(m.sum))).join('') || '<div class="small">To‘lov yo‘q</div>')}
${sec('NAQD PUL', `${row('Boshlang‘ich', num(r.openingCash))}${row('Naqd savdo', num(r.cashSales))}${r.debtPaid?.cash ? row('Qarz to‘lovlari', `+${num(r.debtPaid.cash)}`) : ''}${r.cashIn ? row('Kiritildi', `+${num(r.cashIn)}`) : ''}${r.cashOut ? row('Olindi', `−${num(r.cashOut)}`) : ''}<b>${row('Kassada bo‘lishi kerak', num(r.expectedCash))}</b>${r.countedCash !== null && r.countedCash !== undefined ? `${row('Sanaldi', num(r.countedCash))}<b>${row('Farq', `${r.diff > 0 ? '+' : ''}${num(r.diff)}`)}</b>` : ''}`)}
${(r.ops || []).length ? `<hr>${r.ops.map((o) => row(`${o.type === 'in' ? '+' : '−'} ${esc(o.reason || (o.type === 'in' ? 'kiritildi' : 'olindi'))}`, num(o.amount))).join('')}` : ''}
${r.debtGiven?.count || r.debtPaid?.count ? `<hr>${r.debtGiven?.count ? row(`Qarzga berildi (${r.debtGiven.count})`, num(r.debtGiven.sum)) : ''}${r.debtPaid?.count ? row(`Qarz to‘lovlari (${r.debtPaid.count})`, num(r.debtPaid.sum)) : ''}` : ''}${r.unpaid?.count || r.cancelled?.count || r.voided?.count ? `<hr>${r.unpaid?.count ? row(`To‘lovsiz yopilgan (${r.unpaid.count})`, num(r.unpaid.sum)) : ''}${r.cancelled?.count ? row(`Bekor qilingan (${r.cancelled.count})`, num(r.cancelled.sum)) : ''}${r.voided?.count ? row(`Olib tashlangan taom (${r.voided.count})`, num(r.voided.sum)) : ''}` : ''}
${sec('OFITSIANTLAR', (r.waiters || []).map((w) => row(`${esc(w.name)} (${w.count})`, num(w.sum))).join(''))}
${sec('KO‘P SOTILGAN', (r.items || []).slice(0, 15).map((i) => row(`${String(i.qty).replace('.', ',')} × ${esc(i.name)}`, num(i.sum))).join(''))}
${r.openTabs ? `<hr><div class="c small">Ochiq hisoblar: ${r.openTabs} ta</div>` : ''}${r.note ? `<div class="small">Izoh: ${esc(r.note)}</div>` : ''}<hr>`;
}

function testBody(job) {
  return `${head(job, 'SINOV CHEKI', '')}<hr>
<div class="c total">Printer ishlayapti ✓</div>
${job.data?.deviceName ? `<div class="c small">${esc(job.data.deviceName)}</div>` : ''}
<div class="c small">Telefondan bosilgan cheklar shu printerdan chiqadi.</div>${foot(job)}`;
}

// 1 bitli rasm ({ w, h, b64 }) → PNG manzil (logo, pastki rasm)
const imgCache = new Map();
function bitmapUrl(img) {
  if (!img?.b64 || typeof document === 'undefined') return '';
  if (imgCache.has(img.b64)) return imgCache.get(img.b64);
  try {
    const bits = Uint8Array.from(atob(img.b64), (c) => c.charCodeAt(0));
    const cv = document.createElement('canvas');
    cv.width = img.w;
    cv.height = img.h;
    const ctx = cv.getContext('2d');
    const data = ctx.createImageData(img.w, img.h);
    const xb = img.w / 8;
    for (let y = 0; y < img.h; y++) {
      for (let x = 0; x < img.w; x++) {
        const on = bits[y * xb + (x >> 3)] & (0x80 >> (x & 7));
        const k = (y * img.w + x) * 4;
        data.data[k] = data.data[k + 1] = data.data[k + 2] = on ? 0 : 255;
        data.data[k + 3] = 255;
      }
    }
    ctx.putImageData(data, 0, 0);
    const url = cv.toDataURL('image/png');
    imgCache.set(img.b64, url);
    return url;
  } catch {
    return '';
  }
}
function qrSvgText(text) {
  let m;
  try {
    m = qrMatrix(text, 'M');
  } catch {
    return '';
  }
  const n = m.length + 4;
  let d = '';
  m.forEach((row, r) => row.forEach((on, c) => { if (on) d += `M${c + 2},${r + 2}h1v1h-1z`; }));
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
const CUSTOMER = ['tab', 'paid', 'order', 'paidorder'];
function brandTop(job) {
  const url = CUSTOMER.includes(job.kind) && F.logo ? bitmapUrl(F.logo) : '';
  return url ? `<div class="c"><img class="logo" src="${url}" alt=""></div>` : '';
}
function brandBottom(job) {
  if (!CUSTOMER.includes(job.kind)) return '';
  const qr = F.qr ? qrSvgText(F.qr) : '';
  const img = F.image ? bitmapUrl(F.image) : '';
  return `${qr ? `<div class="c qr-box">${qr}${F.qrLabel ? `<div class="small"><b>${esc(F.qrLabel)}</b></div>` : ''}</div>` : ''}${img ? `<div class="c"><img class="pic" src="${img}" alt=""></div>` : ''}`;
}

// Stol QR kodi: tepada stol raqami (va zal), o'rtada katta QR, pastda yozuv; sayt QR'i — tepada restoran nomi
function qrBody(job) {
  const d = job.data || {};
  const svg = qrSvgText(d.url || '').replace('class="qr"', 'class="qr qr-big"');
  const lines = String(d.text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return `${d.hall ? `<div class="c qr-hallname">${esc(d.hall)}</div>` : ''}${d.label ? `<div class="c qr-label">${esc(d.label)}</div>` : ''}
<div class="c">${svg}</div>
${lines.map((l) => `<div class="c qr-text">${esc(l)}</div>`).join('')}`;
}

export function receiptHtml(job) {
  F = { ...FMT, ...(job.fmt || {}) };
  const w = job.paper === 58 ? 48 : 72; // chop etiladigan eni, mm
  const body = brandTop(job) + (job.kind === 'qr' ? qrBody(job) : job.kind === 'tab' ? tabBody(job) : job.kind === 'paid' ? paidBody(job) : job.kind === 'order' || job.kind === 'paidorder' ? orderBody(job) : job.kind === 'shift' ? shiftBody(job) : testBody(job)) + brandBottom(job);
  return `<!doctype html><html lang="uz"><head><meta charset="utf-8"><title>Chek ${esc(job.number || '')}</title><style>
@page { margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { width: ${w}mm; margin: 0 auto; padding: 3mm 0 6mm; font: ${job.paper === 58 ? 11 : 12}px/1.35 Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; }
.c { text-align: center; }
.brand { font-size: 1.45em; font-weight: 700; letter-spacing: .02em; }
.small { font-size: .85em; }
hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
.row { display: flex; justify-content: space-between; gap: 2mm; }
.row span:last-child { text-align: right; white-space: nowrap; }
.item { margin: 1mm 0; }
.item .name { font-weight: 600; }
.item small { font-weight: 400; }
.qty { padding-left: 3mm; }
.total { font-size: 1.35em; font-weight: 700; margin: 1.5mm 0; }
.checkno { font-size: 1.6em; font-weight: 800; letter-spacing: .04em; margin: 1mm 0; }
.sub-head { margin: 2mm 0 .5mm; font-weight: 700; font-size: .9em; letter-spacing: .04em; }
.paid { margin: 2.5mm 0 1mm; padding: 1.5mm 0; border: .5mm solid #000; font-size: 1.25em; font-weight: 700; letter-spacing: .06em; }
.logo { display: block; max-width: 70%; margin: 0 auto 2mm; image-rendering: pixelated; }
.qr-box { margin-top: 3mm; }
.qr { display: block; width: 32mm; height: 32mm; margin: 0 auto 1mm; }
.pic { display: block; max-width: 100%; margin: 3mm auto 0; image-rendering: pixelated; }
.qr-hallname { font-size: 1.15em; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
.qr-label { font-size: ${job.paper === 58 ? 2.2 : 2.8}em; font-weight: 800; line-height: 1.1; margin: .5mm 0 2mm; }
.qr-big { width: ${job.paper === 58 ? 44 : 58}mm; height: ${job.paper === 58 ? 44 : 58}mm; margin: 1mm auto 2mm; }
.qr-text { font-size: 1.3em; font-weight: 700; line-height: 1.25; }
</style></head><body>${body}</body></html>`;
}
