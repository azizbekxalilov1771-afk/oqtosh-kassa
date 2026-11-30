import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card, fmtDateTime } from '../ui.js';

// Ombor sozlamasi: mahsulotlar (asosiy o'lchov + qadoqlar: "1 blok = 6 dona"), ta'minotchilar va kunlik hisobot.
// Omborchi o'z sahifasida (/xodim/ombor.html) kirim qiladi va qoldiqni yozadi.

const money = (n) => `${String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so‘m`;
const q = (n) => (n === null || n === undefined ? '—' : String(Math.round(n * 1000) / 1000).replace('.', ','));
// Qidiruv: kirill/lotin farqsiz ("sochnaya" → "Сочная Долина"), apostrof, 0.5/0,5 farqsiz; bir nechta so'z — hammasi bo'lsin
const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
const fold = (v) => String(v || '').toLowerCase().replace(/[‘’ʻʼ`']/g, '').replace(/[а-яёўқғҳ]/g, (c) => CYR[c] ?? c).replace(/(\d)\.(\d)/g, '$1,$2').replace(/\s+/g, ' ').trim();
const matches = (text, query) => {
  const t = fold(text);
  return fold(query).split(' ').filter(Boolean).every((w) => t.includes(w));
};
const searchInput = (placeholder, value, onInput) => {
  const i = el('input', { type: 'search', className: 'search-input', placeholder, value, autocomplete: 'off', ariaLabel: placeholder });
  i.addEventListener('input', () => onInput(i.value));
  return i;
};

export async function render(root) {
  let data = await api('/stock');
  const units = Object.entries(data.units);
  const unitSel = (value) => el('select', {}, units.map(([k, v]) => el('option', { value: k, textContent: v, selected: k === value })));

  /* — mahsulot tahrirlash dialogi — */
  function productDialog(p = null) {
    // menyudagi ichimlik/sigaretga bog'langan: nomi va bo'limi menyudan olinadi (Menyu tahririda o'zgartiriladi)
    const linked = Boolean(p?.menuItemId);
    const name = el('input', { value: p?.name || '', maxLength: 60, placeholder: 'Masalan: Coca-Cola 1 l', disabled: linked });
    const unit = unitSel(p?.unit || 'kg');
    const cat = el('input', { value: p?.category || '', maxLength: 40, placeholder: 'Ichimlik, Go‘sht, Sabzavot…', disabled: linked });
    const min = el('input', { value: p?.minQty || '', inputMode: 'decimal', placeholder: '0' });
    const sup = el('select', {}, el('option', { value: '', textContent: '— ta’minotchisiz —' }),
      data.suppliers.map((x) => el('option', { value: x.id, textContent: x.name, selected: x.id === p?.supplierId })));
    const on = el('input', { type: 'checkbox', className: 'switch', checked: p ? p.on : true });
    const packs = el('div', { className: 'stack' });
    const packRow = (pk = {}) => {
      const u = el('select', {}, el('option', { value: '', textContent: '— qadoq —' }), units.map(([k, v]) => el('option', { value: k, textContent: v, selected: k === pk.unit })));
      const size = el('input', { value: pk.size || '', inputMode: 'decimal', placeholder: 'nechta' });
      const row = el('div', { className: 'pack-row' }, el('span', { textContent: '1' }), u, el('span', { textContent: '=' }), size, el('span', { className: 'muted', textContent: 'asosiy birlik' }),
        btn('✕', () => row.remove(), 'btn-text btn-small danger'));
      row.get = () => ({ unit: u.value, size: size.value });
      return row;
    };
    for (const pk of p?.packs || []) packs.append(packRow(pk));
    const err = el('p', { className: 'form-error', hidden: true });
    const dlg = el('dialog', { className: 'pw-dialog perm-dialog' },
      el('h2', { textContent: p ? 'Mahsulotni tahrirlash' : 'Yangi mahsulot' }),
      linked ? el('p', { className: 'hint', textContent: '🔗 Menyudagi taom bilan bir xil: nomi va bo‘limi menyudan olinadi (Menyu tahririda o‘zgartiring). Sotilgani va ishchilar olgani ombordan o‘zi ayiriladi.' }) : '',
      el('div', { className: 'grid-2' },
        el('div', { className: 'field' }, el('label', { textContent: 'Nomi' }), name),
        el('div', { className: 'field' }, el('label', { textContent: 'Kategoriya' }), cat),
        el('div', { className: 'field' }, el('label', { textContent: 'Asosiy o‘lchov (qoldiq shu birlikda)' }), unit),
        el('div', { className: 'field' }, el('label', { textContent: 'Eng kam qoldiq (ogohlantirish)' }), min),
        el('div', { className: 'field' }, el('label', { textContent: 'Ta’minotchi (kim olib keladi)' }), sup)),
      el('div', { className: 'field' }, el('label', { textContent: 'Qanday qadoqda keladi' }), packs,
        btn('+ Qadoq', () => packs.append(packRow()), 'btn-ghost btn-small'),
        el('p', { className: 'hint', textContent: 'Asosiy o‘lchov — eng kichik birlik (dona, pachka, kg). Qadoq — undan kattasi: 1 blok = 12 dona, 1 qop = 50 kg. Omborchi “3 blok” desa — o‘zi 36 dona deb hisoblaydi. kg ↔ g ↔ tonna, litr ↔ ml o‘zi aylanadi.' })),
      el('label', { className: 'toggle' }, on, el('span', { textContent: 'Faol (omborchiga ko‘rinadi)' })),
      err,
      el('div', { className: 'row' },
        btn('Saqlash', (e) => busy(e.currentTarget, '…', async () => {
          try {
            const body = { name: name.value, unit: unit.value, category: cat.value, minQty: min.value, supplierId: sup.value, on: on.checked, packs: [...packs.children].map((r) => r.get()).filter((x) => x.unit) };
            await api(p ? `/stock/products/${p.id}` : '/stock/products', { method: p ? 'PUT' : 'POST', body });
            dlg.close();
            toast('Saqlandi.');
            data = await api('/stock');
            paint();
          } catch (x) {
            err.textContent = x.message;
            err.hidden = false;
          }
        })),
        btn('Yopish', () => dlg.close(), 'btn-ghost')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  function supplierDialog(s = null) {
    const name = el('input', { value: s?.name || '', maxLength: 60 });
    const phone = el('input', { value: s?.phone || '', maxLength: 30, type: 'tel', placeholder: '+998…' });
    const note = el('input', { value: s?.note || '', maxLength: 120, placeholder: 'Nima olib keladi, to‘lov sharti…' });
    const on = el('input', { type: 'checkbox', className: 'switch', checked: s ? s.on : true });
    const err = el('p', { className: 'form-error', hidden: true });
    const dlg = el('dialog', { className: 'pw-dialog' },
      el('h2', { textContent: s ? 'Ta’minotchi' : 'Yangi ta’minotchi' }),
      el('div', { className: 'field' }, el('label', { textContent: 'Nomi' }), name),
      el('div', { className: 'field' }, el('label', { textContent: 'Telefon' }), phone),
      el('div', { className: 'field' }, el('label', { textContent: 'Izoh' }), note),
      el('label', { className: 'toggle' }, on, el('span', { textContent: 'Faol' })), err,
      el('div', { className: 'row' },
        btn('Saqlash', (e) => busy(e.currentTarget, '…', async () => {
          try {
            await api(s ? `/stock/suppliers/${s.id}` : '/stock/suppliers', { method: s ? 'PUT' : 'POST', body: { name: name.value, phone: phone.value, note: note.value, on: on.checked } });
            dlg.close();
            data = await api('/stock');
            paint();
          } catch (x) {
            err.textContent = x.message;
            err.hidden = false;
          }
        })),
        btn('Yopish', () => dlg.close(), 'btn-ghost')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  const prodBox = el('div');
  const syncBox = el('div');
  let prodQ = '';
  let prodCat = '';
  let prodShow = 'on';
  const prodCount = el('span', { className: 'muted small' });
  const catSel = el('select', { ariaLabel: 'Kategoriya' });
  catSel.addEventListener('change', () => { prodCat = catSel.value; paint(); });
  const showSel = el('select', { ariaLabel: 'Qaysilari' }, [['on', 'Faollari'], ['all', 'Hammasi'], ['menu', '🔗 Menyudagilar'], ['own', 'Qo‘lda qo‘shilganlar'], ['off', 'Nofaollari']].map(([v, t]) => el('option', { value: v, textContent: t })));
  showSel.addEventListener('change', () => { prodShow = showSel.value; paint(); });
  const prodTools = el('div', { className: 'row wrap stock-tools' },
    searchInput('🔎 Mahsulot qidirish: nomi, kategoriyasi, ta’minotchisi', '', (v) => { prodQ = v; paint(); }), catSel, showSel, prodCount);
  let supQ = '';
  const supTools = el('div', { className: 'row wrap stock-tools' }, searchInput('🔎 Ta’minotchi yoki uning mahsuloti', '', (v) => { supQ = v; paint(); }));
  // menyu ↔ ombor: nechta ichimlik/sigaret bog'langan, nima o'zgardi, nimani qo'lda tuzatish kerak
  function paintSync() {
    const x = data.sync;
    if (!x || x.skipped) return syncBox.replaceChildren(x?.skipped ? el('p', { className: 'muted small', textContent: 'Menyu yuklanmadi — ombor menyu bilan moslanmadi.' }) : '');
    if (x.error) return syncBox.replaceChildren(el('p', { className: 'form-error', textContent: `Menyu bilan moslab bo‘lmadi: ${x.error}` }));
    const changes = [x.added && `+${x.added} yangi`, x.linked && `${x.linked} tasi bog‘landi`, x.renamed && `${x.renamed} tasining nomi menyudagidek qilindi`, x.shown && `${x.shown} tasi menyuga qaytdi`].filter(Boolean);
    syncBox.replaceChildren(
      el('p', { className: 'muted small', textContent: `🔗 Menyudagi ${x.tracked} ta ichimlik va sigaret omborda ham xuddi shunday (nomi, bo‘limi, tartibi). Sotilgani va ishchilar olgani ombordan o‘zi ayiriladi.${changes.length ? ` Oxirgi moslash: ${changes.join(', ')}.` : ''}` }),
      x.hidden?.length ? el('p', { className: 'muted small', textContent: `Menyuda yo‘q — ombor ro‘yxatidan yashirildi: ${x.hidden.join(', ')}` }) : '',
      x.problems?.length ? el('div', { className: 'form-error' }, el('strong', { textContent: 'Qo‘lda tuzating:' }), el('ul', {}, x.problems.map((t) => el('li', { textContent: t })))) : '');
  }
  const supBox = el('div');
  const repBox = el('div');
  function paint() {
    paintSync();
    const supName = new Map(data.suppliers.map((x) => [x.id, x.name]));
    const cats = [...new Set(data.products.map((p) => p.category || 'Boshqa'))];
    if (prodCat && !cats.includes(prodCat)) prodCat = '';
    catSel.replaceChildren(el('option', { value: '', textContent: 'Barcha kategoriyalar' }), ...cats.map((c) => el('option', { value: c, textContent: c, selected: c === prodCat })));
    const okShow = (p) => ({ on: p.on, all: true, menu: p.on && Boolean(p.menuItemId), own: p.on && !p.menuItemId, off: !p.on })[prodShow];
    const products = data.products.filter((p) => okShow(p) && (!prodCat || (p.category || 'Boshqa') === prodCat)
      && (!prodQ.trim() || matches(`${p.name} ${p.category} ${supName.get(p.supplierId) || ''}`, prodQ)));
    prodCount.textContent = `${products.length} / ${data.products.length} ta`;
    prodBox.replaceChildren(!data.products.length ? el('p', { className: 'muted', textContent: 'Hali mahsulot yo‘q.' }) : !products.length ? el('p', { className: 'muted', textContent: 'Topilmadi.' }) : el('table', { className: 'stock-table' },
      el('thead', {}, el('tr', {}, ...['Mahsulot', 'Kategoriya', 'Ta’minotchi', 'O‘lchov', 'Qadoq', 'Eng kami', ''].map((t) => el('th', { textContent: t })))),
      el('tbody', {}, products.map((p) => el('tr', { className: p.on ? '' : 'is-off' },
        el('td', {}, p.name, p.menuItemId ? el('span', { className: 'role-badge', title: 'Menyudagi taom bilan bog‘langan — sotilgani ombordan o‘zi ayiriladi', textContent: '🔗 menyu' }) : '',
          !p.on && p.autoOff ? el('span', { className: 'muted small', textContent: ' · menyuda yo‘q' }) : ''), el('td', { className: 'muted', textContent: p.category || '—' }), el('td', { className: 'muted', textContent: supName.get(p.supplierId) || '—' }), el('td', { textContent: p.unitLabel }),
        el('td', { className: 'muted', textContent: p.packs.map((x) => `1 ${data.units[x.unit] || x.unit} = ${q(x.size)} ${p.unitLabel}`).join(', ') || '—' }),
        el('td', { textContent: p.minQty ? `${q(p.minQty)} ${p.unitLabel}` : '—' }),
        el('td', {}, btn('Tahrirlash', () => productDialog(p), 'btn-text btn-small')))))));
    const supRows = data.suppliers.map((s) => {
      const all = data.products.filter((p) => p.supplierId === s.id);
      if (!supQ.trim() || matches(`${s.name} ${s.note} ${s.phone}`, supQ)) return { s, mine: all, open: false };
      const mine = all.filter((p) => matches(p.name, supQ));
      return mine.length ? { s, mine, open: true } : null;
    }).filter(Boolean);
    supBox.replaceChildren(!data.suppliers.length ? el('p', { className: 'muted', textContent: 'Hali ta’minotchi yo‘q.' }) : !supRows.length ? el('p', { className: 'muted', textContent: 'Topilmadi.' }) : el('table', { className: 'stock-table' },
      el('thead', {}, el('tr', {}, ...['Ta’minotchi', 'Telefon', 'Mahsulotlari', ''].map((t) => el('th', { textContent: t })))),
      el('tbody', {}, supRows.map(({ s, mine, open }) => {
        return el('tr', { className: s.on ? '' : 'is-off' },
          el('td', {}, el('strong', { textContent: s.name }), s.note ? el('div', { className: 'muted small', textContent: s.note }) : ''),
          el('td', {}, s.phone ? el('a', { href: `tel:${s.phone.replace(/[^\d+]/g, '')}`, textContent: s.phone }) : '—'),
          el('td', {}, mine.length ? el('details', { open }, el('summary', { textContent: `${mine.length} ta mahsulot${open ? ' (topilgani)' : ''}` }),
            el('p', { className: 'muted small', textContent: mine.map((p) => `${p.name}${p.packs[0] ? ` (1 ${data.units[p.packs[0].unit] || p.packs[0].unit} = ${q(p.packs[0].size)} ${p.unitLabel})` : ''}`).join(', ') })) : el('span', { className: 'muted', textContent: '—' })),
          el('td', {}, btn('Tahrirlash', () => supplierDialog(s), 'btn-text btn-small')));
      }))));
  }
  let repQ = '';
  let repMoved = false;
  async function loadReport(day = data.today) {
    repBox.replaceChildren(el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
    try {
      const { report: r } = await api(`/stock/report?day=${encodeURIComponent(day)}`);
      const dayIn = el('input', { type: 'date', value: r.day, max: data.today });
      dayIn.addEventListener('change', () => loadReport(dayIn.value));
      // bugun nimadir bo'lgan (keldi, sotildi, ishchi oldi, sanaldi, sarf, kamomad)
      const moved = (x) => Boolean(x.in || x.sold || x.taken || x.used || x.close !== null || x.diff || x.low);
      const tbody = el('tbody');
      const shown = el('span', { className: 'muted small' });
      const paintRows = () => {
        const rows = r.rows.filter((x) => (!repMoved || moved(x)) && (!repQ.trim() || matches(`${x.name} ${x.category}`, repQ)));
        shown.textContent = `${rows.length} / ${r.rows.length} ta`;
        tbody.replaceChildren(...rows.map((x) => el('tr', { className: x.low ? 'is-low' : '' },
          el('td', { textContent: `${x.name} (${x.unitLabel})` }), el('td', { className: 'num', textContent: q(x.open) }), el('td', { className: 'num', textContent: x.in ? `+${q(x.in)}` : '—' }),
          el('td', { className: 'num', textContent: x.linked ? (x.sold ? `−${q(x.sold)}` : '0') : q(x.used), title: x.soldSum ? money(x.soldSum) : '' }),
          el('td', { className: 'num', textContent: x.linked && x.taken ? `−${q(x.taken)}` : '—', title: x.takenSum ? money(x.takenSum) : '' }),
          el('td', { className: `num${x.expected !== null && x.expected < 0 ? ' is-bad' : ''}`, textContent: x.expected !== null ? `${q(x.expected)}${x.low && x.close === null ? ' ⚠' : ''}` : '—' }),
          el('td', { className: 'num', textContent: `${q(x.close)}${x.low && x.close !== null ? ' ⚠' : ''}` }),
          el('td', { className: `num${x.diff ? ' is-bad' : ''}`, textContent: x.diff === null ? '—' : x.diff ? `${x.diff > 0 ? '+' : ''}${q(x.diff)}` : '✓' }))));
      };
      const movedEl = el('input', { type: 'checkbox', className: 'switch', checked: repMoved });
      movedEl.addEventListener('change', () => { repMoved = movedEl.checked; paintRows(); });
      paintRows();
      repBox.replaceChildren(
        el('div', { className: 'row align-end wrap' }, dayIn, el('p', { className: 'muted', textContent: `${r.counted ? `Qoldiq yozilgan: ${r.countedByName} · ${fmtDateTime(r.countedAt)}` : 'Bu kun qoldiq yozilmagan'} · kirim ${money(r.totalIn)}` })),
        el('p', { textContent: `Ombordan sotildi: ${money(r.soldSum)} · ishchilar olgani: ${money(r.takenSum)} (ish haqidan ushlanadi)` }),
        el('div', { className: 'row wrap stock-tools' }, searchInput('🔎 Hisobotda qidirish', repQ, (v) => { repQ = v; paintRows(); }),
          el('label', { className: 'toggle' }, movedEl, el('span', { textContent: 'Faqat bugun harakat bo‘lganlar' })), shown),
        el('div', { className: 'stock-scroll' }, el('table', { className: 'stock-table' },
          el('thead', {}, el('tr', {}, el('th', { textContent: 'Mahsulot' }), ...['Kecha', 'Keldi', 'Sotildi', 'Ishchilar', 'Qolishi kerak', 'Sanaldi', 'Farq'].map((t) => el('th', { className: 'num', textContent: t })))),
          tbody)),
        r.moves.length ? el('details', {}, el('summary', { textContent: `Shu kungi kirimlar · ${r.moves.length} ta` }),
          ...r.moves.map((m) => el('div', { className: 'card-lite' },
            el('p', {}, el('strong', { textContent: m.supplierName || 'Ta’minotchisiz' }), ` · ${fmtDateTime(m.at)} · ${m.byName} · ${money(m.total)}`),
            el('p', { className: 'muted small', textContent: m.lines.map((l) => `${q(l.inQty ?? l.qty)} ${l.inUnitLabel || l.unit} ${l.name}`).join(', ') }),
            btn('O‘chirish', (e) => busy(e.currentTarget, '…', async () => {
              if (!confirm('Bu kirim o‘chirilsinmi?')) return;
              await api(`/stock/moves/${m.id}`, { method: 'DELETE' });
              loadReport(r.day);
            }), 'btn-text btn-small danger')))) : '');
    } catch (e) {
      repBox.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
  }
  // Tayyor ta'minotchilar: bir bosishda ta'minotchi + mahsulotlari (blokda nechta) + menyuda o'z bo'limida
  const presetBox = el('div');
  async function paintPreset() {
    try {
      const sum = await api('/stock/preset');
      const have = new Set(data.suppliers.map((x) => x.name.toLowerCase()));
      presetBox.replaceChildren(
        el('ul', { className: 'preset-list' }, sum.suppliers.map((x) => el('li', {},
          el('strong', { textContent: x.name }), ` — ${x.note}`, x.staffOnly ? el('span', { className: 'role-badge', textContent: 'faqat zalda' }) : '',
          have.has(x.name.toLowerCase()) ? el('span', { className: 'muted small', textContent: ' · bor' }) : ''))),
        el('p', { className: 'hint', textContent: 'Coca-Cola va Сочная Долина menyudagi ichimliklardan olinadi; qolganlari menyuga ham o‘z bo‘limiga qo‘shiladi (Suvlar, Sharbatlar, Aroq, Konyak, Vino, Pivo, Sigaretalar). Spirtli ichimlik va sigaret “faqat zalda” — saytda, Telegram’da va yetkazishda ko‘rinmaydi. Narxlar taxminiy — Menyu tahririda o‘zgartiring. Qayta bosilsa, bori takrorlanmaydi.' }),
        btn('📦 Qo‘shish', (e) => busy(e.currentTarget, 'Qo‘shilmoqda…', async () => {
          try {
            const r = await api('/stock/preset', { method: 'POST', body: {} });
            toast(`Ta’minotchi: +${r.suppliersAdded} · menyuga: +${r.menuAdded}${r.menuMarked ? ` (${r.menuMarked} tasi “faqat zalda” qilindi)` : ''} · ombor: +${r.productsAdded}${r.productsLinked ? `, bog‘landi ${r.productsLinked}` : ''} (menyudagi ${r.tracked} ta bilan bir xil)${r.problems?.length ? ` · ${r.problems.length} ta mahsulotni tuzating — “Mahsulotlar” bo‘limida` : ''}`, r.problems?.length ? 'error' : '');
            data = await api('/stock');
            paint();
            paintPreset();
          } catch (x) {
            toast(x.message, 'error');
          }
        })));
    } catch (x) {
      presetBox.replaceChildren(el('p', { className: 'form-error', textContent: x.message }));
    }
  }
  paint();
  paintPreset();
  loadReport();
  root.append(
    pageHead('Ombor', 'Mahsulotlar, ta’minotchilar va kunlik qoldiq. Omborchi o‘z sahifasida kirim qiladi va qoldiqni yozadi.',
      el('a', { className: 'btn btn-ghost', href: '/xodim/ombor.html', target: '_blank', rel: 'noopener', textContent: 'Omborchi sahifasi' })),
    card('📦 Tayyor ta’minotchilar', 'Coca-Cola, Сочная Долина, Lal Anar (Chortoq), Sayhun, Shahrisabz aroq savdo va sigaretalar — mahsulotlari, blokda nechtaligi bilan.', presetBox),
    card('Kunlik hisobot', 'Sotildi — kassa va ofitsiantlar buyurtmalaridan; Ishchilar — ishchilar xarajatiga yozilgani. Qolishi kerak = oxirgi sanalgan qoldiq + kelgan − sotilgan − ishchilar olgani. Farq — sanalgan qoldiq bilan (minus — kamomad). ⚠ — eng kam miqdordan kam qolgan.', repBox),
    card('Mahsulotlar', 'Ichimlik va sigaretlar menyudan o‘zi olinadi — menyuga qo‘shilsa, omborda ham paydo bo‘ladi. Qolganini (go‘sht, un, sabzavot…) shu yerda qo‘shing.', syncBox, el('div', { className: 'row' }, btn('+ Mahsulot', () => productDialog())), prodTools, prodBox),
    card('Ta’minotchilar', '', el('div', { className: 'row' }, btn('+ Ta’minotchi', () => supplierDialog())), supTools, supBox));
}
