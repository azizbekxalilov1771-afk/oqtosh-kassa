import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card } from '../ui.js';

// Texnik kartalar (iiko'dagidek): taom tarkibi (mahsulot, brutto, netto), chiqishi, tayyorlash vaqti va tartibi.
// Mahsulot ombordagi mahsulotga bog'lansa — tannarx oxirgi kirim narxidan hisoblanadi.
// Oshxona oynasida: taymer shu vaqt bilan o'lchanadi; mahsulot tugasa — u bor hamma taom stopga tushadi.
const money = (n) => `${String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so‘m`;
const fmtQ = (n, u) => `${String(n).replace('.', ',')} ${u}`;
const UNITS = ['g', 'kg', 'ml', 'l', 'dona'];

export async function render(root) {
  let data = await api('/techcards');
  const q = el('input', { type: 'search', placeholder: 'Taom qidirish', className: 'search-input' });
  const only = el('select', { className: 'tc-filter', ariaLabel: 'Saralash' },
    el('option', { value: 'all', textContent: 'Hamma taomlar' }), el('option', { value: 'with', textContent: 'Kartasi borlar' }), el('option', { value: 'without', textContent: 'Kartasi yo‘qlar' }));
  const list = el('ul', { className: 'item-list tc-list' });
  const summary = el('p', { className: 'muted' });
  const reload = async () => {
    data = await api('/techcards');
    paint();
  };

  function paint() {
    const byId = new Map(data.cards.map((c) => [c.itemId, c]));
    const text = q.value.trim().toLowerCase();
    const shown = data.items.filter((i) => (!text || `${i.name} ${i.category}`.toLowerCase().includes(text))
      && (only.value === 'all' || (only.value === 'with') === byId.has(i.id)));
    summary.textContent = `${data.cards.length} ta taomda karta bor, ${data.items.length - data.items.filter((i) => byId.has(i.id)).length} tasida yo‘q.`;
    list.replaceChildren(...(shown.length ? shown.slice(0, 400).map((i) => {
      const c = byId.get(i.id);
      const pct = c?.cost && i.price ? Math.round((c.cost / i.price) * 100) : 0;
      return el('li', { className: `item${c ? ' is-on' : ''}` },
        el('div', { className: 'item-main' },
          el('h3', {}, i.name, i.available ? '' : el('span', { className: 'role-badge is-nopw', textContent: 'stop' })),
          el('p', { className: 'muted', textContent: c
            ? [i.category, `${c.lines.length} ta mahsulot`, `${c.timeMin || 15} daq`, c.yieldG ? `${c.yieldG} g` : '', c.cost ? `tannarx ${money(c.cost)}${pct ? ` (${pct}%)` : ''}${c.known < c.total ? ` · ${c.total - c.known} tasining narxi yo‘q` : ''}` : ''].filter(Boolean).join(' · ')
            : `${i.category} · karta yo‘q` })),
        el('div', { className: 'item-actions' }, btn(c ? 'Tahrirlash' : '+ Karta', () => editor(i, c), c ? 'btn-ghost btn-small' : 'btn-small')));
    }) : [el('li', { className: 'empty', textContent: 'Topilmadi.' })]));
  }

  function editor(item, c) {
    const dlg = el('dialog', { className: 'tc-dialog' });
    dlg.addEventListener('close', () => dlg.remove());
    const time = el('input', { type: 'number', min: 0, max: 240, value: c?.timeMin || '', placeholder: '15', inputMode: 'numeric' });
    const yieldG = el('input', { type: 'number', min: 0, value: c?.yieldG || '', placeholder: '350', inputMode: 'numeric' });
    const proc = el('textarea', { rows: 4, maxLength: 2000, value: c?.process || '', placeholder: 'Masalan: go‘shtni 2 sm bo‘lakka to‘g‘rab, 15 daqiqa marinadlang…' });
    const rows = el('tbody');
    const dl = el('datalist', { id: 'tc-products' }, data.products.map((p) => el('option', { value: p.name })));
    const addRow = (l = {}) => {
      const name = el('input', { className: 'tc-name', value: l.name || '', placeholder: 'Mahsulot', maxLength: 60 });
      name.setAttribute('list', 'tc-products');
      const gross = el('input', { className: 'tc-num', inputMode: 'decimal', value: l.gross || '', placeholder: 'brutto' });
      const net = el('input', { className: 'tc-num', inputMode: 'decimal', value: l.net || '', placeholder: 'netto' });
      const unit = el('select', {}, UNITS.map((u) => el('option', { value: u, textContent: u, selected: (l.unit || 'g') === u })));
      const link = el('small', { className: 'muted tc-link' });
      const tr = el('tr', {}, el('td', {}, name, link), el('td', {}, gross), el('td', {}, net), el('td', {}, unit),
        el('td', {}, el('button', { type: 'button', className: 'btn btn-text btn-small danger', textContent: '✕', ariaLabel: 'O‘chirish', onclick: () => tr.remove() })));
      const sync = () => {
        const p = data.products.find((x) => x.name.toLowerCase() === name.value.trim().toLowerCase());
        tr.dataset.pid = p ? p.id : '';
        link.textContent = p ? `omborda: ${p.unitLabel}` : name.value.trim() ? 'omborda yo‘q (tannarxsiz)' : '';
      };
      name.addEventListener('input', sync);
      if (l.productId) tr.dataset.pid = l.productId;
      sync();
      if (l.productId && !tr.dataset.pid) tr.dataset.pid = l.productId;
      rows.append(tr);
    };
    (c?.lines?.length ? c.lines : [{}, {}]).forEach(addRow);
    const err = el('p', { className: 'form-error', hidden: true });
    const save = btn('Saqlash', (e) => busy(e.currentTarget, 'Saqlanmoqda…', async () => {
      err.hidden = true;
      const lines = [...rows.children].map((tr) => ({ productId: tr.dataset.pid || '', name: tr.querySelector('.tc-name').value, gross: tr.querySelectorAll('.tc-num')[0].value, net: tr.querySelectorAll('.tc-num')[1].value, unit: tr.querySelector('select').value }));
      try {
        await api(`/techcards/${encodeURIComponent(item.id)}`, { method: 'PUT', body: { name: item.name, timeMin: time.value, yieldG: yieldG.value, process: proc.value, lines } });
        toast('Saqlandi.');
        dlg.close();
        await reload();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      }
    }));
    const del = c ? btn('Kartani o‘chirish', (e) => {
      if (!confirm(`${item.name}: texnik karta o‘chirilsinmi?`)) return;
      busy(e.currentTarget, '…', async () => {
        await api(`/techcards/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        toast('O‘chirildi.');
        dlg.close();
        await reload();
      });
    }, 'btn-text danger') : '';
    dlg.append(el('div', { className: 'tc-body' },
      el('h2', { textContent: `${item.name} — texnik karta` }),
      el('p', { className: 'muted small', textContent: `${item.category}${item.price ? ` · narxi ${money(item.price)}` : ''}${c?.cost ? ` · tannarx ${money(c.cost)}` : ''}` }),
      el('div', { className: 'grid-2' },
        el('div', { className: 'field' }, el('label', { textContent: 'Tayyorlash vaqti, daqiqa' }), time, el('p', { className: 'hint', textContent: 'Oshxona oynasida shu vaqtdan o‘tsa — qizil (kechikdi). Bo‘sh — 15 daqiqa.' })),
        el('div', { className: 'field' }, el('label', { textContent: 'Chiqishi (tayyor taom), g' }), yieldG)),
      el('table', { className: 'table tc-table' },
        el('thead', {}, el('tr', {}, ...['Mahsulot', 'Brutto', 'Netto', 'Birlik', ''].map((h) => el('th', { textContent: h })))), rows),
      dl,
      btn('+ Mahsulot qo‘shish', () => addRow(), 'btn-ghost btn-small'),
      el('div', { className: 'field' }, el('label', { textContent: 'Tayyorlash tartibi' }), proc),
      err,
      el('div', { className: 'card-actions' }, save, btn('Bekor', () => dlg.close(), 'btn-ghost'), del)));
    document.body.append(dlg);
    dlg.showModal();
  }

  q.addEventListener('input', paint);
  only.addEventListener('change', paint);
  paint();
  root.append(
    pageHead('Texnik kartalar', 'Har taomning tarkibi (brutto / netto), chiqishi, tayyorlash vaqti va tartibi — iiko’dagidek. Oshxona oynasida taymer shu vaqt bilan ishlaydi, mahsulot “tugadi” deb belgilansa — u bor hamma taom o‘zi stopga tushadi. Mahsulot nomi ombordagi bilan bir xil yozilsa — tannarx oxirgi kirim narxidan hisoblanadi.'),
    card('Taomlar', '', el('div', { className: 'row wrap' }, q, only), summary, list));
}
