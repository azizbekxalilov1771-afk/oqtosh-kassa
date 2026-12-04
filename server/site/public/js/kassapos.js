import { el, api, formatPrice } from './common.js';
import { loadMenu, chooseOptions, oneKg, lineKey } from './posorder.js';

// Kassa — hisob ekrani uchun menyu (o'ngda kategoriyalar va rangli taom plitkalari) va tavsiyalar (o'rtada).
// Bosilgan taom darhol chekka "yangi" qator bo'lib tushadi; "Oshxonaga yuborish" bosilganda buyurtma bo'ladi.
// Yuborilmagan qatorlar har bir stol uchun alohida saqlanadi — boshqa stolga o'tib qaytsa ham yo'qolmaydi.

const DRAFTS = new Map(); // tabId → [{ key, id, name, price, qty, mods, modNames, kg, step, min, note, amount, cat }]
export const draftOf = (tabId) => {
  if (!DRAFTS.has(tabId)) DRAFTS.set(tabId, []);
  return DRAFTS.get(tabId);
};
export const clearDraft = (tabId) => DRAFTS.set(tabId, []);
export const draftCount = (tabId) => (DRAFTS.get(tabId) || []).reduce((s, l) => s + (l.kg && !(l.kgAll && Number.isInteger(l.qty)) ? 1 : l.qty), 0);
export const lineSum = (l) => l.amount || Math.round(l.price * l.qty);
export const kgText = (q) => `${String(Math.round(q * 1000) / 1000).replace('.', ',')} kg`;

// Taom → chek qatori (qo'shimchalar so'raladi); bekor qilinsa null
export async function lineFor(item) {
  let pick = { mods: [], qty: item.byWeight ? oneKg(item) : 1 };
  if (item.options?.length) {
    pick = await chooseOptions(item);
    if (!pick) return null;
  }
  const modItems = (item.options || []).flatMap((g) => g.items);
  const extra = pick.mods.reduce((s, m) => {
    const it = modItems.find((x) => x.id === m.id);
    const paid = it?.incl ? Math.max(0, m.qty - (it.def || 0)) : m.qty;
    return s + paid * (it?.price || 0);
  }, 0);
  const line = {
    id: item.id, name: item.name, price: item.price + extra, qty: pick.qty, amount: pick.amount || 0, mods: pick.mods, cat: item.category || '',
    kg: Boolean(item.byWeight), kgAll: Boolean(item.byWeight?.all), noUnit: Boolean(item.byWeight?.noUnit), min: item.byWeight?.min || 0, step: item.byWeight?.step || 0.1,
    modNames: pick.mods.map((m) => modItems.find((x) => x.id === m.id)?.name).filter(Boolean).join(', '),
  };
  line.key = lineKey(line);
  return line;
}
// bir xil taom (izohsiz) — o'sha qatorga qo'shiladi
export function addLine(draft, line) {
  const same = (!line.kg || line.kgAll) && draft.find((l) => l.key === line.key && !l.note && !l.taken);
  if (same) {
    same.qty = Math.min(line.kgAll ? 999 : 50, Math.round((same.qty + (line.kg ? line.qty : 1)) * 1000) / 1000);
    same.amount = 0;
    return same;
  }
  draft.push(line);
  return line;
}
export async function sendDraft(tab, draft, { takeaway = false, comment = '' } = {}) {
  return api('/api/staff/orders/new', {
    method: 'POST',
    body: JSON.stringify({ ...(tab.isNew ? { target: tab.newTarget, tableId: tab.tableId } : { target: 'tab', tabId: tab.id }), takeaway, comment, items: draft.map((l) => ({ id: l.id, ...(l.amount ? { amount: l.amount } : { qty: l.qty }), mods: l.mods, ...(l.note ? { note: l.note } : {}), ...(l.taken ? { taken: true } : {}) })) }),
  });
}

/* ───────── plitkalar: taom — rasm, ko'k narx, yashil nom; kategoriya — rasm, sariq nom ───────── */
function tile(item, onPick) {
  const off = item.available === false;
  const b = el('button', {
    type: 'button', className: `kp-tile${item.image ? ' has-pic' : ''}${off ? ' is-off' : ''}`, disabled: off,
    title: `${item.name} — ${formatPrice(item.price)}${item.byWeight ? ' / kg' : ''}`, onclick: () => onPick(item),
  });
  b.append(el('span', { className: 'kp-tile-pic' }, item.image ? el('img', { src: item.image, alt: '', loading: 'lazy', decoding: 'async', onerror() { this.remove(); b.classList.remove('has-pic'); } }) : ''),
    el('span', { className: 'kp-tile-price', textContent: `${money(item.price)}${item.byWeight && !item.byWeight.all ? '/kg' : ''}` }),
    el('span', { className: 'kp-tile-name', textContent: item.name }),
    off ? el('span', { className: 'kp-tile-tag', textContent: 'stop' }) : item.options?.length ? el('span', { className: 'kp-tile-tag', textContent: '+ tanlov' }) : '');
  return b;
}
const money = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const TOP = '🔥 Ko‘p sotiladi';

/* ───────── menyu: taomlar (o'rtada) va kategoriyalar (o'ngda) — har biri o'zi alohida suriladi ───────── */
const UI = { cat: '', q: '', scroll: 0, catScroll: 0 };
export function menuPanel({ onPick }) {
  const items = el('section', { className: 'kp-items', ariaLabel: 'Taomlar' });
  const cats = el('nav', { className: 'kp-cats', role: 'tablist', ariaLabel: 'Kategoriyalar' });
  const search = el('input', { type: 'search', className: 'kp-search', placeholder: 'Qidirish', ariaLabel: 'Taom qidirish', value: UI.q, autocomplete: 'off' });
  let menu = { items: [], categories: [], categoryImages: {} };
  let top = [];
  const catOf = (i) => i.category || 'Boshqa';
  function paint() {
    const text = UI.q.trim().toLowerCase();
    const count = new Map();
    for (const i of menu.items) count.set(catOf(i), (count.get(catOf(i)) || 0) + 1);
    const names = [...(top.length ? [TOP] : []), ...new Set([...(menu.categories || []).filter((c) => count.has(c)), ...count.keys()])];
    if (!names.includes(UI.cat)) UI.cat = names.find((n) => n !== TOP) || names[0] || '';
    cats.replaceChildren(...names.map((n) => {
      const on = !text && n === UI.cat;
      const img = n === TOP ? '' : menu.categoryImages?.[n] || menu.items.find((i) => catOf(i) === n && i.image)?.image || '';
      const b = el('button', { type: 'button', role: 'tab', className: `kp-cat${on ? ' is-on' : ''}${img ? ' has-pic' : ''}${n === TOP ? ' is-top' : ''}`, ariaSelected: String(on),
        onclick: () => { UI.cat = n; UI.q = ''; search.value = ''; UI.scroll = 0; paint(); } });
      b.append(el('span', { className: 'kp-cat-pic' }, img ? el('img', { src: img, alt: '', loading: 'lazy', decoding: 'async', onerror() { this.remove(); b.classList.remove('has-pic'); } }) : ''),
        el('span', { className: 'kp-cat-name', textContent: n }));
      return b;
    }));
    const shown = text ? menu.items.filter((i) => i.name.toLowerCase().includes(text))
      : UI.cat === TOP ? top : menu.items.filter((i) => catOf(i) === UI.cat);
    items.replaceChildren(...(shown.length ? shown.map((i) => tile(i, onPick)) : [el('p', { className: 'kp-empty', textContent: text ? 'Topilmadi.' : 'Bu kategoriyada taom yo‘q.' })]));
    items.scrollTop = UI.scroll;
    cats.scrollTop = UI.catScroll;
  }
  items.addEventListener('scroll', () => { UI.scroll = items.scrollTop; }, { passive: true });
  cats.addEventListener('scroll', () => { UI.catScroll = cats.scrollTop; }, { passive: true });
  search.addEventListener('input', () => {
    UI.q = search.value;
    UI.scroll = 0;
    paint();
  });
  items.append(el('p', { className: 'kp-empty', textContent: 'Menyu yuklanmoqda…' }));
  const ready = Promise.all([loadMenu(), topItems()]).then(([m, t]) => {
    menu = m;
    const avail = m.items.filter((i) => i.available !== false);
    const byId = new Map(avail.map((i) => [String(i.id), i]));
    const byName = new Map(avail.map((i) => [i.name.toLowerCase(), i]));
    top = t.map((x) => byId.get(String(x.id)) || byName.get(String(x.name).toLowerCase())).filter(Boolean).slice(0, 18);
    paint();
    return m;
  }).catch((e) => {
    items.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    return menu;
  });
  return { items, cats, search, ready, itemById: (id) => menu.items.find((i) => String(i.id) === String(id)) };
}

/* ───────── eng ko'p sotiladigan taomlar ("🔥 Ko'p sotiladi" kategoriyasi) ───────── */
let topCache = null;
const topItems = () => {
  if (!topCache || Date.now() - topCache.at > 10 * 60_000) topCache = { at: Date.now(), p: api('/api/staff/menu/top').then((r) => r.items || []).catch(() => []) };
  return topCache.p;
};

// raqamli klaviatura va son yozish oynasi — posorder.js da (ofitsiant oynasi ham ishlatadi)
export { keypad, countDialog } from './posorder.js';
