import { el, api, formatPrice } from './common.js';

// 🍽 Menyu tahriri (kassada): bo'limlar (qo'shish, nomi, tartib, o'chirish) va taomlar (yangi, narx, stop-list, o'chirish).
// Faqat "Menyuni tahrirlash" ruxsati bor xodimga ochiladi. Rasm admin panelda qo'yiladi — bu yerda bor rasm saqlanib qoladi.
// O'zgarish saytda, ofitsiant va kassa menyusida darhol ko'rinadi.

const ALL = '';
const NEW_CAT = '__new__';
const priceOf = (v) => Math.round(Number(String(v ?? '').replace(/[\s ]/g, '').replace(',', '.')));
const plain = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

function toast(text, bad = false) {
  const t = el('div', { className: `k-toast${bad ? ' is-bad' : ''}`, role: 'status', textContent: `${bad ? '⚠' : '✓'} ${text}` });
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
}

function dialog(title, ...body) {
  const dlg = el('dialog', { className: 'k-dlg me-dlg' },
    el('div', { className: 'k-dlg-head' }, el('h2', { textContent: title }),
      el('button', { type: 'button', className: 'k-dlg-x', ariaLabel: 'Yopish', textContent: '×', onclick: () => dlg.close() })),
    el('div', { className: 'k-dlg-body' }, ...body));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

const field = (label, input, hint = '') => el('label', { className: 'me-field' }, el('span', { textContent: label }), input, hint ? el('small', { className: 'muted', textContent: hint }) : '');
function check(label, checked, hint = '') {
  const input = el('input', { type: 'checkbox', checked: Boolean(checked) });
  return { node: el('label', { className: 'me-check' }, input, el('span', {}, el('b', { textContent: label }), hint ? el('small', { className: 'muted', textContent: hint }) : '')), input };
}

export function mountMenuEdit(root, { back, onChanged = () => {}, gate = () => false } = {}) {
  let data = null;
  let cat = ALL;
  let query = '';
  const view = el('div', { className: 'k-set me-view' });
  root.replaceChildren(view);

  async function load() {
    try {
      data = await api('/api/kassa/menu-edit');
    } catch (e) {
      if (gate(e)) return;
      view.replaceChildren(head(), el('p', { className: 'form-error', textContent: e.message }));
      return;
    }
    if (cat !== ALL && !data.categories.includes(cat)) cat = ALL;
    paint();
  }

  // o'zgarish yuborish: xato bo'lsa — oynada ko'rsatiladi (err berilsa) yoki xabar. select — keyin qaysi bo'lim ochilsin
  async function send(path, options, { err, ok, select } = {}) {
    try {
      const r = await api(path, { ...options, body: options.body ? JSON.stringify(options.body) : undefined });
      if (select) cat = select(r || {});
      onChanged();
      if (ok) toast(typeof ok === 'function' ? ok(r) : ok);
      await load();
      return r || {};
    } catch (e) {
      if (gate(e)) return null;
      if (err) {
        err.textContent = e.message;
        err.hidden = false;
      } else toast(e.message, true);
      return null;
    }
  }

  const head = () => el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: 'Menyu tahriri' }), back);
  const countIn = (c) => data.items.filter((i) => i.category === c).length;

  /* ───────── taom oynasi ───────── */
  function itemDialog(item) {
    const isNew = !item;
    const i = item || { name: '', price: '', category: cat !== ALL ? cat : data.categories[0] || '', available: true };
    const name = el('input', { type: 'text', value: i.name, maxLength: 120, autocomplete: 'off', placeholder: 'Masalan: Lag‘mon' });
    const price = el('input', { type: 'text', inputMode: 'numeric', value: i.price === '' ? '' : plain(i.price), maxLength: 14, autocomplete: 'off', placeholder: '0' });
    price.addEventListener('input', () => {
      const n = priceOf(price.value);
      if (Number.isFinite(n) && price.value.trim()) price.value = plain(n);
    });
    const cats = data.categories;
    const category = el('select', {},
      ...cats.map((c) => el('option', { value: c, textContent: c, selected: c === i.category })),
      el('option', { value: NEW_CAT, textContent: '+ Yangi bo‘lim…', selected: !cats.length }));
    const newCat = el('input', { type: 'text', maxLength: 60, autocomplete: 'off', placeholder: 'Yangi bo‘lim nomi' });
    const newCatBox = field('Yangi bo‘lim nomi', newCat);
    const syncCat = () => (newCatBox.hidden = category.value !== NEW_CAT);
    category.addEventListener('change', () => {
      syncCat();
      if (category.value === NEW_CAT) newCat.focus();
    });
    syncCat();
    const weight = el('input', { type: 'text', value: i.weight || '', maxLength: 30, autocomplete: 'off', placeholder: '350 g yoki 0,5 l' });
    const desc = el('textarea', { rows: 2, maxLength: 300, value: i.description || '', placeholder: 'Tarkibi, qanday tortiladi' });
    const available = check('Sotuvda bor', i.available !== false, 'O‘chirilsa — stop-listda, buyurtma qilib bo‘lmaydi');
    const perKg = check('Narx 1 kg uchun', i.perKg, 'Og‘irlik bo‘yicha sotiladi (shashlik, go‘sht)');
    const staffOnly = check('Faqat zalda', i.staffOnly, 'Saytda, Telegram’da va yetkazishda ko‘rinmaydi (spirtli ichimlik, sigaret)');
    const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
    const save = el('button', { type: 'button', className: 'btn btn-pay me-save', textContent: isNew ? 'Qo‘shish' : 'Saqlash' });
    const dlg = dialog(isNew ? 'Yangi taom' : i.name,
      el('div', { className: 'me-grid' }, field('Nomi', name), field('Narxi, so‘m', price), field('Bo‘lim', category), newCatBox, field('Og‘irligi / hajmi', weight)),
      field('Tarkibi / izoh', desc),
      el('div', { className: 'me-checks' }, available.node, perKg.node, staffOnly.node),
      item?.hasImage ? el('p', { className: 'muted small', textContent: '📷 Rasmi bor — o‘zgarmaydi (rasm admin panelda almashtiriladi).' }) : '',
      item?.options ? el('p', { className: 'muted small', textContent: `Qo‘shimchalar (${item.options} guruh) saqlanib qoladi.` }) : '',
      err,
      el('div', { className: 'me-actions' },
        save,
        el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => dlg.close() }),
        isNew ? '' : el('button', { type: 'button', className: 'btn btn-ghost me-danger', textContent: '🗑 O‘chirish', onclick: async (e) => {
          if (!confirm(`“${i.name}” menyudan o‘chirilsinmi?\nOchiq cheklardagi taomlar o‘zgarmaydi.`)) return;
          e.currentTarget.disabled = true;
          if (await send(`/api/kassa/menu-edit/items/${encodeURIComponent(i.id)}`, { method: 'DELETE' }, { err, ok: `${i.name} o‘chirildi` })) dlg.close();
          else e.currentTarget.disabled = false;
        } })));
    save.addEventListener('click', async () => {
      err.hidden = true;
      const n = priceOf(price.value);
      const cname = category.value === NEW_CAT ? newCat.value.trim() : category.value;
      if (!name.value.trim()) return Object.assign(err, { textContent: 'Taom nomini yozing.', hidden: false }), name.focus();
      if (!Number.isFinite(n) || n < 0 || !price.value.trim()) return Object.assign(err, { textContent: 'Narxni yozing (so‘mda).', hidden: false }), price.focus();
      if (!cname) return Object.assign(err, { textContent: 'Bo‘limni tanlang yoki yangisini yozing.', hidden: false }), newCat.focus();
      save.disabled = true;
      save.textContent = 'Saqlanmoqda…';
      const r = await send(`/api/kassa/menu-edit/items/${isNew ? 'new' : encodeURIComponent(i.id)}`, {
        method: 'PUT',
        body: { name: name.value.trim(), price: n, category: cname, weight: weight.value.trim(), description: desc.value.trim(), available: available.input.checked, perKg: perKg.input.checked, staffOnly: staffOnly.input.checked },
      }, { err, ok: isNew ? `${name.value.trim()} menyuga qo‘shildi` : 'Saqlandi', select: () => (isNew || cat !== ALL ? cname : ALL) });
      if (r) {
        dlg.close();
      } else {
        save.disabled = false;
        save.textContent = isNew ? 'Qo‘shish' : 'Saqlash';
      }
    });
    setTimeout(() => (isNew ? name : price).focus(), 40);
  }

  /* ───────── bo'lim oynalari ───────── */
  function addCategory() {
    const name = el('input', { type: 'text', maxLength: 60, autocomplete: 'off', placeholder: 'Masalan: Salatlar' });
    const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
    const go = async () => {
      if (!name.value.trim()) return Object.assign(err, { textContent: 'Bo‘lim nomini yozing.', hidden: false });
      const r = await send('/api/kassa/menu-edit/categories', { method: 'PUT', body: { add: name.value.trim() } }, { err, ok: (x) => `“${x.added}” bo‘limi qo‘shildi`, select: (x) => x.added || cat });
      if (r) dlg.close();
    };
    name.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    const dlg = dialog('Yangi bo‘lim', field('Bo‘lim nomi', name), el('p', { className: 'muted small', textContent: 'Bo‘sh bo‘lim saytda ko‘rinmaydi — unga taom qo‘shilgach chiqadi.' }), err,
      el('div', { className: 'me-actions' }, el('button', { type: 'button', className: 'btn btn-pay', textContent: 'Qo‘shish', onclick: go }), el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => dlg.close() })));
    setTimeout(() => name.focus(), 40);
  }

  function renameCategory(c) {
    const name = el('input', { type: 'text', maxLength: 60, value: c, autocomplete: 'off' });
    const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
    const go = async () => {
      const to = name.value.trim();
      if (!to || to === c) return dlg.close();
      const r = await send('/api/kassa/menu-edit/categories', { method: 'PUT', body: { rename: { from: c, to } } }, { err, ok: `Bo‘lim nomi: ${to}`, select: () => to });
      if (r) dlg.close();
    };
    name.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    const dlg = dialog('Bo‘lim nomi', field('Yangi nomi', name), err,
      el('div', { className: 'me-actions' }, el('button', { type: 'button', className: 'btn btn-pay', textContent: 'Saqlash', onclick: go }), el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => dlg.close() })));
    setTimeout(() => name.select(), 40);
  }

  function removeCategory(c) {
    const n = countIn(c);
    const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
    const others = data.categories.filter((x) => x !== c);
    let how = others.length ? 'move' : 'delete';
    const target = el('select', {}, ...others.map((x) => el('option', { value: x, textContent: x })));
    const opt = (value, label, extra) => {
      const r = el('input', { type: 'radio', name: 'me-del', value, checked: how === value });
      r.addEventListener('change', () => {
        how = value;
        target.disabled = how !== 'move';
      });
      return el('label', { className: `me-radio${value === 'delete' ? ' is-danger' : ''}` }, r, el('span', {}, el('b', { textContent: label }), extra || ''));
    };
    const go = async (e) => {
      if (n && how === 'delete' && !confirm(`“${c}” bo‘limi va undagi ${n} ta taom butunlay o‘chirilsinmi?`)) return;
      e.currentTarget.disabled = true;
      const body = { remove: c, ...(n ? (how === 'move' ? { moveTo: target.value } : { withItems: true }) : {}) };
      const r = await send('/api/kassa/menu-edit/categories', { method: 'PUT', body }, {
        err, ok: (x) => (x.moved ? `“${c}” o‘chirildi · ${x.moved} ta taom “${target.value}”ga ko‘chdi` : x.removedItems ? `“${c}” va ${x.removedItems} ta taom o‘chirildi` : `“${c}” o‘chirildi`),
        select: () => (how === 'move' && n ? target.value : ALL),
      });
      if (r) dlg.close();
      else e.currentTarget.disabled = false;
    };
    target.disabled = how !== 'move';
    const dlg = dialog(`“${c}” bo‘limini o‘chirish`,
      n ? el('p', { textContent: `Bo‘limda ${n} ta taom bor. Ular bilan nima qilamiz?` }) : el('p', { textContent: 'Bo‘lim bo‘sh — o‘chirilsinmi?' }),
      n ? el('div', { className: 'me-radios' },
        others.length ? opt('move', 'Taomlarni boshqa bo‘limga ko‘chirish', target) : '',
        opt('delete', `Taomlar bilan birga o‘chirish (${n} ta)`, el('small', { className: 'muted', textContent: 'Ochiq cheklardagi taomlar o‘zgarmaydi.' }))) : '',
      err,
      el('div', { className: 'me-actions' },
        el('button', { type: 'button', className: 'btn me-danger-solid', textContent: '🗑 O‘chirish', onclick: go }),
        el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => dlg.close() })));
  }

  async function moveCategory(c, d) {
    const order = [...data.categories];
    const i = order.indexOf(c);
    const j = i + d;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    await send('/api/kassa/menu-edit/categories', { method: 'PUT', body: { order } });
  }

  async function toggle(i, btn) {
    btn.disabled = true;
    await send(`/api/kassa/menu-edit/items/${encodeURIComponent(i.id)}`, {
      method: 'PUT',
      body: { name: i.name, price: i.price, category: i.category, weight: i.weight, description: i.description, available: !i.available, perKg: i.perKg, staffOnly: i.staffOnly },
    }, { ok: `${i.name} — ${i.available ? 'stop-listga qo‘yildi' : 'sotuvda'}` });
  }

  /* ───────── ekran ───────── */
  function paint() {
    if (!data.own) {
      view.replaceChildren(head(), el('p', { className: 'notice is-warn', textContent: 'Hozir Mison rejimi: menyu Mison dasturida tahrirlanadi. Bu yerdagi tahrir Misonsiz rejimda ishlaydi (admin → Misonsiz ishlash).' }));
      return;
    }
    const search = el('input', { type: 'search', className: 'search-input me-search', placeholder: 'Taom qidirish…', value: query, autocomplete: 'off' });
    search.addEventListener('input', () => {
      query = search.value;
      paintItems();
    });
    const tools = el('div', { className: 'me-tools' }, search,
      el('button', { type: 'button', className: 'btn btn-pay me-add', textContent: '+ Taom qo‘shish', onclick: () => itemDialog(null) }),
      el('button', { type: 'button', className: 'btn btn-ghost', textContent: '+ Bo‘lim', onclick: addCategory }));

    const catBtn = (c, label, count) => el('button', { type: 'button', className: `me-cat${cat === c ? ' is-on' : ''}`, ariaPressed: String(cat === c), onclick: () => {
      cat = c;
      paint();
    } }, el('span', { textContent: label }), el('em', { textContent: String(count) }));
    const cats = el('nav', { className: 'me-cats', ariaLabel: 'Bo‘limlar' },
      catBtn(ALL, 'Barcha taomlar', data.items.length),
      ...data.categories.map((c) => catBtn(c, c, countIn(c))));
    const idx = data.categories.indexOf(cat);
    const catTools = cat === ALL ? '' : el('div', { className: 'me-cat-tools' },
      el('strong', { textContent: cat }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-small', textContent: '✎ Nomi', onclick: () => renameCategory(cat) }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-small', textContent: '↑', title: 'Yuqoriga', ariaLabel: 'Bo‘limni yuqoriga', disabled: idx <= 0, onclick: () => moveCategory(cat, -1) }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-small', textContent: '↓', title: 'Pastga', ariaLabel: 'Bo‘limni pastga', disabled: idx < 0 || idx >= data.categories.length - 1, onclick: () => moveCategory(cat, 1) }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-small me-danger', textContent: '🗑 Bo‘limni o‘chirish', onclick: () => removeCategory(cat) }));

    const list = el('div', { className: 'me-items' });
    function paintItems() {
      const text = query.trim().toLowerCase();
      const rows = data.items.filter((i) => (cat === ALL || i.category === cat) && (!text || i.name.toLowerCase().includes(text)));
      if (!rows.length) {
        list.replaceChildren(el('div', { className: 'k-empty me-empty' },
          el('p', { textContent: text ? 'Topilmadi.' : cat === ALL ? 'Menyu hali bo‘sh.' : 'Bu bo‘limda hali taom yo‘q.' }),
          el('button', { type: 'button', className: 'btn btn-pay', textContent: '+ Taom qo‘shish', onclick: () => itemDialog(null) })));
        return;
      }
      list.replaceChildren(...rows.map((i) => {
        const st = el('button', { type: 'button', className: `me-stock${i.available ? '' : ' is-off'}`, textContent: i.available ? 'Sotuvda' : 'Stop', title: i.available ? 'Bosing — stop-listga qo‘yish' : 'Bosing — sotuvga qaytarish' });
        st.addEventListener('click', () => toggle(i, st));
        return el('div', { className: `me-row${i.available ? '' : ' is-off'}` },
          el('button', { type: 'button', className: 'me-main', onclick: () => itemDialog(i) },
            el('strong', { textContent: i.name }),
            el('span', { className: 'muted small', textContent: [cat === ALL ? i.category : '', i.weight, i.perKg ? '1 kg narxi' : '', i.staffOnly ? 'faqat zalda' : ''].filter(Boolean).join(' · ') || ' ' })),
          el('b', { className: 'me-price', textContent: `${formatPrice(i.price)}${i.perKg ? ' / kg' : ''}` }),
          st,
          el('button', { type: 'button', className: 'btn btn-ghost btn-small me-edit', textContent: '✎', ariaLabel: `${i.name} — tahrirlash`, onclick: () => itemDialog(i) }));
      }));
    }
    paintItems();
    view.replaceChildren(head(), tools, el('div', { className: 'me-body' }, cats, el('section', { className: 'me-list' }, catTools, list)));
  }

  view.replaceChildren(head(), el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  load();
}
