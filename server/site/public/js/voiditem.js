import { el, api, formatPrice } from './common.js';

// Yozilgan chekdan taomni o'chirish (ofitsiant): nechtasi (dona) yoki qancha (kg) + sabab.
// Oshxonaga "BEKOR" cheki chiqadi; kim va nega o'chirgani hisob tarixida, smena hisobotida va Telegram guruhida.
// Natija: server javobi ({ order, misonOpen }) yoki null (bekor qilindi).
const REASONS = ['Mijoz voz kechdi', 'Xato yozildi', 'Taom tugagan', 'Uzoq kutildi', 'Sifat yoqmadi'];
const kgNum = (q) => String(Math.round(q * 1000) / 1000).replace('.', ',');

export function voidItemDialog(order, item) {
  return new Promise((resolve) => {
    // "hamma mahsulot" rejimidagi dona taom butun son bo'lsa — dona kabi (− / +)
    const kg = item.unit === 'kg' && !(item.kgAll && Number.isInteger(item.qty));
    const u = item.noUnit ? '' : ' kg'; // birligi ko'rsatilmaydigan taom — faqat son
    let qty = kg ? item.qty : item.qty; // sukut — hammasi
    const dlg = el('dialog', { className: 'pay-dialog cancel-dialog void-dialog' });
    const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
    const sumEl = el('strong');
    const n = el('strong', { className: 'void-qty' });
    const kgIn = kg ? el('input', { type: 'text', inputMode: 'decimal', className: 'pos-kg void-kg', autocomplete: 'off', ariaLabel: item.noUnit ? 'O‘chiriladigan miqdor' : 'O‘chiriladigan og‘irlik, kg', value: kgNum(item.qty) }) : null;
    const reason = el('textarea', { rows: 2, maxLength: 200, className: 'pos-comment', placeholder: 'Sabab (majburiy)' });
    const read = () => (kg ? Math.round(Number(kgIn.value.replace(/\s/g, '').replace(',', '.')) * 1000) / 1000 : qty);
    const paint = () => {
      const v = read();
      if (!kg) n.textContent = `${qty} / ${item.qty}`;
      sumEl.textContent = v > 0 && v <= item.qty ? `−${formatPrice(Math.round((item.sum * v) / item.qty))}` : '—';
    };
    const finish = (v) => {
      dlg.close();
      resolve(v);
    };
    const ok = el('button', { type: 'button', className: 'btn btn-danger btn-wide', textContent: '🗑 O‘chirish' });
    ok.addEventListener('click', async () => {
      const v = read();
      if (!(v > 0 && v <= item.qty)) {
        err.textContent = kg ? (item.noUnit ? `0 dan ${kgNum(item.qty)} gacha yozing.` : `Og‘irlikni 0 dan ${kgNum(item.qty)} kg gacha yozing.`) : 'Nechtasini o‘chirishni tanlang.';
        err.hidden = false;
        return;
      }
      if (!reason.value.trim()) {
        err.textContent = 'Sababini yozing yoki tanlang.';
        err.hidden = false;
        return;
      }
      ok.disabled = true;
      err.hidden = true;
      try {
        finish(await api(`/api/staff/orders/${encodeURIComponent(order.id)}/void`, { method: 'POST', body: JSON.stringify({ idx: item.idx, qty: v, reason: reason.value.trim() }) }));
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
        ok.disabled = false;
      }
    });
    const step = (d) => {
      qty = Math.max(1, Math.min(item.qty, qty + d));
      paint();
    };
    kgIn?.addEventListener('input', paint);
    dlg.append(
      el('h2', { textContent: `O‘chirish · ${item.name}` }),
      el('p', { className: 'muted', textContent: `#${order.number} · hozir ${kg ? `${kgNum(item.qty)}${u}` : `${item.qty} ta`} · ${formatPrice(item.sum)}` }),
      kg
        ? el('label', { className: 'pos-kg-row' }, el('span', { textContent: `Qancha o‘chiriladi${u ? ', kg' : ''}` }), kgIn,
          el('span', { className: 'chips quick-chips' }, [...new Set([0.5, 1, item.qty].filter((v) => v <= item.qty))].map((v) => el('button', { type: 'button', textContent: v === item.qty ? `Hammasi (${kgNum(v)}${u})` : `${kgNum(v)}${u}`, onclick: () => { kgIn.value = kgNum(v); paint(); } }))))
        : item.qty > 1 ? el('div', { className: 'void-step' },
          el('button', { type: 'button', className: 'btn btn-ghost', ariaLabel: 'Kamaytirish', textContent: '−', onclick: () => step(-1) }), n,
          el('button', { type: 'button', className: 'btn btn-ghost', ariaLabel: 'Ko‘paytirish', textContent: '+', onclick: () => step(1) }),
          el('span', { className: 'muted', textContent: 'ta' })) : '',
      el('div', { className: 'qty-total' }, el('span', { textContent: 'Hisobdan ayiriladi' }), sumEl),
      el('div', { className: 'chips quick-chips' }, REASONS.map((t) => el('button', { type: 'button', textContent: t, onclick: () => { reason.value = t; } }))),
      reason, err,
      el('p', { className: 'muted small', textContent: 'Oshxonaga “BEKOR” cheki chiqadi. Kim va nega o‘chirgani hisob tarixida va smena hisobotida ko‘rinadi.' }),
      el('div', { className: 'row' }, ok, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Yopish', onclick: () => finish(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    paint();
    dlg.showModal();
  });
}
