import { weightBox } from './weight.js';
import { el, api, formatPrice, modsLine } from './common.js';
import { fmtTime } from './bill.js';

// Xodim buyurtma oynasi (ofitsiant va kassa): menyudan taom tanlab stolga, ochiq hisobga yoki saboyga yozish.
// Yuborilgan buyurtma darhol "qabul" bo'ladi (QR va kod kerak emas) va Mison yoqilgan bo'lsa kassaga tushadi.
//   openPos({ title, target: 'tab'|'table'|'saboy', tabId, tableId, takeaway, allowTakeaway, onDone })

let menuCache = null;
// stop-list o'zgarsa — keyingi ochilishda menyu serverdan qayta olinadi
export const dropMenuCache = () => {
  menuCache = null;
};
async function loadMenu() {
  if (menuCache && Date.now() - menuCache.at < 60_000) return menuCache.data;
  // xodim menyusi: "faqat zalda" taomlar (spirtli ichimlik, sigaret) ham bor
  const data = await api('/api/staff/menu');
  menuCache = { data, at: Date.now() };
  return data;
}

const kg = (q) => `${String(Math.round(q * 1000) / 1000).replace('.', ',')} kg`;
const lineKey = (l) => `${l.id}|${(l.mods || []).map((m) => `${m.id}:${m.qty}`).sort().join(',')}`;

// Kg bilan sotiladigan taom avval 1 kg bo'lib yoziladi (eng kami 1 kg dan ko'p bo'lsa — eng kami), tortilgandan keyin to'g'rilanadi
const oneKg = (item) => {
  const { min = 0.1, step = 0.1 } = item.byWeight || {};
  return Math.max(min, Math.round(Math.round(1 / step) * step * 1000) / 1000);
};

// Qo'shimchalar va og'irlik tanlash
function chooseOptions(item) {
  return new Promise((resolve) => {
    const groups = item.options || [];
    const picked = new Map(); // mod id → qty
    for (const g of groups) for (const m of g.items) if (m.def > 0 && !m.off) picked.set(m.id, m.def);
    const dlg = el('dialog', { className: 'pos-opts' });
    const err = el('p', { className: 'form-error', hidden: true });
    // tanlangan qo'shimchalar bilan 1 kg narxi (summa bilan yozilganda og'irlik shundan hisoblanadi)
    const modItems = groups.flatMap((g) => g.items);
    const extraOf = () => [...picked].reduce((sum, [id, q]) => {
      const it = modItems.find((x) => x.id === id);
      return sum + (it?.incl ? Math.max(0, q - (it.def || 0)) : q) * (it?.price || 0);
    }, 0);
    const all = Boolean(item.byWeight?.all); // "hamma mahsulot" rejimi — dona taom: Butun / Gramm / So'm
    const weight = item.byWeight ? weightBox({ value: oneKg(item), priceOf: () => item.price + extraOf(), onEnter: () => add.click(), whole: all, max: all ? 999 : 50 }) : null;
    const groupNode = (g) => {
      const single = g.max === 1;
      const box = el('div', { className: 'pos-chips' });
      const paint = () => box.replaceChildren(...g.items.map((m) => {
        const on = picked.has(m.id);
        return el('button', {
          type: 'button', className: `pos-chip${on ? ' is-on' : ''}`, disabled: Boolean(m.off), ariaPressed: String(on),
          onclick: () => {
            if (single) {
              for (const x of g.items) picked.delete(x.id);
              if (!on) picked.set(m.id, 1);
            } else if (on) picked.delete(m.id);
            else {
              const count = g.items.filter((x) => picked.has(x.id)).length;
              if (g.max && count >= g.max) return;
              picked.set(m.id, 1);
            }
            paint();
            weight?.refresh();
          },
        }, m.name, m.price ? el('small', { textContent: ` +${formatPrice(m.price)}` }) : '', m.off ? el('small', { textContent: ' · tugagan' }) : '');
      }));
      paint();
      return el('fieldset', { className: 'pos-group' },
        el('legend', { textContent: `${g.name}${g.required ? ' *' : ''}${g.max > 1 ? ` (ko‘pi bilan ${g.max})` : ''}` }), box);
    };
    const done = (v) => {
      dlg.close();
      resolve(v);
    };
    const add = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Qo‘shish' });
    add.addEventListener('click', () => {
      for (const g of groups) {
        const n = g.items.filter((m) => picked.has(m.id)).length;
        if (g.required && n < Math.max(1, g.min || 0)) {
          err.textContent = `${g.name} — tanlang.`;
          err.hidden = false;
          return;
        }
      }
      const mods = [...picked].map(([id, qty]) => ({ id, qty }));
      let qty = 1;
      let amount = 0;
      if (weight) {
        const r = weight.get();
        if (r.error || !(r.qty >= item.byWeight.min)) {
          err.textContent = r.error || `Eng kami ${item.byWeight.min} kg (${Math.round(item.byWeight.min * 1000)} g).`;
          err.hidden = false;
          return;
        }
        ({ qty, amount } = r);
      }
      done({ mods, qty, amount });
    });
    dlg.append(
      el('h3', { textContent: item.name }),
      weight ? el('div', { className: 'pos-kg-row' }, el('span', { textContent: all ? `Miqdori · 1 ta — ${formatPrice(item.price)}` : `Og‘irligi · 1 kg — ${formatPrice(item.price)}` }), weight.node) : '',
      ...groups.map(groupNode), err,
      el('div', { className: 'row' }, add, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => done(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}

// Og'irlikni yozish: gramm (350), kg (0,35) yoki summa bilan ("100 000 so'mlik" → og'irligi o'zi hisoblanadi).
// Natija — { qty, amount } (amount — summa bilan yozilganda, aynan shu summa olinadi) yoki null (bekor)
// opts.whole — dona taom ("hamma mahsulot" rejimi): "Butun" soni ham yoziladi; opts.max — eng ko'pi
export function kgDialog(title, value, price = 0, amount = 0, { whole = false, max = 50 } = {}) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { className: 'pos-opts pos-kg-dlg' });
    const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
    const done = (v) => {
      dlg.close();
      resolve(v);
    };
    const ok = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Tayyor' });
    const w = weightBox({ value, amount, price, whole, max, onQuick: (r) => done(r), onEnter: () => ok.click(), onChange: () => { err.hidden = true; } });
    ok.addEventListener('click', () => {
      const r = w.get();
      if (r.error) {
        err.textContent = r.error;
        err.hidden = false;
        return;
      }
      done(r);
    });
    dlg.append(
      el('h3', { textContent: title }),
      w.node, err,
      el('div', { className: 'row pos-kg-actions' }, ok, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => done(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    w.focus();
  });
}

// Oshxonaga izoh: tez tanlanadigan so'zlar + erkin matn. Natija — matn ('' — izoh olib tashlandi) yoki null (bekor)
const ITEM_NOTES = ['Achchiqsiz', 'Tuzsiz', 'Piyozsiz', 'Kam yog‘li', 'Yaxshi pishsin', 'Sousini alohida', 'Muzsiz', 'Iliq'];
const ORDER_NOTES = ['Tezroq', 'Hammasini birga olib keling', 'Avval salatlar', 'Bolalar uchun', 'Mehmonlar kutyapti', 'Keyinroq tayyorlansin'];
function noteDialog({ title, value = '', quick = ITEM_NOTES, max = 120 }) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { className: 'pos-opts pos-note-dlg' });
    const input = el('textarea', { className: 'pos-note-input', rows: 2, maxLength: max, value, placeholder: 'Oshxona uchun izoh…' });
    const has = (w) => input.value.toLowerCase().split(/,\s*/).includes(w.toLowerCase());
    const chips = el('div', { className: 'pos-chips' });
    const paint = () => chips.replaceChildren(...quick.map((w) => el('button', {
      type: 'button', className: `pos-chip${has(w) ? ' is-on' : ''}`, ariaPressed: String(has(w)), textContent: w,
      onclick: () => {
        const parts = input.value.split(/,\s*/).map((x) => x.trim()).filter(Boolean);
        input.value = (has(w) ? parts.filter((x) => x.toLowerCase() !== w.toLowerCase()) : [...parts, w]).join(', ').slice(0, max);
        paint();
      },
    })));
    input.addEventListener('input', paint);
    paint();
    let result = null;
    const done = (v) => {
      result = v;
      dlg.close();
    };
    dlg.append(el('h3', { textContent: title }), chips, input,
      el('div', { className: 'row' },
        el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Saqlash', onclick: () => done(input.value.trim()) }),
        value ? el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Olib tashlash', onclick: () => done('') }) : '',
        el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => done(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(result);
    });
    document.body.append(dlg);
    dlg.showModal();
    setTimeout(() => input.focus(), 30);
  });
}

// Taom rasmi bo'lmasa — nomining bosh harfi bilan rangli joy (iiko plitkalari kabi)
const tint = (name) => {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
};
function itemPic(item) {
  const ph = el('span', { className: 'pos-item-ph', ariaHidden: 'true', textContent: String(item.name || '?').trim().charAt(0).toUpperCase() });
  ph.style.setProperty('--h', tint(item.name));
  if (!item.image) return ph;
  return el('span', { className: 'pos-item-pic' },
    el('img', { src: item.image, alt: '', loading: 'lazy', decoding: 'async', onerror() { this.replaceWith(ph); } }));
}

// onActions — ochiq hisobga yozilayotganda sarlavhadagi "⋮ Amallar" tugmasi (stol №, mehmonlar, ajratish, stop-list…)
// Ofitsiant kompyuter/planshetda (≥900px) — Mison kassasi kabi: chapda chek (yozilganlar, uzuq chiziq, yangilar, klaviatura),
// o'rtada taomlar, o'ngda kategoriyalar (har biri o'zi suriladi), pastda panel. sent — hisobdagi raundlar, meta — chek sarlavhasi.
const kgNum = (q) => String(Math.round(q * 1000) / 1000).replace('.', ',');
const sumText = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export async function openPos({ title, target, tabId = '', tableId = '', takeaway = false, allowTakeaway = false, onDone, onActions = null, sent = [], meta = null } = {}) {
  const wide = document.body.classList.contains('waiter-app') && Boolean(window.matchMedia?.('(min-width: 900px)').matches);
  const dlg = el('dialog', { className: `pos${wide ? ' is-wide' : ''}` });
  let selLine = null; // keng oynada: tanlangan yangi qator (klaviatura shunga ishlaydi)
  const lines = []; // { key, id, name, price, qty, mods, modNames, kg }
  const list = el('div', { className: 'pos-items', role: 'tabpanel' });
  const listHead = el('h3', { className: 'pos-list-head' });
  // chapda kategoriyalar ustuni: kategoriya bosiladi → o'ngda faqat o'sha kategoriya taomlari
  const cats = el('nav', { className: 'pos-cats', role: 'tablist', ariaLabel: 'Kategoriyalar', ariaOrientation: 'vertical' });
  const q = el('input', { type: 'search', className: 'pos-search', placeholder: 'Taom qidirish (hamma kategoriyadan)…', ariaLabel: 'Taom qidirish' });
  const cartList = el('ul', { className: 'pos-cart-list' });
  const totalEl = el('strong', { className: 'pos-total' });
  const countEl = el('span', { className: 'pos-count' });
  let orderNote = '';
  let noteBar = null; // keng oynadagi "Oshxonaga izoh" tugmasi
  const comment = el('button', { type: 'button', className: 'pos-comment-btn' });
  const paintComment = () => {
    comment.replaceChildren(el('b', { textContent: '💬' }), el('span', { textContent: orderNote ? `Oshxonaga: ${orderNote}` : 'Butun buyurtmaga izoh (oshxonaga)' }));
    comment.classList.toggle('is-set', Boolean(orderNote));
    noteBar?.classList.toggle('is-on', Boolean(orderNote));
    if (noteBar) noteBar.title = orderNote ? `Oshxonaga: ${orderNote}` : 'Butun buyurtmaga izoh (oshxonaga)';
  };
  comment.addEventListener('click', async () => {
    const v = await noteDialog({ title: 'Butun buyurtmaga izoh', value: orderNote, quick: ORDER_NOTES, max: 300 });
    if (v === null) return;
    orderNote = v;
    paintComment();
  });
  paintComment();
  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const saboy = el('input', { type: 'checkbox', className: 'switch', checked: takeaway });
  const send = el('button', { type: 'button', className: 'btn btn-pay pos-send', textContent: 'Yuborish' });
  const cart = el('section', { className: 'pos-cart' });
  // Telefonda savat (yozilayotgan buyurtma) pastda — tepaga surib to'liq ko'rsa bo'ladi. Dastagiga bosib ochiladi/yopiladi.
  const grip = el('button', { type: 'button', className: 'pos-cart-grip', ariaExpanded: 'false', ariaLabel: 'Buyurtmani to‘liq ochish' },
    el('span', { className: 'pos-grip-bar', ariaHidden: 'true' }),
    el('span', { className: 'pos-grip-text' }));
  // "hamma mahsulot" rejimidagi butun son (2 ta non) — dona hisoblanadi, kasr (0,35) — bitta qator
  const countOf = () => lines.reduce((s, l) => s + (l.kg && !(l.all && Number.isInteger(l.qty)) ? 1 : l.qty), 0);
  let gripTimer = 0;
  // dastak yozuvi: yopiq — nechta taom va jami summa, ochiq — "Yopish"
  const paintGrip = () => {
    clearTimeout(gripTimer);
    grip.classList.remove('is-note');
    grip.querySelector('.pos-grip-text').textContent = dlg.classList.contains('cart-open') ? 'Yopish ▾'
      : lines.length ? `${countOf()} ta · ${formatPrice(total())} — ochish ▴`
        : document.body.classList.contains('waiter-app') ? 'Buyurtma bo‘sh — taom tanlang' : 'Buyurtmani ochish ▴';
  };
  // ofitsiant telefoni: savat yopiq turganda qo'shilgan taom dastakda qisqa ko'rinadi
  const gripNote = (text) => {
    if (dlg.classList.contains('cart-open') || !document.body.classList.contains('waiter-app')) return;
    grip.querySelector('.pos-grip-text').textContent = text;
    grip.classList.remove('is-note');
    void grip.offsetWidth; // animatsiyani qayta boshlash
    grip.classList.add('is-note');
    clearTimeout(gripTimer);
    gripTimer = setTimeout(paintGrip, 1800);
  };
  const setCartOpen = (open) => {
    dlg.classList.toggle('cart-open', open);
    grip.ariaExpanded = String(open);
    paintGrip();
    if (open) scrollCartEnd();
  };
  grip.addEventListener('click', () => setCartOpen(!dlg.classList.contains('cart-open')));
  // oxirgi qo'shilgan/o'zgargan taom ko'rinib tursin: o'sha qatorni ko'rsatamiz va qisqa yonib qo'yadi
  const scrollCartEnd = (line) => requestAnimationFrame(() => {
    const i = line ? lines.indexOf(line) : lines.length - 1;
    const row = wide ? (i >= 0 ? cartList.querySelectorAll('.pw-line.is-new')[i] : null) : i >= 0 ? cartList.children[i] : null;
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
      row.classList.remove('pos-line-flash');
      void row.offsetWidth; // animatsiyani qayta boshlash
      row.classList.add('pos-line-flash');
    } else cartList.scrollTop = cartList.scrollHeight;
  });
  let active = '';
  let menu = { items: [], categories: [] };
  let catBtns = []; // [{ name, btn }]
  const catOf = (i) => i.category || 'Boshqa';

  const close = () => dlg.close();
  const lineSum = (l) => l.amount || Math.round(l.price * l.qty);
  const total = () => lines.reduce((s, l) => s + lineSum(l), 0);

  function paintCart() {
    if (wide) return paintCheck();
    cartList.replaceChildren(...(lines.length ? lines.map((l) => el('li', { className: `pos-line${l.note ? ' has-note' : ''}${l.taken ? ' is-taken' : ''}` },
      el('div', { className: 'pos-line-main' }, el('strong', { textContent: l.name }), l.modNames ? el('small', { textContent: l.modNames }) : '',
        l.amount ? el('small', { className: 'pos-line-amount', textContent: `${formatPrice(l.amount)}lik` }) : '',
        l.note ? el('em', { className: 'pos-line-note', textContent: `💬 ${l.note}` }) : '',
        l.taken ? el('em', { className: 'pos-line-taken', textContent: '✓ Olindi — oshxona qayta tayyorlamaydi' }) : ''),
      el('div', { className: 'pos-line-btns' },
        el('button', { type: 'button', className: `pos-note-btn${l.note ? ' is-on' : ''}`, ariaLabel: `${l.name} — oshxonaga izoh`, title: 'Oshxonaga izoh', textContent: l.note ? '✎ Izohni o‘zgartirish' : '✎ Izoh', onclick: async () => {
          const v = await noteDialog({ title: `${l.name} — oshxonaga izoh`, value: l.note || '' });
          if (v === null) return;
          l.note = v;
          paintCart();
        } }),
        // "Olindi": taom oldin olib ketilgan (chek chiqmasdan) — oshxona chekida "OLINDI", qayta tayyorlanmaydi
        el('button', { type: 'button', className: `pos-taken-btn${l.taken ? ' is-on' : ''}`, ariaPressed: String(Boolean(l.taken)), ariaLabel: `${l.name} — olindi (oshxona qayta tayyorlamaydi)`, title: 'Taom oldin olingan — oshxona qayta tayyorlamaydi', textContent: '✓ Olindi', onclick: () => {
          l.taken = !l.taken;
          paintCart();
        } })),
      l.kg
        ? el('div', { className: 'pos-qty pos-qty-kgbox' },
          el('button', { type: 'button', ariaLabel: 'Kamaytirish', textContent: '−', onclick: () => {
            l.amount = 0;
            const q = Math.round((l.qty - l.step) * 1000) / 1000;
            if (l.all && q <= 0) lines.splice(lines.indexOf(l), 1); // dona taom: 1 dan kamaytirilsa — olib tashlanadi
            else l.qty = Math.max(l.min || l.step, q);
            paintCart();
          } }),
          el('button', { type: 'button', className: 'pos-qty-kg', ariaLabel: `${l.name} — ${l.noUnit ? 'miqdorini' : 'og‘irligini'} yozish`, title: l.noUnit ? 'Miqdorini yozish' : 'Og‘irligini yozish', textContent: l.noUnit ? kgNum(l.qty) : kg(l.qty), onclick: async () => {
            const v = await kgDialog(l.name, l.qty, l.price, l.amount || 0, { whole: l.all, max: l.all ? 999 : 50 });
            if (v === null) return;
            l.qty = v.qty;
            l.amount = v.amount || 0;
            paintCart();
            scrollCartEnd(l);
          } }),
          el('button', { type: 'button', ariaLabel: 'Ko‘paytirish', textContent: '+', onclick: () => { l.amount = 0; l.qty = Math.min(l.all ? 999 : 50, Math.round((l.qty + l.step) * 1000) / 1000); paintCart(); } }))
        : el('div', { className: 'pos-qty' },
          el('button', { type: 'button', ariaLabel: 'Kamaytirish', textContent: '−', onclick: () => { l.qty -= 1; if (l.qty <= 0) lines.splice(lines.indexOf(l), 1); paintCart(); } }),
          // sonini bosish — klaviatura bilan yozish (12, 20 …)
          el('button', { type: 'button', className: 'pos-qty-n', ariaLabel: `${l.name} — sonini yozish`, title: 'Sonini yozish', textContent: l.qty, onclick: async () => {
            const n = await countDialog({ title: l.name, value: l.qty });
            if (!n) return;
            l.qty = n;
            paintCart();
          } }),
          el('button', { type: 'button', ariaLabel: 'Ko‘paytirish', textContent: '+', onclick: () => { l.qty = Math.min(50, l.qty + 1); paintCart(); } })),
      el('span', { className: 'pos-line-sum', textContent: formatPrice(lineSum(l)) }),
      el('button', { type: 'button', className: 'pos-x', ariaLabel: 'Olib tashlash', textContent: '×', onclick: () => { lines.splice(lines.indexOf(l), 1); paintCart(); } })))
      : [el('li', { className: 'pos-empty', textContent: 'Taom tanlang — chapdan bosing.' })]));
    const n = countOf();
    countEl.textContent = n ? `${n} ta` : '';
    totalEl.textContent = formatPrice(total());
    send.disabled = !lines.length;
    send.textContent = lines.length ? `Yuborish · ${formatPrice(total())}` : 'Yuborish';
    cart.classList.toggle('has-items', lines.length > 0);
    paintGrip();
  }

  /* — keng oyna: chek (chapda) — */
  const sentRows = sent.filter((o) => o.status === 'qabul' || o.status === 'yangi');
  const sentSum = meta?.total ?? sentRows.reduce((s, o) => s + o.items.reduce((s2, i) => s2 + (i.sum || 0), 0), 0);
  const sums = el('dl', { className: 'pw-sums' });
  const keys = el('div', { className: 'pw-keys', role: 'toolbar', ariaLabel: 'Tanlangan qator' });
  const sabBtn = el('button', { type: 'button', className: 'pw-ico', textContent: '↗', title: 'Saboy — yangi taomlar olib ketiladi', ariaLabel: 'Saboy', hidden: !allowTakeaway,
    onclick: () => { saboy.checked = !saboy.checked; paintCheck(); } });
  const pwLine = ({ q, name, sub = [], sum, time = '', cls = '' }) => [el('span', { className: 'pw-q', textContent: q }),
    el('span', { className: 'pw-n' }, el('span', { textContent: name }), ...sub.filter(Boolean).map((t) => (t instanceof Node ? t : el('small', { textContent: t })))),
    el('span', { className: 'pw-s' }, el('b', { textContent: sumText(sum) }), time ? el('small', { textContent: time }) : '')];
  function paintCheck() {
    if (selLine && !lines.includes(selLine)) selLine = null;
    const rows = [];
    for (const o of sentRows) {
      for (const i of o.items) {
        rows.push(el('li', { className: `pw-line is-sent${o.status === 'yangi' ? ' is-wait' : ''}` }, ...pwLine({
          q: kgNum(i.qty), name: i.name, sum: i.sum || 0, time: fmtTime(o.createdAt),
          sub: [i.unit === 'kg' && !i.noUnit ? 'kg' : '', modsLine(i.mods), i.note ? el('small', { className: 'line-note', textContent: `💬 ${i.note}` }) : '', i.taken ? el('small', { className: 'line-taken', textContent: '✓ olindi' }) : '', o.status === 'yangi' ? 'tasdiqlanmagan' : '', o.takeaway ? '🥡 saboy' : ''],
        })));
      }
    }
    if (rows.length && lines.length) rows.push(el('li', { className: 'pw-cut', ariaHidden: 'true' }));
    for (const l of lines) {
      const on = l === selLine;
      rows.push(el('li', {}, el('button', { type: 'button', className: `pw-line is-new${on ? ' is-sel' : ''}`, ariaPressed: String(on), onclick: () => { selLine = on ? null : l; paintCheck(); } },
        ...pwLine({ q: kgNum(l.qty), name: l.name, sum: lineSum(l), time: 'yangi',
          sub: [l.kg && !l.noUnit ? 'kg' : '', l.modNames, l.amount ? `${formatPrice(l.amount)}lik` : '', l.note ? el('small', { className: 'line-note', textContent: `💬 ${l.note}` }) : '', l.taken ? el('small', { className: 'line-taken', textContent: '✓ olindi' }) : '', saboy.checked ? '🥡 saboy' : ''] }))));
    }
    if (!rows.length) rows.push(el('li', { className: 'pos-empty', textContent: 'Chek bo‘sh — o‘ngdan taom tanlang.' }));
    cartList.replaceChildren(...rows);
    cartList.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' });
    const n = countOf();
    const row = (k, v, cls = '') => el('div', { className: cls }, el('dt', { textContent: k }), el('dd', { textContent: v }));
    sums.replaceChildren(
      sentRows.length ? row('Hisobda', sumText(sentSum)) : '',
      row(n ? `Yangi · ${n} ta` : 'Yangi', lines.length ? `+${sumText(total())}` : '0', 'is-new'),
      row('Jami', sumText(sentSum + total()), 'pw-total'));
    const l = selLine;
    const key = (txt, label, onclick, cls = '') => el('button', { type: 'button', className: `pw-key${cls ? ` ${cls}` : ''}`, textContent: txt, title: label, ariaLabel: label, disabled: !l, onclick });
    keys.replaceChildren(
      key('123', l?.noUnit ? 'Miqdorini yozish' : l?.kg ? 'Og‘irligini yozish' : 'Sonini yozish', async () => {
        if (l.kg) {
          const v = await kgDialog(l.name, l.qty, l.price, l.amount || 0, { whole: l.all, max: l.all ? 999 : 50 });
          if (!v) return;
          l.qty = v.qty;
          l.amount = v.amount || 0;
        } else {
          const v = await countDialog({ title: l.name, value: l.qty });
          if (!v) return;
          l.qty = v;
        }
        paintCheck();
      }, 'is-num'),
      key('✎', 'Oshxonaga izoh (shu taomga)', async () => {
        const v = await noteDialog({ title: `${l.name} — oshxonaga izoh`, value: l.note || '' });
        if (v === null) return;
        l.note = v;
        paintCheck();
      }),
      key('✓ Olindi', 'Olindi — oshxona qayta tayyorlamaydi (chekda “OLINDI”)', () => {
        l.taken = !l.taken;
        paintCheck();
      }, `is-taken${l?.taken ? ' is-on' : ''}`),
      key('×', 'Olib tashlash', () => {
        lines.splice(lines.indexOf(l), 1);
        paintCheck();
      }, 'is-del'),
      key('+', 'Ko‘paytirish', () => {
        l.amount = 0;
        l.qty = Math.min(l.all ? 999 : 50, Math.round((l.qty + (l.kg ? l.step : 1)) * 1000) / 1000);
        paintCheck();
      }),
      key('−', 'Kamaytirish', () => {
        l.amount = 0;
        l.qty = Math.round((l.qty - (l.kg ? l.step : 1)) * 1000) / 1000;
        if (l.qty <= 0 || l.qty < (l.kg && !l.all ? Math.max(l.min || 0, l.step) : l.kg ? 0.01 : 1)) lines.splice(lines.indexOf(l), 1);
        paintCheck();
      }));
    sabBtn.classList.toggle('is-on', saboy.checked);
    sabBtn.ariaPressed = String(saboy.checked);
    noteBar?.classList.toggle('is-on', Boolean(orderNote));
    send.disabled = !lines.length;
    send.textContent = lines.length ? `Yuborish · ${formatPrice(total())}` : 'Yuborish';
    cart.classList.toggle('has-items', lines.length > 0);
  }

  async function addItem(item) {
    // bitta bosish — 1 dona yoki 1 kg; soni/og'irligi keyin (savatda yoki yuborilgandan keyin) o'zgartiriladi
    let pick = { mods: [], qty: item.byWeight ? oneKg(item) : 1 };
    if (item.options?.length) {
      pick = await chooseOptions(item);
      if (!pick) return;
    }
    const groups = item.options || [];
    const modItems = groups.flatMap((g) => g.items);
    const extra = pick.mods.reduce((s, m) => {
      const it = modItems.find((x) => x.id === m.id);
      const paid = it?.incl ? Math.max(0, m.qty - (it.def || 0)) : m.qty;
      return s + paid * (it?.price || 0);
    }, 0);
    const line = { id: item.id, name: item.name, price: item.price + extra, qty: pick.qty, amount: pick.amount || 0, mods: pick.mods, kg: Boolean(item.byWeight), all: Boolean(item.byWeight?.all), noUnit: Boolean(item.byWeight?.noUnit), min: item.byWeight?.min || 0, step: item.byWeight?.step || 0.1, modNames: pick.mods.map((m) => modItems.find((x) => x.id === m.id)?.name).filter(Boolean).join(', ') };
    line.key = lineKey(line);
    // bir xil taom yana bosilsa — o'sha qatorga qo'shiladi (+1 dona yoki "hamma taom kg" rejimida +1 kg)
    const same = (!line.kg || item.byWeight?.all) && lines.find((l) => l.key === line.key && !l.note && !l.taken);
    if (same) {
      same.qty = Math.min(line.all ? 999 : 50, Math.round((same.qty + (line.kg ? pick.qty : 1)) * 1000) / 1000);
      same.amount = 0;
    }
    else lines.push(line);
    if (wide) selLine = same || line;
    paintCart();
    scrollCartEnd(same || line);
    const now = same || line;
    gripNote(`✓ ${item.name}${now.kg && !now.noUnit ? ` · ${kg(now.qty)}` : now.qty !== 1 ? ` · ${kgNum(now.qty)}${Number.isInteger(now.qty) ? ' ta' : ''}` : ''} — jami ${formatPrice(total())}`);
    navigator.vibrate?.(15);
  }

  function paintMenu() {
    const text = q.value.trim().toLowerCase();
    const shown = text ? menu.items.filter((i) => i.name.toLowerCase().includes(text)) : menu.items.filter((i) => catOf(i) === active);
    listHead.textContent = text ? `Qidiruv · ${shown.length} ta` : active;
    list.replaceChildren(...(shown.length ? shown.map((i) => el('button', {
      type: 'button', className: `pos-item${i.available === false ? ' is-off' : ''}${i.image ? ' has-pic' : ''}`, disabled: i.available === false,
      onclick: () => addItem(i),
    },
    itemPic(i),
    el('span', { className: 'pos-item-name', textContent: i.name }),
    text ? el('span', { className: 'pos-item-cat', textContent: catOf(i) }) : '',
    el('span', { className: 'pos-item-price', textContent: `${wide ? sumText(i.price) : formatPrice(i.price)}${i.byWeight && !i.byWeight.all ? ' /kg' : ''}` }),
    i.available === false ? el('span', { className: 'pos-item-tag', textContent: 'stop' }) : i.options?.length ? el('span', { className: 'pos-item-tag', textContent: '+ tanlov' }) : '')) : [el('p', { className: 'muted', textContent: text ? 'Topilmadi.' : 'Bu kategoriyada taom yo‘q.' })]));
    list.scrollTop = 0;
  }

  // keng oynada kategoriya — rasm (kategoriya rasmi yoki birinchi taom rasmi) va sariq nom
  const catTile = (name) => {
    const img = menu.categoryImages?.[name] || menu.items.find((i) => catOf(i) === name && i.image)?.image || '';
    const pic = el('span', { className: `pos-cat-pic${img ? ' has-pic' : ''}` });
    if (img) pic.append(el('img', { src: img, alt: '', loading: 'lazy', decoding: 'async', onerror() { this.remove(); pic.classList.remove('has-pic'); } }));
    return [pic, el('span', { className: 'pos-cat-name', textContent: name })];
  };
  // Kategoriyalar menyudagi tartibda; bo'sh kategoriyalar ko'rsatilmaydi, ro'yxatda yo'q kategoriyalar oxiriga qo'shiladi.
  function buildCats() {
    const count = new Map();
    for (const i of menu.items) count.set(catOf(i), (count.get(catOf(i)) || 0) + 1);
    const known = (menu.categories || []).filter((c) => count.has(c));
    const names = [...new Set([...known, ...count.keys()])];
    catBtns = names.map((name) => ({
      name,
      btn: el('button', {
        type: 'button', role: 'tab', className: 'pos-cat',
        onclick: () => {
          active = name;
          q.value = '';
          paintCats();
          paintMenu();
        },
      }, ...(wide ? catTile(name) : [menu.categoryImages?.[name] ? el('img', { className: 'pos-cat-img', src: menu.categoryImages[name], alt: '', loading: 'lazy', onerror() { this.remove(); } }) : '',
        el('span', { className: 'pos-cat-name', textContent: name }), el('span', { className: 'pos-cat-n', textContent: count.get(name) })])),
    }));
    cats.replaceChildren(...catBtns.map((c) => c.btn));
    if (!names.includes(active)) active = names[0] || '';
  }

  function paintCats() {
    const searching = Boolean(q.value.trim());
    for (const { name, btn } of catBtns) {
      const on = !searching && name === active;
      btn.classList.toggle('is-on', on);
      btn.ariaSelected = String(on);
      btn.tabIndex = on || (searching && btn === catBtns[0].btn) ? 0 : -1;
      if (on) btn.scrollIntoView({ block: 'nearest' });
    }
  }

  // klaviatura: ↑ ↓ bilan kategoriya almashtirish
  cats.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const btns = catBtns.map((c) => c.btn);
    const i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
    btns[j].focus();
    btns[j].click();
  });
  q.addEventListener('input', () => {
    paintCats();
    paintMenu();
  });
  send.addEventListener('click', async () => {
    if (!lines.length) return;
    send.disabled = true;
    err.hidden = true;
    send.textContent = 'Yuborilmoqda…';
    try {
      const r = await api('/api/staff/orders/new', {
        method: 'POST',
        body: JSON.stringify({ target, tabId, tableId, takeaway: saboy.checked, comment: orderNote, items: lines.map((l) => ({ id: l.id, ...(l.amount ? { amount: l.amount } : { qty: l.qty }), mods: l.mods, ...(l.note ? { note: l.note } : {}), ...(l.taken ? { taken: true } : {}) })) }),
      });
      close();
      onDone?.(r);
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
      paintCart();
    }
  });

  if (wide) {
    // chek sarlavhasi: ofitsiant · vaqt · mehmonlar, ↗ saboy, ⋮ amallar; pastki panel: ‹ · oshxonaga izoh · chekka izoh · Yuborish
    cart.classList.add('pw-check');
    const barBtn = (icon, label, onclick, cls = '') => el('button', { type: 'button', className: `pos-bar-btn${cls ? ` ${cls}` : ''}`, title: label, onclick },
      el('b', { textContent: icon, ariaHidden: 'true' }), el('span', { textContent: label }));
    noteBar = barBtn('👨‍🍳', 'Oshxonaga izoh', () => comment.click());
    send.className = 'pos-bar-btn is-send pos-send';
    cart.append(
      el('div', { className: 'pw-check-head' },
        el('span', { className: 'pw-who', textContent: meta?.waiter || '' }),
        meta?.time ? el('span', { textContent: meta.time }) : '',
        meta?.time ? el('span', { title: 'Mehmonlar soni', textContent: `👤 ${meta.guests || 1}` }) : '',
        el('span', { className: 'pw-gap' }),
        sabBtn,
        onActions ? el('button', { type: 'button', className: 'pw-ico is-more', textContent: '⋮', ariaLabel: 'Amallar', title: 'Amallar', onclick: () => onActions({ close }) }) : ''),
      cartList, sums, keys);
    dlg.append(
      el('header', { className: 'pos-head' }, el('h2', { textContent: title }), q,
        el('button', { type: 'button', className: 'pos-close', ariaLabel: 'Yopish', textContent: '×', onclick: close })),
      el('div', { className: 'pos-body' }, cart, el('div', { className: 'pos-main' }, list), cats),
      el('footer', { className: 'pos-bar' },
        barBtn('‹', 'Orqaga', close, 'is-back'),
        noteBar,
        onActions ? barBtn('🧾', 'Chekka izoh', () => onActions({ close, start: 'note' })) : '',
        el('span', { className: 'pos-bar-gap' }), err, send));
  } else {
    cart.append(
      grip,
      el('div', { className: 'pos-cart-head' }, el('h3', {}, 'Buyurtma ', countEl), totalEl),
      cartList,
      allowTakeaway ? el('label', { className: 'toggle pos-saboy' }, saboy, el('span', {}, el('b', { textContent: '🥡 Saboy' }), ' — olib ketadi, xizmat foizi qo‘shilmaydi')) : '',
      comment, err, send);
    dlg.append(
      el('header', { className: 'pos-head' },
        el('h2', { textContent: title }),
        onActions ? el('button', { type: 'button', className: 'pos-actions-btn', ariaLabel: 'Amallar', title: 'Amallar', onclick: () => onActions({ close }) },
          el('b', { textContent: '⋮', ariaHidden: 'true' }), el('span', { textContent: 'Amallar' })) : '',
        el('button', { type: 'button', className: 'pos-close', ariaLabel: 'Yopish', textContent: '×', onclick: close })),
      el('div', { className: 'pos-body' },
        el('section', { className: 'pos-menu' }, q, cats, el('div', { className: 'pos-main' }, listHead, list)),
        cart));
  }
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  paintCart();
  list.replaceChildren(el('p', { className: 'muted', textContent: 'Menyu yuklanmoqda…' }));
  try {
    menu = await loadMenu();
    buildCats();
    paintCats();
    paintMenu();
  } catch (e) {
    list.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
  }
}

/* ───────── raqamli klaviatura (sensorli ekran uchun) ───────── */
export function keypad(input, { onChange = () => {}, thousands = false } = {}) {
  const set = (v) => {
    input.value = v;
    onChange();
  };
  const digits = () => String(input.value).replace(/\D/g, '');
  const press = (k) => {
    const cur = input.dataset.fresh === '1' ? '' : digits(); // birinchi bosish — eski qiymat o'rniga
    input.dataset.fresh = '0';
    if (k === '⌫') return set(cur.slice(0, -1));
    if (k === 'C') return set('');
    const next = `${cur}${k}`.replace(/^0+(?=\d)/, '').slice(0, 10);
    set(next);
  };
  input.dataset.fresh = '1';
  input.addEventListener('input', () => { input.dataset.fresh = '0'; });
  const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', thousands ? '000' : 'C', '0', '⌫'];
  return el('div', { className: 'kp-keypad', role: 'group', ariaLabel: 'Raqamlar' }, keys.map((k) => el('button', {
    type: 'button', className: `kp-key${k === '⌫' || k === 'C' ? ' is-fn' : ''}`, textContent: k, ariaLabel: k === '⌫' ? 'O‘chirish' : k,
    onmousedown: (e) => e.preventDefault(), onclick: () => press(k),
  })));
}
// Sonini yozish (dona): klaviatura bilan
export function countDialog({ title, value = 1, max = 50 }) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { className: 'pay-dialog kp-count-dlg' });
    // sensorli ekranda telefon klaviaturasi chiqmaydi — pastda o'z klaviaturasi bor
    const input = el('input', { type: 'text', inputMode: window.matchMedia?.('(pointer: coarse)').matches ? 'none' : 'numeric', className: 'pay-received', value: String(value), ariaLabel: 'Soni' });
    const err = el('p', { className: 'form-error', hidden: true });
    let result = null;
    const ok = el('button', { type: 'button', className: 'btn btn-pay btn-wide', textContent: 'Tayyor' });
    ok.addEventListener('click', () => {
      const n = Math.round(Number(input.value.replace(/\D/g, '')));
      if (!(n >= 1 && n <= max)) {
        err.textContent = `1 dan ${max} gacha yozing.`;
        err.hidden = false;
        return;
      }
      result = n;
      dlg.close();
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
    dlg.append(el('h2', { textContent: title }), el('label', { className: 'pay-row' }, el('span', { textContent: 'Soni' }), input), keypad(input), err,
      el('div', { className: 'row' }, ok, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => dlg.close() })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(result);
    });
    document.body.append(dlg);
    dlg.showModal();
    input.select();
  });
}

// Kassa (kassapos.js) ham shu yordamchilardan foydalanadi
export { loadMenu, chooseOptions, noteDialog, ORDER_NOTES, oneKg, lineKey };
