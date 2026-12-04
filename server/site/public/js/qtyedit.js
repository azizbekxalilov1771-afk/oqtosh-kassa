import { el, api, formatPrice } from './common.js';
import { weightBox } from './weight.js';
import { keypad } from './posorder.js';

// Taom sonini yoki og'irligini to'g'irlash (ofitsiant va kassa). Taom 1 dona yoki 1 kg bo'lib yoziladi —
// keyin shu oynada: dona ko'paysa — qo'shilgani oshxonaga chiqadi, kamaysa — "olib tashlangan"ga (oshxonaga "BEKOR");
// kg — tortilgandan keyingi haqiqiy og'irlik. Natija: server javobi ({ order, ... }) yoki null (bekor qilindi).
const qn = (q) => String(Math.round(q * 1000) / 1000).replace('.', ',');
const kgText = (q) => `${qn(q)} kg`;
const num = (v) => Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));

export function qtyEditDialog(order, item) {
  return new Promise((resolve) => {
    const kg = item.unit === 'kg';
    const nu = Boolean(item.noUnit); // birligi ko'rsatilmaydi ("hamma mahsulot" rejimi) — faqat son
    const qText = (q) => (nu ? qn(q) : kgText(q));
    // kg taom: 1 kg narxi (summa bilan yozilgan bo'lsa ham — sum/qty yaxlitlangani emas)
    const unit = kg && item.price > 0 ? item.price : item.qty ? item.sum / item.qty : 0;
    let value = item.qty;
    const dlg = el('dialog', { className: 'pay-dialog qty-dialog' });
    const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
    const sumEl = el('strong', { className: 'qty-sum' });
    const hint = el('p', { className: 'muted small qty-hint' });
    const input = el('input', {
      id: 'qty-edit-value', type: 'text', inputMode: 'decimal', autocomplete: 'off', className: 'qty-input',
      value: kg ? String(item.qty).replace('.', ',') : String(item.qty), ariaLabel: kg ? 'Og‘irligi, kg' : 'Soni',
    });
    // kg taom: gramm, kg yoki summa bilan ("100 000 so'mlik" — og'irligi o'zi hisoblanadi, summa aynan shu bo'ladi)
    let amount = 0;
    const w = kg ? weightBox({ value: item.qty, amount: item.amount || 0, price: unit, id: 'qty-edit-value', whole: Boolean(item.kgAll), max: item.kgAll ? 999 : 50, onEnter: () => save.click(), onChange: () => paint() }) : null;
    const reason = el('input', { id: 'qty-edit-reason', type: 'text', maxLength: 200, placeholder: 'Sabab (ixtiyoriy): mijoz so‘radi, tortildi…' });
    const paint = () => {
      if (kg) {
        const r = w.get();
        value = r.error ? NaN : r.qty;
        amount = r.error ? 0 : r.amount;
      } else value = Math.round(num(input.value));
      const okv = Number.isFinite(value) && value > 0;
      sumEl.textContent = amount ? formatPrice(amount) : okv ? formatPrice(Math.round(unit * value)) : '—';
      hint.textContent = !okv || value === item.qty ? ''
        : kg ? `${qText(item.qty)} → ${qText(value)} · narxi ${nu ? '1 ta' : '1 kg'} hisobidan qayta hisoblanadi`
          : value > item.qty ? `+${value - item.qty} ta oshxonaga chiqadi` : `−${item.qty - value} ta olib tashlanadi (oshxonaga “BEKOR” cheki)`;
      save.disabled = !okv || (value === item.qty && !(amount && amount !== item.sum));
    };
    const set = (v) => {
      input.value = String(v);
      paint();
    };
    const step = (d) => set(Math.max(1, Math.round((num(input.value) || 0) + d)));
    input.addEventListener('input', paint);
    const quick = [1, 2, 3, 4, 5, 6, 8, 10];
    const save = el('button', { type: 'button', className: 'btn btn-primary btn-wide', textContent: 'Saqlash' });
    const finish = (v) => {
      dlg.close();
      resolve(v);
    };
    save.addEventListener('click', async () => {
      err.hidden = true;
      save.disabled = true;
      try {
        const r = await api(`/api/staff/orders/${encodeURIComponent(order.id)}/qty`, { method: 'POST', body: JSON.stringify({ idx: item.idx, qty: value, ...(amount ? { amount } : {}), reason: reason.value.trim() }) });
        finish(r);
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
        save.disabled = false;
      }
    });
    dlg.append(
      el('h3', { textContent: `${item.name} — ${nu ? 'miqdori' : kg ? 'og‘irligi' : 'soni'}` }),
      el('p', { className: 'muted', textContent: `Hozir: ${kg ? qText(item.qty) : `${item.qty} ta`} · ${formatPrice(item.sum)}${kg ? ` · ${nu ? '1 ta' : '1 kg'} — ${formatPrice(Math.round(unit))}` : ''}` }),
      kg ? w.node : el('div', { className: 'qty-row' },
        el('button', { type: 'button', className: 'qty-step', ariaLabel: 'Kamaytirish', textContent: '−', onclick: () => step(-1) }),
        el('label', { className: 'qty-field' }, input, el('span', { textContent: 'ta' })),
        el('button', { type: 'button', className: 'qty-step', ariaLabel: 'Ko‘paytirish', textContent: '+', onclick: () => step(1) })),
      kg ? '' : el('div', { className: 'chips quick-chips qty-quick' }, quick.map((v) => el('button', { type: 'button', textContent: `${v} ta`, onclick: () => set(v) }))),
      kg ? '' : keypad(input, { onChange: paint }), // sensorli ekran: soni klaviatura bilan
      el('div', { className: 'qty-total' }, el('span', { textContent: 'Summa' }), sumEl),
      hint, reason, err,
      el('div', { className: 'row' }, save, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => finish(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    paint();
    dlg.showModal();
    if (kg) w.focus();
    else input.select();
  });
}
