import { el, api, formatPrice } from './common.js';

// Taom sonini yoki og'irligini to'g'irlash (ofitsiant va kassa). Taom 1 dona yoki 1 kg bo'lib yoziladi —
// keyin shu oynada: dona ko'paysa — qo'shilgani oshxonaga chiqadi, kamaysa — "olib tashlangan"ga (oshxonaga "BEKOR");
// kg — tortilgandan keyingi haqiqiy og'irlik. Natija: server javobi ({ order, ... }) yoki null (bekor qilindi).
const kgText = (q) => `${String(Math.round(q * 1000) / 1000).replace('.', ',')} kg`;
const num = (v) => Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));

export function qtyEditDialog(order, item) {
  return new Promise((resolve) => {
    const kg = item.unit === 'kg';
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
    // kg taom: summa bilan ham ("100 000 so'mlik") — og'irligi o'zi hisoblanadi, summa aynan shu bo'ladi
    let amount = 0;
    const money = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const sumIn = kg ? el('input', { id: 'qty-edit-sum', type: 'text', inputMode: 'numeric', autocomplete: 'off', className: 'qty-input qty-sum-input', placeholder: 'masalan 100 000', ariaLabel: 'Summa, so‘m' }) : null;
    const reason = el('input', { id: 'qty-edit-reason', type: 'text', maxLength: 200, placeholder: 'Sabab (ixtiyoriy): mijoz so‘radi, tortildi…' });
    const paint = () => {
      const v = num(input.value);
      value = kg ? Math.round(v * 1000) / 1000 : Math.round(v);
      const okv = Number.isFinite(value) && value > 0;
      sumEl.textContent = amount ? formatPrice(amount) : okv ? formatPrice(Math.round(unit * value)) : '—';
      hint.textContent = !okv || value === item.qty ? ''
        : kg ? `${kgText(item.qty)} → ${kgText(value)} · narxi 1 kg hisobidan qayta hisoblanadi`
          : value > item.qty ? `+${value - item.qty} ta oshxonaga chiqadi` : `−${item.qty - value} ta olib tashlanadi (oshxonaga “BEKOR” cheki)`;
      save.disabled = !okv || (value === item.qty && !(amount && amount !== item.sum));
    };
    const fromSum = () => {
      const a = Math.round(Number(sumIn.value.replace(/\D/g, '')));
      amount = a > 0 && unit > 0 ? a : 0;
      if (amount) input.value = String(Math.round((amount / unit) * 1000) / 1000).replace('.', ',');
      paint();
    };
    sumIn?.addEventListener('input', fromSum);
    const set = (v) => {
      amount = 0;
      if (sumIn) sumIn.value = '';
      input.value = kg ? String(Math.round(v * 1000) / 1000).replace('.', ',') : String(v);
      paint();
    };
    const step = (d) => {
      const cur = num(input.value) || 0;
      set(kg ? Math.max(0.05, Math.round((cur + d) * 100) / 100) : Math.max(1, Math.round(cur + d)));
    };
    input.addEventListener('input', () => {
      amount = 0;
      if (sumIn) sumIn.value = '';
      paint();
    });
    const quick = kg ? [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] : [1, 2, 3, 4, 5, 6, 8, 10];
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
      el('h3', { textContent: `${item.name} — ${kg ? 'og‘irligi' : 'soni'}` }),
      el('p', { className: 'muted', textContent: `Hozir: ${kg ? kgText(item.qty) : `${item.qty} ta`} · ${formatPrice(item.sum)}${kg ? ` · 1 kg — ${formatPrice(Math.round(unit))}` : ''}` }),
      el('div', { className: 'qty-row' },
        el('button', { type: 'button', className: 'qty-step', ariaLabel: 'Kamaytirish', textContent: kg ? '−0,1' : '−', onclick: () => step(kg ? -0.1 : -1) }),
        el('label', { className: 'qty-field' }, input, el('span', { textContent: kg ? 'kg' : 'ta' })),
        el('button', { type: 'button', className: 'qty-step', ariaLabel: 'Ko‘paytirish', textContent: kg ? '+0,1' : '+', onclick: () => step(kg ? 0.1 : 1) })),
      el('div', { className: 'chips quick-chips qty-quick' }, quick.map((v) => el('button', { type: 'button', textContent: kg ? kgText(v) : `${v} ta`, onclick: () => set(v) }))),
      kg ? el('label', { className: 'qty-sum-row', htmlFor: 'qty-edit-sum' }, el('span', { className: 'muted small', textContent: 'yoki summa bilan, so‘m (masalan: 100 000 so‘mlik)' }), sumIn) : '',
      kg ? el('div', { className: 'chips quick-chips' }, [50000, 100000, 150000, 200000].map((a) => el('button', { type: 'button', textContent: `${money(a)} so‘mlik`, onclick: () => { sumIn.value = money(a); fromSum(); } }))) : '',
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
    input.select();
  });
}
