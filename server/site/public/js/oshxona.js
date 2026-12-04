import { $, el, api, applyInfo } from './common.js';
import { mountPinLogin } from './pinlogin.js';
import { offlineScreen } from './offline.js';
import { setPerms, can, homeFor } from './perms.js';
import { alertNew, soundToggle, newItemsWatcher } from './alerts.js';
import { listenPulse, onPulse, withP, nextDelay } from './livepulse.js';

// Oshxona oynasi (oshpaz): #buyurtmalar — qabul qilingan buyurtmalar tayyorlash joylari bo'yicha (Oshxona, Shashlik…),
// har birida taymer: texnik kartadagi vaqt ichida tayyorlanadimi; "✓ Tayyor". #stop — stop-list (taom yoki tugagan
// mahsulot — u bor hamma taom o'zi to'xtaydi). #kartalar — texnik kartalar (tarkib, vaqt, tartib) va shu yerdan stop.

const app = $('#app');
let profile = null;
let siteInfo = {};
const TABS = ['buyurtmalar', 'stop', 'kartalar'];
const board = { active: [], done: [], stations: [], stats: {}, loaded: false, skew: 0 };
const pref = {
  get: (k, d = '') => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
let station = pref.get('kds_station', 'all');
let showDone = false;
const qty = (i) => `${String(Math.round(i.qty * 1000) / 1000).replace('.', ',')}${i.unit === 'kg' && !i.noUnit ? ' kg' : '×'}`;
const mmss = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '');
const now = () => Date.now() + board.skew;
const toast = (text, bad = false) => {
  const t = el('div', { className: `k-toast${bad ? ' is-bad' : ''}`, role: 'status', textContent: `${bad ? '' : '✓ '}${text}` });
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
};
const currentTab = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'buyurtmalar');

/* ───────── Buyurtmalar (KDS) ───────── */
const watch = newItemsWatcher();
let pollTimer = null;
let tickTimer = null;
async function poll({ repaint = true } = {}) {
  clearTimeout(pollTimer);
  try {
    const r = await api(withP('/api/oshxona/board'));
    listenPulse(r.pulse?.url);
    setPerms(r.perms);
    board.skew = Date.parse(r.now) - Date.now();
    const sig = JSON.stringify([r.active.map((t) => [t.key, t.items.map((i) => [i.idx, i.qty, i.ready])]), r.done.map((t) => t.key)]);
    if (sig === board.sig) repaint = false;
    Object.assign(board, { active: r.active, done: r.done, stations: r.stations, stats: r.stats, loaded: true, sig });
    const mine = board.active.filter(inStation);
    watch(mine.map((t) => t.key), (keys) => {
      const t = mine.find((x) => x.key === keys[0]);
      alertNew(keys.length > 1 ? `${keys.length} ta yangi buyurtma` : 'Yangi buyurtma', t ? `${t.where}, ${t.items.length} ta taom` : '');
    });
    paintBadges();
    if (repaint && currentTab() === 'buyurtmalar') renderBoard();
  } catch (e) {
    if (gate(e)) return;
  }
  pollTimer = setTimeout(poll, nextDelay(10_000));
}
onPulse(() => profile && board.loaded && poll());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && profile && board.loaded) poll();
});
const inStation = (t) => station === 'all' || t.station.id === station;

function paintBadges() {
  const n = board.active.filter(inStation).length;
  const b = $('#badge-orders');
  b.hidden = !n;
  b.textContent = String(n);
  document.title = `${n ? `(${n}) ` : ''}Oshxona`;
}

// taymer holati: 70% gacha — yashil, muddatgacha — sariq, o'tib ketsa — qizil
function timing(t) {
  const spent = now() - t.atMs;
  const due = t.dueMin * 60_000;
  return { spent, due, state: spent > due ? 'late' : spent > due * 0.7 ? 'warn' : 'ok', pct: Math.min(100, Math.round((spent / due) * 100)) };
}

function ticketCard(t) {
  const tm = timing(t);
  const ready = t.items.filter((i) => i.ready).length;
  const doneBtn = el('button', { type: 'button', className: 'kds-done', disabled: !can('kitchen.ready') },
    el('b', { textContent: '✓', ariaHidden: 'true' }), el('span', { textContent: 'Tayyor' }));
  doneBtn.addEventListener('click', async () => {
    doneBtn.disabled = true;
    try {
      await api(`/api/oshxona/orders/${t.orderId}/done`, { method: 'POST', body: JSON.stringify({ station: t.station.id }) });
      const late = timing(t).state === 'late';
      toast(`#${t.number} tayyor${late ? ' (kechikdi)' : ''}`);
      board.active = board.active.filter((x) => x.key !== t.key);
      renderBoard();
      poll({ repaint: true });
    } catch (e) {
      doneBtn.disabled = false;
      if (!gate(e)) toast(e.message, true);
    }
  });
  const items = t.items.map((i) => {
    const li = el('li', { className: `kds-item${i.ready ? ' is-ready' : ''}`, tabIndex: 0, role: 'button', ariaPressed: String(i.ready) },
      el('span', { className: 'kds-q', textContent: qty(i) }),
      el('span', { className: 'kds-n' }, i.name,
        i.mods.length ? el('small', { textContent: i.mods.join(', ') }) : '',
        i.comment ? el('em', { textContent: `✎ ${i.comment}` }) : '',
        i.taken ? el('b', { className: 'kds-taken', textContent: '✓ OLINDI — tayyorlamang' }) : ''));
    const toggle = async () => {
      if (!can('kitchen.ready')) return;
      i.ready = !i.ready;
      li.classList.toggle('is-ready', i.ready);
      li.ariaPressed = String(i.ready);
      api(`/api/oshxona/orders/${t.orderId}/tick`, { method: 'POST', body: JSON.stringify({ idx: i.idx, on: i.ready }) }).catch(() => {});
    };
    li.addEventListener('click', toggle);
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    return li;
  });
  return el('article', { className: `kds-card is-${tm.state}`, id: `t-${t.key.replace(':', '-')}` },
    el('header', { className: 'kds-head' },
      el('strong', { className: 'kds-no', textContent: `#${t.number}` }),
      el('span', { className: 'kds-where' }, t.where, el('small', { textContent: [t.waiterName, hhmm(t.at)].filter(Boolean).join(' · ') })),
      station === 'all' && board.stations.length > 1 ? el('span', { className: 'kds-station', textContent: t.station.name }) : ''),
    el('div', { className: 'kds-timer' },
      el('span', { className: 'kds-clock', textContent: mmss(tm.spent) }),
      el('span', { className: 'kds-due', textContent: tm.state === 'late' ? `+${mmss(tm.spent - tm.due)} kechikdi` : `/ ${t.dueMin} daq` }),
      el('i', { className: 'kds-bar', style: `--p:${tm.pct}%` })),
    t.comment ? el('p', { className: 'kds-note', textContent: `✎ ${t.comment}` }) : '',
    el('ul', { className: 'kds-items' }, items),
    el('footer', { className: 'kds-foot' }, ready ? el('small', { textContent: `${ready}/${t.items.length} tayyor` }) : '', doneBtn));
}

function renderBoard() {
  if (currentTab() !== 'buyurtmalar') return;
  clearInterval(tickTimer);
  const list = board.active.filter(inStation);
  const count = (id) => board.active.filter((t) => id === 'all' || t.station.id === id).length;
  const chip = (id, name) => el('button', { type: 'button', className: `kds-chip${station === id ? ' is-on' : ''}`, ariaPressed: String(station === id), onclick: () => {
    station = id;
    pref.set('kds_station', id);
    paintBadges();
    renderBoard();
  } }, name, el('b', { textContent: String(count(id)) }));
  const s = board.stats || {};
  const doneList = board.done.filter(inStation);
  app.replaceChildren(el('div', { className: 'kds' },
    el('div', { className: 'kds-top' },
      el('div', { className: 'kds-chips', role: 'group', ariaLabel: 'Tayyorlash joyi' },
        chip('all', 'Hammasi'), ...(board.stations.length > 1 ? board.stations.map((x) => chip(x.id, x.name)) : [])),
      el('p', { className: 'kds-stats' },
        el('span', {}, el('b', { textContent: String(s.done || 0) }), ' tayyor'),
        el('span', { className: s.done && s.onTime / s.done < 0.8 ? 'is-bad' : '' }, el('b', { textContent: s.done ? `${Math.round((s.onTime / s.done) * 100)}%` : '—' }), ' vaqtida'),
        el('span', {}, el('b', { textContent: s.avgMin ? `${s.avgMin} daq` : '—' }), ' o‘rtacha'))),
    list.length
      ? el('div', { className: 'kds-grid' }, list.map(ticketCard))
      : el('div', { className: 'kds-empty' }, el('b', { textContent: '🍳' }), el('p', { textContent: board.loaded ? 'Hozircha buyurtma yo‘q. Yangisi kelsa — ovoz chiqadi.' : 'Yuklanmoqda…' })),
    el('section', { className: 'kds-donewrap' },
      el('button', { type: 'button', className: 'kds-donetoggle', ariaExpanded: String(showDone), onclick: () => { showDone = !showDone; renderBoard(); } },
        `${showDone ? '▾' : '▸'} Tayyor bo‘lganlar · ${doneList.length}`),
      showDone ? el('ul', { className: 'kds-donelist' }, doneList.map((t) => el('li', { className: t.done.late ? 'is-late' : '' },
        el('b', { textContent: `#${t.number}` }), el('span', { textContent: `${t.where} · ${t.station.name}` }),
        el('span', { className: 'kds-took', textContent: `${t.done.minutes} daq${t.done.late ? ' · kechikdi' : ''} · ${hhmm(t.done.at)}` }),
        can('kitchen.ready') ? el('button', { type: 'button', className: 'btn-link', textContent: '↩ Qaytarish', onclick: async (e) => {
          e.currentTarget.disabled = true;
          await api(`/api/oshxona/orders/${t.orderId}/done`, { method: 'POST', body: JSON.stringify({ station: t.station.id, undo: true }) }).catch((x) => toast(x.message, true));
          poll();
        } }) : ''))) : '')));
  // taymerlar har soniyada (serverga so'rovsiz)
  tickTimer = setInterval(() => {
    if (currentTab() !== 'buyurtmalar') return clearInterval(tickTimer);
    for (const t of list) {
      const card = document.getElementById(`t-${t.key.replace(':', '-')}`);
      if (!card) continue;
      const tm = timing(t);
      card.className = `kds-card is-${tm.state}`;
      card.querySelector('.kds-clock').textContent = mmss(tm.spent);
      card.querySelector('.kds-due').textContent = tm.state === 'late' ? `+${mmss(tm.spent - tm.due)} kechikdi` : `/ ${t.dueMin} daq`;
      card.querySelector('.kds-bar').style.setProperty('--p', `${tm.pct}%`);
    }
  }, 1000);
}

/* ───────── Stop-list ───────── */
const stopState = { q: '', seg: 'taom' };
let stopData = null;
async function renderStop() {
  clearInterval(tickTimer);
  app.replaceChildren(el('p', { className: 'muted kds-pad', textContent: 'Yuklanmoqda…' }));
  try {
    stopData = await api('/api/oshxona/stop');
  } catch (e) {
    if (gate(e)) return;
    return app.replaceChildren(el('p', { className: 'form-error kds-pad', textContent: e.message }));
  }
  paintStop();
}
// texnik kartalardagi mahsulotlar: { key, name, dishes: [nomlar], out }
function productsOf(d) {
  const names = new Map(d.items.map((i) => [i.id, i.name]));
  const map = new Map();
  for (const c of d.cards) {
    for (const l of c.lines) {
      const key = l.productId || `n:${l.name.trim().toLowerCase().replace(/[‘’ʻʼ`']/g, '').replace(/\s+/g, ' ')}`;
      const p = map.get(key) || { key, name: l.name, dishes: [] };
      if (names.has(c.itemId) && !p.dishes.includes(names.get(c.itemId))) p.dishes.push(names.get(c.itemId));
      map.set(key, p);
    }
  }
  return [...map.values()].map((p) => ({ ...p, out: Boolean(d.stop.products[p.key]) })).sort((a, b) => Number(b.out) - Number(a.out) || a.name.localeCompare(b.name, 'ru'));
}
const fold = (v) => String(v || '').toLowerCase().replace(/[‘’ʻʼ`']/g, '');
async function setStop(body, btn) {
  btn.disabled = true;
  try {
    const r = await api('/api/oshxona/stop', { method: 'POST', body: JSON.stringify(body) });
    if (r.mison && body.stopped) toast('Stopga qo‘yildi. Mison kassasida ham stop qo‘ying.');
    else toast(body.stopped ? 'Stopga qo‘yildi' : 'Stopdan olindi');
    stopData = await api('/api/oshxona/stop');
    paintStop();
    paintStopBadge();
  } catch (e) {
    btn.disabled = false;
    if (!gate(e)) toast(e.message, true);
  }
}
function paintStopBadge() {
  if (!stopData) return;
  const n = stopData.items.filter((i) => !i.available).length;
  const b = $('#badge-stop');
  b.hidden = !n;
  b.textContent = String(n);
}
function paintStop() {
  const d = stopData;
  paintStopBadge();
  const search = el('input', { type: 'search', className: 'kds-search', placeholder: 'Qidirish…', value: stopState.q, ariaLabel: 'Qidirish' });
  const body = el('div', { className: 'kds-stoplist' });
  const seg = (k, label, n) => el('button', { type: 'button', className: stopState.seg === k ? 'is-on' : '', ariaPressed: String(stopState.seg === k), onclick: () => { stopState.seg = k; paintStop(); } }, label, n ? el('b', { textContent: String(n) }) : '');
  const products = productsOf(d);
  const fill = () => {
    const q = fold(stopState.q);
    if (stopState.seg === 'taom') {
      const items = d.items.filter((i) => !q || fold(`${i.name} ${i.category}`).includes(q))
        .sort((a, b) => Number(a.available) - Number(b.available) || a.category.localeCompare(b.category, 'ru') || a.name.localeCompare(b.name, 'ru'));
      body.replaceChildren(...(items.length ? items.map((i) => {
        const byProduct = i.kitchenStop?.product;
        const b = el('button', { type: 'button', className: `kds-stopbtn${i.available ? '' : ' is-off'}`, disabled: !can('menu.stop') || Boolean(byProduct),
          textContent: i.available ? '⛔ Stop' : byProduct ? 'mahsulot tugagan' : '✓ Qaytarish' });
        b.addEventListener('click', () => setStop({ id: i.id, stopped: i.available }, b));
        return el('div', { className: `kds-row${i.available ? '' : ' is-off'}` },
          el('span', { className: 'kds-row-main' }, el('b', { textContent: i.name }),
            el('small', { textContent: [i.category, !i.available ? (byProduct ? `${byProduct} tugagan` : i.kitchenStop?.by ? `to‘xtatdi: ${i.kitchenStop.by}` : 'stop-listda') : ''].filter(Boolean).join(' · ') })),
          b);
      }) : [el('p', { className: 'muted', textContent: 'Topilmadi.' })]));
    } else {
      const list = products.filter((p) => !q || fold(`${p.name} ${p.dishes.join(' ')}`).includes(q));
      body.replaceChildren(...(list.length ? list.map((p) => {
        const b = el('button', { type: 'button', className: `kds-stopbtn${p.out ? ' is-off' : ''}`, disabled: !can('menu.stop'), textContent: p.out ? '✓ Keldi' : '⛔ Tugadi' });
        b.addEventListener('click', () => {
          if (!p.out && !confirm(`“${p.name}” tugadimi? ${p.dishes.length} ta taom stopga tushadi:\n${p.dishes.join(', ')}`)) return;
          setStop({ product: p.key, name: p.name, stopped: !p.out }, b);
        });
        return el('div', { className: `kds-row${p.out ? ' is-off' : ''}` },
          el('span', { className: 'kds-row-main' }, el('b', { textContent: p.name }), el('small', { textContent: `${p.dishes.length} ta taomda: ${p.dishes.slice(0, 6).join(', ')}${p.dishes.length > 6 ? '…' : ''}` })),
          b);
      }) : [el('p', { className: 'muted', textContent: d.cards.length ? 'Topilmadi.' : 'Texnik kartalar hali yozilmagan — mahsulot bo‘yicha stop texnik karta bo‘lgan taomlarda ishlaydi.' })]));
    }
  };
  search.addEventListener('input', () => {
    stopState.q = search.value;
    fill();
  });
  const stopped = d.items.filter((i) => !i.available).length;
  app.replaceChildren(el('div', { className: 'kds-pane' },
    el('div', { className: 'kds-pane-head' },
      el('div', { className: 'kds-seg', role: 'group' }, seg('taom', 'Taomlar', stopped), seg('mahsulot', 'Mahsulotlar', products.filter((p) => p.out).length)),
      search),
    d.mison ? el('p', { className: 'notice kds-notice', textContent: 'Mison rejimi: bu yerdagi stop sayt, ofitsiant va kassada ishlaydi. Mison kassasida ham stop qo‘ying.' }) : '',
    body));
  fill();
}

/* ───────── Texnik kartalar ───────── */
let cardsData = null;
const cardsState = { q: '' };
async function renderCards() {
  clearInterval(tickTimer);
  app.replaceChildren(el('p', { className: 'muted kds-pad', textContent: 'Yuklanmoqda…' }));
  try {
    cardsData = await api('/api/oshxona/techcards');
  } catch (e) {
    if (gate(e)) return;
    return app.replaceChildren(el('p', { className: 'form-error kds-pad', textContent: e.message }));
  }
  paintCards();
}
const fmtQ = (n, u) => `${String(n).replace('.', ',')} ${u}`;
function paintCards() {
  const d = cardsData;
  const byId = new Map(d.cards.map((c) => [c.itemId, c]));
  const search = el('input', { type: 'search', className: 'kds-search', placeholder: 'Taomni qidirish…', value: cardsState.q, ariaLabel: 'Qidirish' });
  const grid = el('div', { className: 'kds-cards' });
  const fill = () => {
    const q = fold(cardsState.q);
    const items = d.items.filter((i) => !q || fold(`${i.name} ${i.category}`).includes(q))
      .sort((a, b) => Number(byId.has(b.id)) - Number(byId.has(a.id)) || a.category.localeCompare(b.category, 'ru') || a.name.localeCompare(b.name, 'ru'));
    grid.replaceChildren(...items.map((i) => {
      const c = byId.get(i.id);
      return el('button', { type: 'button', className: `kds-tc${c ? '' : ' is-empty'}${i.available ? '' : ' is-off'}`, onclick: () => cardDialog(i, c) },
        el('b', { textContent: i.name }),
        el('small', { textContent: c ? `${c.lines.length} ta mahsulot · ${c.timeMin || 15} daq${c.yieldG ? ` · ${c.yieldG} g` : ''}` : 'karta yo‘q' }),
        i.available ? '' : el('span', { className: 'kds-tc-stop', textContent: 'STOP' }));
    }));
  };
  search.addEventListener('input', () => {
    cardsState.q = search.value;
    fill();
  });
  app.replaceChildren(el('div', { className: 'kds-pane' },
    el('div', { className: 'kds-pane-head' }, el('h1', { textContent: 'Texnik kartalar' }), search),
    grid));
  fill();
}

function cardDialog(item, card, editing = false) {
  const dlg = el('dialog', { className: 'kds-dlg' });
  const close = () => dlg.close();
  dlg.addEventListener('close', () => dlg.remove());
  const stopBtn = el('button', { type: 'button', className: `btn ${item.available ? 'btn-danger' : 'btn-primary'}`, disabled: !can('menu.stop'), textContent: item.available ? '⛔ Stopga qo‘yish' : '✓ Stopdan olish' });
  stopBtn.addEventListener('click', async () => {
    stopBtn.disabled = true;
    try {
      await api('/api/oshxona/stop', { method: 'POST', body: JSON.stringify({ id: item.id, stopped: item.available }) });
      toast(item.available ? `${item.name} — stopga qo‘yildi` : `${item.name} — stopdan olindi`);
      close();
      renderCards();
    } catch (e) {
      stopBtn.disabled = false;
      toast(e.message, true);
    }
  });
  if (!editing) {
    dlg.append(el('div', { className: 'kds-dlg-body' },
      el('h2', { textContent: item.name }),
      el('p', { className: 'muted', textContent: [item.category, card ? `${card.timeMin || 15} daqiqada tayyor` : '', card?.yieldG ? `chiqishi ${card.yieldG} g` : ''].filter(Boolean).join(' · ') }),
      card?.lines.length
        ? el('table', { className: 'kds-tc-table' },
          el('thead', {}, el('tr', {}, el('th', { textContent: 'Mahsulot' }), el('th', { className: 'num', textContent: 'Brutto' }), el('th', { className: 'num', textContent: 'Netto' }))),
          el('tbody', {}, card.lines.map((l) => el('tr', {}, el('td', { textContent: l.name }), el('td', { className: 'num', textContent: fmtQ(l.gross, l.unit) }), el('td', { className: 'num', textContent: fmtQ(l.net, l.unit) })))))
        : el('p', { className: 'notice', textContent: 'Bu taomga texnik karta hali yozilmagan.' }),
      card?.process ? el('div', { className: 'kds-process' }, el('h3', { textContent: 'Tayyorlash tartibi' }), el('p', { textContent: card.process })) : '',
      el('div', { className: 'kds-dlg-actions' }, stopBtn,
        cardsData.canEdit ? el('button', { type: 'button', className: 'btn btn-ghost', textContent: '✎ Tahrirlash', onclick: () => { close(); cardDialog(item, card, true); } }) : '',
        el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Yopish', onclick: close }))));
  } else {
    const time = el('input', { type: 'number', min: 0, max: 240, value: card?.timeMin || '', placeholder: '15', inputMode: 'numeric' });
    const yieldG = el('input', { type: 'number', min: 0, value: card?.yieldG || '', placeholder: 'g', inputMode: 'numeric' });
    const process = el('textarea', { rows: 4, maxLength: 2000, value: card?.process || '', placeholder: 'Tayyorlash tartibi' });
    const rows = el('tbody');
    const addRow = (l = {}) => {
      const unit = el('select', {}, ['g', 'kg', 'ml', 'l', 'dona'].map((u) => el('option', { value: u, textContent: u, selected: (l.unit || 'g') === u })));
      const tr = el('tr', {},
        el('td', {}, el('input', { className: 'tc-name', value: l.name || '', placeholder: 'Mahsulot', maxLength: 60 })),
        el('td', {}, el('input', { className: 'tc-gross', type: 'text', inputMode: 'decimal', value: l.gross || '', placeholder: '0' })),
        el('td', {}, el('input', { className: 'tc-net', type: 'text', inputMode: 'decimal', value: l.net || '', placeholder: '0' })),
        el('td', {}, unit),
        el('td', {}, el('button', { type: 'button', className: 'btn-link danger', textContent: '✕', ariaLabel: 'O‘chirish', onclick: () => tr.remove() })));
      tr.dataset.pid = l.productId || '';
      rows.append(tr);
    };
    (card?.lines?.length ? card.lines : [{}]).forEach(addRow);
    const err = el('p', { className: 'form-error', hidden: true });
    const save = el('button', { type: 'button', className: 'btn btn-primary', textContent: 'Saqlash' });
    save.addEventListener('click', async () => {
      save.disabled = true;
      const lines = [...rows.children].map((tr) => ({ productId: tr.dataset.pid, name: tr.querySelector('.tc-name').value, gross: tr.querySelector('.tc-gross').value, net: tr.querySelector('.tc-net').value, unit: tr.querySelector('select').value }));
      try {
        await api(`/api/oshxona/techcards/${encodeURIComponent(item.id)}`, { method: 'PUT', body: JSON.stringify({ name: item.name, timeMin: time.value, yieldG: yieldG.value, process: process.value, lines }) });
        toast('Saqlandi');
        close();
        renderCards();
      } catch (e) {
        save.disabled = false;
        err.textContent = e.message;
        err.hidden = false;
      }
    });
    dlg.append(el('div', { className: 'kds-dlg-body' },
      el('h2', { textContent: `${item.name} — texnik karta` }),
      el('div', { className: 'kds-form-row' },
        el('label', {}, 'Tayyorlash vaqti (daq)', time), el('label', {}, 'Chiqishi (g)', yieldG)),
      el('table', { className: 'kds-tc-table is-edit' },
        el('thead', {}, el('tr', {}, ...['Mahsulot', 'Brutto', 'Netto', 'Birlik', ''].map((h) => el('th', { textContent: h })))), rows),
      el('button', { type: 'button', className: 'btn btn-ghost btn-small', textContent: '+ Mahsulot', onclick: () => addRow() }),
      el('label', { className: 'kds-proc' }, 'Tayyorlash tartibi', process),
      err,
      el('div', { className: 'kds-dlg-actions' }, save, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: close }))));
  }
  document.body.append(dlg);
  dlg.showModal();
}

/* ───────── Yo'naltirish va kirish ───────── */
function render() {
  const tab = currentTab();
  for (const a of $('#kds-tabs').querySelectorAll('a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (tab === 'stop') return renderStop();
  if (tab === 'kartalar') return renderCards();
  return renderBoard();
}

function gate(e) {
  if (e?.code === 'login' || e?.status === 401) {
    showLogin();
    return true;
  }
  if (e?.status === 403 && e.code === 'perm') {
    toast(e.message, true);
    return true;
  }
  if (e?.status === 403) {
    clearTimeout(pollTimer);
    clearInterval(tickTimer);
    app.replaceChildren(el('div', { className: 'empty-state' },
      el('h2', { textContent: 'Ruxsat yo‘q' }), el('p', { textContent: e.message }),
      el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Boshqa hisob bilan kirish', onclick: logout })));
    return true;
  }
  return false;
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  profile = null;
  clearTimeout(pollTimer);
  clearInterval(tickTimer);
  $('#kds-tabs').hidden = true;
  $('#staff-name').textContent = '';
  showLogin();
}

function start() {
  setPerms(profile.perms);
  const other = homeFor('page.oshxona');
  if (other) return location.replace(other);
  $('#staff-name').textContent = profile.name || '';
  if (!can('page.oshxona')) return gate({ status: 403, message: 'Sizga oshxona oynasi ochilmagan.' });
  $('#kds-tabs').hidden = false;
  if (!$('.sound-toggle')) $('#staff-name').after(soundToggle());
  if (!$('.logout-mini')) $('.app-header').append(el('button', { type: 'button', className: 'logout-mini', textContent: 'Chiqish', onclick: logout }));
  render();
  poll();
  api('/api/oshxona/stop').then((d) => { stopData = d; paintStopBadge(); }).catch(() => {});
}

function showLogin() {
  $('#kds-tabs').hidden = true;
  clearInterval(tickTimer);
  mountPinLogin(app, {
    title: 'Oshxona',
    logo: siteInfo.logo || '/logo.jpg',
    name: siteInfo.name || 'Oqtosh Restoran',
    onSuccess(p) {
      profile = p;
      start();
    },
  });
}

window.addEventListener('hashchange', () => {
  if (!profile) return;
  window.scrollTo(0, 0);
  render();
});

try {
  const [info, me] = await Promise.all([api('/api/info'), api('/api/me')]);
  siteInfo = info;
  applyInfo({ ...info, name: undefined });
  profile = me.profile;
  if (profile) start();
  else showLogin();
} catch (e) {
  offlineScreen(app, e);
}
