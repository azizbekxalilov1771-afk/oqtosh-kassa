import { $, el, api, formatPrice, phoneHref, applyInfo, modsLine } from './common.js';
import { mountPinLogin } from './pinlogin.js';
import { offlineScreen } from './offline.js';
import { setPerms, can, homeFor } from './perms.js';
import { floorLayout, numTile } from './floor.js';
import { alertNew, soundToggle, newItemsWatcher } from './alerts.js';
import { openScanner, scannerSupported, prewarmScanner } from './scanner.js';
import { billCard, qtyText, STATUS_CLASS, fmtTime } from './bill.js';
import { noteInfo, printButton, kitchenControl } from './printagent.js';
import { openPos } from './posorder.js';
import { qtyEditDialog } from './qtyedit.js';
import { openTabActions } from './tabactions.js';
import { voidItemDialog } from './voiditem.js';
import { listenPulse, onPulse, withP, nextDelay } from './livepulse.js';
import { sinovStatus, enterSinov } from './sinov.js';

// Ofitsiant sahifasi: Hozirgi (yangi + jarayondagi) · Stollar (band/bo'sh, hisob, "Mijoz ketdi") · Barchasi · Profil.
// Mijozning QR kodi shu sahifani ochadi: /ofitsiant.html#o=<id>&t=<token>. Yangi buyurtma kelsa — ovoz va tebranish.

const app = $('#app');
let profile = null;
let scanned = null; // { id, token } — QR'dan
let siteInfo = {};
let hallKey = (() => {
  try {
    return localStorage.getItem('oq_waiter_hall') || '';
  } catch {
    return '';
  }
})();
let viewTimer = null;
const view = { tab: 'stollar', filter: 'all', days: 1 };
const live = { items: [], calls: [], stats: { acceptedToday: 0, sumToday: 0 }, today: '', loaded: false };

const ago = (iso) => {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  return min < 1 ? 'hozirgina' : min < 60 ? `${min} daqiqa oldin` : fmtTime(iso);
};
const tableOf = (o) => o.tableLabel || `Stol ${o.table}`;
const MISON_FINAL = ['CLOSED', 'DELETED'];
// Qabul qilingan buyurtma stol hisobi ochiq turguncha ko'rinadi (yopilganlarini server bermaydi — ular faqat kassada)
const isActive = (o) => o.status === 'qabul';

function readScan(hash = location.hash) {
  const p = new URLSearchParams(String(hash).replace(/^#/, ''));
  if (p.get('o')) {
    scanned = { id: p.get('o'), token: p.get('t') || '' };
    history.replaceState(null, '', `${location.pathname}#o=${scanned.id}`);
  }
}

function stopView() {
  clearTimeout(viewTimer);
  viewTimer = null;
}

/* ───────── Umumiy kuzatuv: yangi buyurtmalar (har 12 soniyada) ───────── */
const watch = newItemsWatcher();
const callWatch = newItemsWatcher();
const readyWatch = newItemsWatcher(); // oshxona "tayyor" degan buyurtmalar
let pollTimer = null;
const listeners = new Set();
async function poll() {
  clearTimeout(pollTimer);
  try {
    const r = await api(withP('/api/staff/orders'));
    if (r.perms) setPerms(r.perms);
    live.items = r.items;
    live.calls = r.calls || [];
    live.stats = r.stats || live.stats;
    live.today = r.today;
    live.loaded = true;
    noteInfo(r.print);
    listenPulse(r.pulse?.url);
    callWatch(live.calls.map((c) => `${c.tabId}@${c.at}`), (keys) => {
      const c = live.calls.find((x) => `${x.tabId}@${x.at}` === keys[0]);
      alertNew(c ? c.tableLabel : 'Chaqiruv', c ? c.label : '');
    });
    const ready = r.items.filter((o) => o.status === 'qabul' && o.kitchenReady?.length);
    readyWatch(ready.map((o) => `${o.id}:${o.kitchenReady.length}`), (keys) => {
      const o = ready.find((x) => `${x.id}:${x.kitchenReady.length}` === keys[0]);
      alertNew(keys.length > 1 ? `${keys.length} ta buyurtma tayyor` : '🍳 Taom tayyor', o ? `${tableOf(o)} — olib keting` : '');
    });
    const pending = r.items.filter((o) => o.status === 'yangi');
    watch(pending.map((o) => o.id), (ids) => {
      const first = pending.find((o) => o.id === ids[0]);
      alertNew(ids.length > 1 ? `${ids.length} ta yangi buyurtma` : 'Yangi buyurtma', first ? tableOf(first) : '');
    });
    const n = pending.length + live.calls.length;
    document.title = `${n ? `(${n}) ` : ''}Ofitsiant`;
    for (const fn of listeners) fn();
  } catch (e) {
    if (gate(e)) return;
  }
  pollTimer = setTimeout(poll, nextDelay());
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && profile && live.loaded) poll();
});
// "Yurak urishi": buyurtma yoki stol o'zgardi — darhol yangilanadi
let viewReload = null;
onPulse(() => {
  if (!profile || !live.loaded) return;
  poll();
  viewReload?.();
});
// internet qaytdi — uzilish paytidagi o'zgarishlar darhol ko'rinadi
window.addEventListener('oq:online', () => {
  if (!profile || !live.loaded) return;
  poll();
  viewReload?.();
});

/* ───────── Bitta buyurtma ───────── */
async function viewOrder(id, token = '') {
  stopView();
  window.scrollTo(0, 0);
  let order;
  try {
    ({ order } = await api(`/api/staff/orders/${encodeURIComponent(id)}`));
  } catch (e) {
    return gate(e) || app.replaceChildren(el('div', { className: 'empty-state' }, el('h2', { textContent: e.message }), backBtn()));
  }
  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const showErr = (t) => {
    err.textContent = t;
    err.hidden = false;
  };
  // qabul qilingan buyurtmada taom sonini / og'irligini to'g'irlash
  const editable = order.status === 'qabul' && !order.payment && can('order.edit');
  const removable = order.status === 'qabul' && !order.payment && can('order.void');
  const blocks = [
    backBtn(),
    el('div', { className: 'order-head reveal' },
      el('p', { className: `status-chip ${STATUS_CLASS[order.status] || ''}`, textContent: order.statusLabel }),
      el('h1', { className: 'staff-order-title', textContent: `#${order.number} · ${tableOf(order)}` }),
      el('p', { className: 'muted', textContent: `${ago(order.createdAt)} · ${order.customerName || 'Mijoz'}` },
        order.customerPhone ? el('span', {}, ' · ', el('a', { href: phoneHref(order.customerPhone), textContent: order.customerPhone })) : '')),
    el('ul', { className: 'order-lines big' }, order.items.map((i) => el('li', {},
      el('span', {}, `${qtyText(i)} ${i.name}`, i.mods?.length ? el('small', { className: 'line-mods', textContent: modsLine(i.mods) }) : '', i.note ? el('small', { className: 'line-note', textContent: `💬 ${i.note}` }) : '', i.taken ? el('small', { className: 'line-taken', textContent: '✓ olindi' }) : ''),
      el('span', { className: 'line-right' }, el('span', { textContent: formatPrice(i.sum) }),
        editable ? el('button', { type: 'button', className: 'line-edit', ariaLabel: `${i.name} — ${i.noUnit ? 'miqdorini' : i.unit === 'kg' ? 'og‘irligini' : 'sonini'} o‘zgartirish`, title: i.noUnit ? 'Miqdorini o‘zgartirish' : i.unit === 'kg' ? 'Og‘irligini o‘zgartirish' : 'Sonini o‘zgartirish', textContent: i.unit === 'kg' && !i.noUnit ? '⚖' : '✎', onclick: async () => {
          const r = await qtyEditDialog(order, i);
          if (!r) return;
          poll();
          viewOrder(order.id);
        } }) : '',
        removable ? el('button', { type: 'button', className: 'line-edit line-del', ariaLabel: `${i.name} — o‘chirish`, title: 'O‘chirish', textContent: '🗑', onclick: async () => {
          const r = await voidItemDialog(order, i);
          if (!r) return;
          poll();
          if (r.misonOpen) alert('Taom o‘chirildi. Mison kassasida ham shu taomni olib tashlang.');
          viewOrder(order.id);
        } }) : '')))),
    editable || removable ? el('p', { className: 'muted small', textContent: [editable ? 'Soni yoki og‘irligi o‘zgarsa — ✎ / ⚖' : '', removable ? 'o‘chirish — 🗑' : ''].filter(Boolean).join(', ') + ' ni bosing.' }) : '',
    el('div', { className: 'cart-total' }, el('span', { textContent: 'Jami' }), el('strong', { textContent: formatPrice(order.total) })),
    order.comment ? el('p', { className: 'notice', textContent: `Izoh: ${order.comment}` }) : '',
  ];
  if (order.status === 'yangi' && !can('order.accept')) {
    blocks.push(el('p', { className: 'notice', textContent: 'Buyurtmani qabul qilishga ruxsatingiz yo‘q — kassaga ayting.' }));
  } else if (order.status === 'yangi') {
    const accept = el('button', { type: 'button', className: 'btn btn-accept btn-wide', textContent: 'Qabul qilish' });
    accept.addEventListener('click', async () => {
      err.hidden = true;
      accept.disabled = true;
      accept.textContent = 'Qabul qilinmoqda…';
      try {
        const r = await api(`/api/staff/orders/${order.id}/accept`, { method: 'POST', body: JSON.stringify(token ? { token } : {}) });
        scanned = null;
        poll();
        done(r.order);
      } catch (e) {
        if (gate(e)) return;
        showErr(e.message);
        accept.disabled = false;
        accept.textContent = 'Qabul qilish';
      }
    });
    const reason = el('input', { id: 'reject-reason', maxLength: 200, placeholder: 'Masalan: bu taom tugagan' });
    const rejectBox = el('div', { className: 'reject-box', hidden: true },
      el('div', { className: 'field' }, el('label', { htmlFor: 'reject-reason', textContent: 'Sabab (mijozga yuboriladi)' }), reason));
    const reject = el('button', { type: 'button', className: 'btn-link danger', textContent: 'Rad etish' });
    reject.addEventListener('click', async () => {
      if (rejectBox.hidden) {
        rejectBox.hidden = false;
        reject.textContent = 'Rad etishni tasdiqlash';
        return reason.focus();
      }
      reject.disabled = true;
      try {
        await api(`/api/staff/orders/${order.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: reason.value }) });
        scanned = null;
        poll();
        goTab(view.tab);
      } catch (e) {
        if (gate(e)) return;
        showErr(e.message);
        reject.disabled = false;
      }
    });
    blocks.push(err, accept, rejectBox, reject);
  } else if (order.status === 'qabul') {
    blocks.push(el('div', { className: 'result-card is-ok' },
      el('h2', { textContent: 'Qabul qilingan' }),
      el('p', { textContent: `${fmtTime(order.acceptedAt)}${order.acceptedByName ? ` · ${order.acceptedByName}` : ''}${order.misonStatus ? ` · ${order.misonStatus}` : ''}` })));
  }
  blocks.push(kitchenControl(order));
  if (order.tabId) blocks.push(el('button', { type: 'button', className: 'btn btn-ghost btn-wide', textContent: 'Stol hisobini ochish', onclick: () => viewTab(order.tabId) }));
  app.replaceChildren(...blocks.filter(Boolean));
}

function done(order) {
  app.replaceChildren(...[el('div', { className: 'result-card is-ok big pop' },
    el('p', { className: 'result-icon', textContent: '✓', ariaHidden: 'true' }),
    el('h1', { textContent: `#${order.number} qabul qilindi` }),
    el('p', { textContent: `${tableOf(order)} · ${formatPrice(order.total)}` }),
    order.misonOrderId ? el('p', { className: 'mison-ok', textContent: `Mison kassasiga tushdi (№ ${order.misonOrderId})${order.misonStatus ? ` · ${order.misonStatus}` : ''}` }) : null),
  order.misonError && !order.misonOrderId ? el('div', { className: 'result-card is-bad', role: 'alert' },
    el('h2', { textContent: 'Mison kassasiga tushmadi' }),
    el('p', { textContent: order.misonError }),
    el('p', { textContent: 'Buyurtmani kassaga qo‘lda kiriting yoki administratorga ayting.' })) : null,
  el('button', { type: 'button', className: 'btn btn-wide', textContent: '← Stollarga', onclick: () => goTab('stollar') })].filter(Boolean));
}

const backBtn = () => el('button', { type: 'button', className: 'back', onclick: () => {
  scanned = null;
  goTab(view.tab);
} }, '← Orqaga');

/* ───────── Stol hisobi ───────── */
async function viewTab(id) {
  stopView();
  window.scrollTo(0, 0);
  let tab;
  try {
    ({ tab } = await api(`/api/staff/tabs/${encodeURIComponent(id)}`));
  } catch (e) {
    return gate(e) || app.replaceChildren(el('div', { className: 'empty-state' }, el('h2', { textContent: e.message }), backBtn()));
  }
  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const closeBtn = el('button', { type: 'button', className: 'btn btn-wide btn-leave', textContent: 'Mijoz ketdi — stolni bo‘shatish' });
  closeBtn.addEventListener('click', async () => {
    if (!confirm(`${tab.tableLabel}: mijoz ketdimi? Stol yangi mijoz uchun bo‘shatiladi.${tab.pending ? '\nTasdiqlanmagan buyurtmalar bekor qilinadi.' : ''}`)) return;
    closeBtn.disabled = true;
    try {
      await api(`/api/staff/tabs/${tab.id}/close`, { method: 'POST', body: '{}' });
      poll();
      goTab('stollar');
    } catch (e) {
      if (gate(e)) return;
      err.textContent = e.message;
      err.hidden = false;
      closeBtn.disabled = false;
    }
  });
  const after = () => {
    poll();
    viewTab(tab.id);
  };
  // "⋮ Amallar": stol №, mehmonlar, ofitsiant, zal/saboy, tarix, ajratish, birlashtirish, stop-list, mijoz, chegirma, izohlar
  const me = `tg:${profile?.id}`;
  const changed = (r, action, closePos = null) => {
    poll();
    // stol boshqa ofitsiantga o'tdi — endi bu stolga kira olmaydi
    if (action === 'waiter' && r.tab?.waiterId !== me && !can('table.others') && !can('page.kassa')) {
      closePos?.();
      return goTab('stollar');
    }
    viewTab(action === 'split' && !closePos ? r.tab.id : tab.id);
  };
  const actions = (start = '') => openTabActions(tab, { meId: me, start, onChanged: (r, a) => changed(r, a) });
  // buyurtma yozish oynasidan: hisobning eng so'nggi holati bilan ochiladi
  const posActions = async ({ close, start = '' }) => {
    try {
      const { tab: fresh } = await api(`/api/staff/tabs/${encodeURIComponent(tab.id)}`);
      openTabActions(fresh, { meId: me, start, onChanged: (r, a) => changed(r, a, close) });
    } catch (e) {
      alert(e.message);
    }
  };
  const isOpen = tab.status === 'open';
  // kompyuter/planshetda buyurtma oynasi chapda hisobdagi taomlarni ham ko'rsatadi (Mison kabi)
  const posInfo = { sent: tab.rounds, meta: { waiter: tab.waiterName || profile?.name || '', time: fmtTime(tab.openedAt), guests: tab.guests || 0, total: tab.total } };
  const addBtns = isOpen && can('order.create') ? el('div', { className: 'add-row' },
    el('button', { type: 'button', className: 'btn btn-wide', textContent: '+ Buyurtma qo‘shish', onclick: () => openPos({ title: `${tab.tableLabel} · qo‘shimcha`, target: 'tab', tabId: tab.id, allowTakeaway: tab.kind !== 'saboy', onDone: () => sentBack(tab.tableLabel), onActions: posActions, ...posInfo }) }),
    tab.kind !== 'saboy' ? el('button', { type: 'button', className: 'btn btn-ghost btn-wide', textContent: '🥡 Saboy qo‘shish', onclick: () => openPos({ title: `${tab.tableLabel} · saboy`, target: 'tab', tabId: tab.id, takeaway: true, allowTakeaway: true, onDone: () => sentBack(tab.tableLabel), onActions: posActions, ...posInfo }) }) : '') : '';
  // rasmdagi pastki panel kabi: Amallar · Oshxonaga izoh · Chekka izoh
  const hasItems = tab.rounds.some((o) => o.status === 'qabul' && o.items.length);
  const actBar = el('div', { className: 'ta-bar' },
    el('button', { type: 'button', className: 'btn ta-bar-main', onclick: () => actions() }, el('b', { textContent: '⋮', ariaHidden: 'true' }), ' Amallar'),
    isOpen && can('order.create') && hasItems ? el('button', { type: 'button', className: 'btn btn-ghost', textContent: '👨‍🍳 Oshxonaga izoh', onclick: () => actions('kitchen-note') }) : '',
    isOpen && can('bill.print') ? el('button', { type: 'button', className: 'btn btn-ghost', textContent: '🧾 Chekka izoh', onclick: () => actions('note') }) : '',
    isOpen && can('order.void') && hasItems ? el('button', { type: 'button', className: 'btn btn-ghost ta-bar-del', textContent: '🗑 Taomni o‘chirish', onclick: () => voidPicker(tab, after) }) : '');
  const meta = [
    tab.number ? `Chek #${tab.number}` : '',
    tab.customerName || (tab.kind === 'saboy' ? 'Olib ketish' : 'Mijoz (QR’siz)'),
    tab.customerPhone || '',
    tab.guests ? `👥 ${tab.guests} kishi` : '',
    `${fmtTime(tab.openedAt)} dan`,
    tab.waiterName ? `ofitsiant: ${tab.waiterName}` : '',
  ].filter(Boolean).join(' · ');
  app.replaceChildren(
    backBtn(),
    el('div', { className: 'view-head reveal' }, el('h1', { textContent: tab.tableLabel }),
      el('p', { className: 'muted', textContent: meta }),
      tab.note ? el('p', { className: 'ta-note-line', textContent: `🧾 Chekka izoh: ${tab.note}` }) : ''),
    addBtns,
    actBar,
    billCard(tab, { onRound: (o) => viewOrder(o.id) }),
    el('div', { className: 'stack-actions' },
      tab.rounds.some((o) => o.status === 'qabul') ? printButton({ tabId: tab.id }) : '',
      tab.status === 'open' ? err : '',
      tab.status !== 'open' ? el('p', { className: 'notice', textContent: `Hisob yopilgan · ${fmtTime(tab.closedAt)}` })
        : tab.kind === 'saboy' ? el('p', { className: 'notice', textContent: 'Saboy — to‘lovni kassa qabul qiladi va yopadi.' }) : can('tab.close') ? closeBtn : ''));
}

// Yozilgan chekdan taom o'chirish: avval taomni tanlash, keyin nechtasi va sababi
function voidPicker(tab, after) {
  const rounds = tab.rounds.filter((o) => o.status === 'qabul' && o.items.length);
  const dlg = el('dialog', { className: 'k-dlg' });
  const pick = async (o, i) => {
    dlg.close();
    const r = await voidItemDialog(o, i);
    if (!r) return;
    if (r.misonOpen) alert('Taom o‘chirildi. Mison kassasida ham shu taomni olib tashlang.');
    after();
  };
  dlg.append(
    el('div', { className: 'k-dlg-head' }, el('h2', { textContent: `Taomni o‘chirish · ${tab.tableLabel}` }),
      el('button', { type: 'button', className: 'k-dlg-x', ariaLabel: 'Yopish', textContent: '×', onclick: () => dlg.close() })),
    el('div', { className: 'k-dlg-body' },
      el('p', { className: 'muted small', textContent: 'Qaysi taom o‘chiriladi? Keyin nechtasi va sababini tanlaysiz.' }),
      el('ul', { className: 'void-pick' }, rounds.flatMap((o) => o.items.map((i) => el('li', {},
        el('button', { type: 'button', className: 'void-pick-row', onclick: () => pick(o, i) },
          el('span', { className: 'void-pick-qty', textContent: qtyText(i) }),
          el('span', { className: 'void-pick-name' }, el('b', { textContent: i.name }), el('small', { className: 'muted', textContent: ` · #${o.number}${i.note ? ` · ${i.note}` : ''}` })),
          el('span', { className: 'void-pick-sum', textContent: formatPrice(i.sum) }),
          el('span', { className: 'void-pick-x', ariaHidden: 'true', textContent: '🗑' }))))))));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

/* ───────── Ro'yxatlar ───────── */
// Ofitsiant ekrani: faqat "Stollar" (yangi buyurtma va chaqiruvlar shu yerda tepada) va "Chiqish"
function listTab() {
  return 'stollar';
}
function goTab(tab) {
  if (location.hash === `#${tab}`) viewList();
  else location.hash = tab;
}
// Buyurtma yuborildi (yangi stol yoki qo'shimcha) — darhol "Stollar"ga qaytadi, tepada qisqa xabar
function sentBack(label = '') {
  poll();
  goTab('stollar');
  for (const old of document.querySelectorAll('.k-toast')) old.remove();
  const t = el('div', { className: 'k-toast', role: 'status', textContent: `✓ ${label ? `${label}: ` : ''}oshxonaga yuborildi` });
  document.body.append(t);
  setTimeout(() => t.remove(), 3000);
}
// 🧪 sinov (o'quv) rejimi — serverda sinov nusxasi bo'lsa pastki menyuda "Sinov" tugmasi (sinov ichida — sariq yorliqdagi "Chiqish")
let sinovBtn = null;
function addSinovButton(tabs) {
  if (sinovBtn) return;
  sinovBtn = true;
  sinovStatus().then((s) => {
    if (!s.on || s.here) return;
    sinovBtn = el('button', { type: 'button', className: 'nav-logout nav-sinov', title: 'Sinov (o‘quv) rejimi — mashq uchun, haqiqiy hisobga tushmaydi' },
      el('b', { textContent: '🧪', ariaHidden: 'true' }), el('span', { textContent: 'Sinov' }));
    sinovBtn.addEventListener('click', () => {
      if (!confirm('Sinov (o‘quv) rejimi: ilova haqiqiy ma’lumotlarning nusxasida ochiladi. Buyurtmalar oshxonaga bormaydi va haqiqiy hisobga tushmaydi. Kirilsinmi?')) return;
      sinovBtn.disabled = true;
      enterSinov('/xodim/ofitsiant.html').catch((e) => {
        sinovBtn.disabled = false;
        alert(e.message);
      });
    });
    tabs.insertBefore(sinovBtn, $('#staff-logout'));
  });
}
function paintTabs(tab) {
  const tabs = $('#staff-tabs');
  tabs.hidden = false;
  addSinovButton(tabs);
  for (const a of tabs.querySelectorAll('a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const n = live.items.filter((o) => o.status === 'yangi').length + live.calls.length;
  const badge = $('#staff-badge');
  badge.hidden = !n;
  badge.textContent = n;
}

function orderCard(o, { showDay = false, quick = false } = {}) {
  const kitchen = o.status === 'qabul' && o.misonStatus ? o.misonStatus : '';
  const li = el('li', { className: 'reveal' });
  const card = el('button', { type: 'button', className: `staff-card ${STATUS_CLASS[o.status] || ''}`, onclick: () => viewOrder(o.id) },
    el('span', { className: 'staff-card-main' },
      el('strong', { className: 'staff-card-title' }, el('span', { className: 'staff-card-no', textContent: `#${o.number}` }), ' ', tableOf(o)),
      el('span', { className: 'muted', textContent: `${o.items.slice(0, 3).map((i) => `${qtyText(i)} ${i.name}`).join(', ')}${o.items.length > 3 ? '…' : ''}` }),
      o.status === 'qabul' && o.acceptedByName ? el('span', { className: 'muted small', textContent: `${o.mine ? 'Siz' : o.acceptedByName} qabul qildi${o.acceptedAt ? ` · ${fmtTime(o.acceptedAt)}` : ''}` }) : ''),
    el('span', { className: 'staff-card-side' },
      el('span', { className: `status-chip ${STATUS_CLASS[o.status] || ''}`, textContent: o.status === 'yangi' ? 'Yangi' : o.statusLabel }),
      kitchen ? el('span', { className: 'kitchen-chip', textContent: kitchen }) : '',
      el('span', { className: 'staff-card-sum', textContent: formatPrice(o.total) }),
      el('span', { className: 'muted small', textContent: showDay ? fmtTime(o.createdAt) : ago(o.createdAt) })));
  li.append(card);
  if (quick && o.status === 'yangi' && can('order.accept')) {
    const b = el('button', { type: 'button', className: 'btn btn-accept quick-accept', textContent: 'Qabul qilish' });
    b.addEventListener('click', async () => {
      b.disabled = true;
      b.textContent = '…';
      try {
        await api(`/api/staff/orders/${o.id}/accept`, { method: 'POST', body: '{}' });
        await poll();
      } catch (e) {
        if (!gate(e)) alert(e.message);
        b.disabled = false;
        b.textContent = 'Qabul qilish';
      }
    });
    li.append(b);
  }
  return li;
}
const emptyLine = (text) => el('li', { className: 'empty-line', textContent: text });

// 📷 Skaner (tepada): mijozning QR kodini kamera bilan skanerlash yoki kodini (buyurtma raqamini) yozish.
// Kompyuterdagi USB/simsiz skaner ham klaviatura kabi shu maydonga yozib Enter bosadi.
async function openByCode(text) {
  const t = String(text || '').trim();
  if (!t) throw new Error('Kodni yozing yoki skanerlang.');
  if (/o=/.test(t)) {
    try {
      const u = new URL(t, location.origin);
      if (u.hash.includes('o=')) {
        readScan(u.hash);
        return viewOrder(scanned.id, scanned.token);
      }
    } catch {}
  }
  const n = t.replace(/^#/, '');
  if (!/^\d{1,5}$/.test(n)) throw new Error('Bu buyurtma kodi emas. Mijoz ekranidagi QR kodni yoki # raqamni kiriting.');
  const { order } = await api(`/api/staff/lookup?number=${encodeURIComponent(n)}`);
  return viewOrder(order.id);
}
// "Skaner" — darrov kamera ochiladi (oraliq oynasiz). Kamera yo'q / ruxsat yo'q / kod topilmadi — qo'lda kiritish oynasi
function scanStart() {
  if (!scannerSupported()) return scanDialog();
  openScanner(async (text) => {
    try {
      await openByCode(text);
    } catch (e) {
      if (!gate(e)) scanDialog({ error: e.message });
    }
  }, { onManual: () => scanDialog(), onFail: (m) => scanDialog({ error: m }), title: 'Mijoz ekranidagi QR kodni ramkaga to‘g‘rilang' });
}
function scanDialog({ error = '' } = {}) {
  const dlg = el('dialog', { className: 'pay-dialog scan-dialog' });
  const code = el('input', { id: 'scan-code', type: 'text', inputMode: 'text', autocomplete: 'off', spellcheck: false, placeholder: 'Buyurtma raqami (masalan 12)', enterKeyHint: 'go' });
  const err = el('p', { className: 'form-error', role: 'alert', hidden: !error, textContent: error });
  const fail = (m) => {
    err.textContent = m;
    err.hidden = false;
  };
  const go = async (text) => {
    err.hidden = true;
    try {
      await openByCode(text);
      dlg.close();
    } catch (e) {
      if (gate(e)) return dlg.close();
      fail(e.message);
      code.select();
    }
  };
  const form = el('form', { className: 'scan-form', noValidate: true },
    el('label', { className: 'visually-hidden', htmlFor: 'scan-code', textContent: 'Buyurtma kodi' }), code,
    el('button', { type: 'submit', className: 'btn btn-accept', textContent: 'Ochish' }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    go(code.value);
  });
  dlg.append(
    el('div', { className: 'k-dlg-head' }, el('h2', { textContent: 'Buyurtmani olish' }),
      el('button', { type: 'button', className: 'k-dlg-x', ariaLabel: 'Yopish', textContent: '×', onclick: () => dlg.close() })),
    // oyna yopilib, keyin kamera ochiladi — skaner hech qachon oyna ostida qolmaydi
    scannerSupported() ? el('button', { type: 'button', className: 'btn btn-wide scan-cam', textContent: '📷 Kamera bilan skanerlash', onclick: () => {
      dlg.close();
      scanStart();
    } }) : '',
    el('p', { className: 'muted small', textContent: scannerSupported() ? 'yoki mijoz ekranidagi buyurtma raqamini yozing:' : 'Mijoz ekranidagi buyurtma raqamini yozing (yoki qo‘l skaneri bilan o‘qing):' }),
    form, err);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  setTimeout(() => code.focus(), 40);
}

// Mijoz chaqiruvlari: "Boraman" — mijoz ofitsiant kelayotganini ko'radi
function callsBox() {
  const box = el('div', { className: 'calls' });
  box.paint = () => box.replaceChildren(...live.calls.map((c) => {
    const b = el('button', { type: 'button', className: 'btn btn-accept call-ack', textContent: 'Boraman' });
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await api(`/api/staff/calls/${c.tabId}/ack`, { method: 'POST', body: '{}' });
        await poll();
      } catch (e) {
        if (!gate(e)) alert(e.message);
        b.disabled = false;
      }
    });
    return el('div', { className: `call-card reveal is-${c.kind}` },
      el('span', { className: 'call-icon', textContent: c.kind === 'bill' ? '🧾' : '🔔', ariaHidden: 'true' }),
      el('span', { className: 'call-main' }, el('strong', { textContent: c.tableLabel }), el('span', { textContent: `${c.label} · ${ago(c.at)}${!c.mine && c.waiterName ? ` · ${c.waiterName} stoli` : ''}` })),
      b);
  }));
  return box;
}

async function viewTables() {
  const box = el('div', { className: 'floor' });
  const newOrder = (t) => (can('order.create') ? openPos({ title: `${t.label || t.name} · yangi buyurtma`, target: 'table', tableId: t.id, allowTakeaway: true, meta: { waiter: profile?.name || '' }, onDone: () => sentBack(t.label || t.name) }) : alert('Buyurtma kiritishga ruxsatingiz yo‘q.'));
  // boshqa ofitsiant qarayotgan stol — kirib bo'lmaydi (kassir o'tkazadi)
  const others = (t) => Boolean(t.tab?.waiterId) && t.tab.waiterId !== `tg:${profile?.id}` && !can('table.others');
  const open = (t) => (others(t) ? alert(`${t.name}ga ${t.tab.waiterName || 'boshqa ofitsiant'} qarayapti. Kerak bo‘lsa kassir stolni sizga o‘tkazadi.`) : t.tab ? viewTab(t.tab.id) : newOrder(t));
  const flags = (t) => `${t.tab?.billPrinted ? ' is-billed' : ''}${t.tab?.pending ? ' has-pending' : ''}${t.tab?.kind === 'saboy' ? ' is-saboy' : ''}${t.tab && t.tab.waiterId === `tg:${profile?.id}` ? ' is-mine' : ''}${others(t) ? ' is-other' : ''}`;
  // kompyuter/planshetda (≥900px) — Mison kabi: katta raqam, band stol ko'k, pastida ofitsiant
  const wide = () => Boolean(window.matchMedia?.('(min-width: 900px)').matches);
  const tableBtn = (t, hall = '') => (wide() ? numTile(t, {
    onclick: () => open(t), cls: flags(t), hall,
    waiter: t.tab ? (t.tab.waiterId === `tg:${profile?.id}` ? 'Siz' : `${others(t) ? '🔒 ' : ''}${t.tab.waiterName || ''}`) : '',
    title: [hall, t.name, t.tab ? (t.tab.total ? formatPrice(t.tab.total) : 'tasdiqlang') : t.capacity ? `${t.capacity} kishi · + buyurtma` : '+ buyurtma'].filter(Boolean).join(' · '),
    badges: [
      t.tab?.kind === 'saboy' ? el('span', { className: 'mt-ico', textContent: '🥡', ariaHidden: 'true' }) : '',
      t.tab?.call && !t.tab.call.ack ? el('span', { className: 'mt-bell', textContent: t.tab.call.kind === 'bill' ? '🧾' : '🔔', ariaLabel: t.tab.call.label }) : '',
      t.tab?.pending ? el('span', { className: 'floor-dot', ariaLabel: 'yangi buyurtma bor' }) : '',
    ],
  }) : el('button', {
    type: 'button', className: `floor-table${t.tab ? ' is-busy' : ''}${flags(t)}`,
    onclick: () => open(t),
  },
  el('span', { className: 'floor-name', textContent: `${t.tab?.kind === 'saboy' ? '🥡 ' : ''}${t.name}` }),
  el('span', { className: 'floor-meta', textContent: t.tab ? (t.tab.total ? formatPrice(t.tab.total) : 'tasdiqlang') : t.capacity ? `${t.capacity} kishi · + buyurtma` : '+ buyurtma' }),
  t.tab ? el('span', { className: `floor-waiter${t.tab.waiterName ? '' : ' is-none'}`, textContent: t.tab.waiterId === `tg:${profile?.id}` ? '👤 Siz' : t.tab.waiterName ? `${others(t) ? '🔒' : '👤'} ${t.tab.waiterName}` : 'ofitsiant yo‘q' }) : '',
  t.tab?.billPrinted ? el('span', { className: 'floor-billed', textContent: '🧾 chek chiqdi' }) : '',
  t.tab?.pending ? el('span', { className: 'floor-dot', ariaLabel: 'yangi buyurtma bor' }) : '',
  t.tab?.call && !t.tab.call.ack ? el('span', { className: 'floor-bell', textContent: t.tab.call.kind === 'bill' ? '🧾' : '🔔', ariaLabel: t.tab.call.label }) : ''));
  let data = null;
  const paint = () => {
    if (!data || !box.isConnected) return;
    box.replaceChildren(
      !data.halls.length && !data.loose.length ? el('p', { className: 'empty-line', textContent: 'Stollar hali kiritilmagan va ochiq hisob yo‘q.' })
        : floorLayout({ data, key: hallKey, tableBtn, look: wide() ? 'mison' : 'classic', onKey: (k) => {
          hallKey = k;
          try {
            localStorage.setItem('oq_waiter_hall', k);
          } catch {}
          paint();
        } }));
  };
  async function load() {
    try {
      data = await api(withP('/api/staff/tables'));
    } catch (e) {
      if (gate(e)) return;
      return box.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
    if (!box.isConnected) return; // boshqa bo'limga o'tildi
    paint();
    viewTimer = setTimeout(load, nextDelay());
    viewReload = () => box.isConnected && load();
  }
  // tepada: mijoz chaqiruvlari va tasdiqlanmagan yangi buyurtmalar (bo'lsa)
  const calls = callsBox();
  const pendingBox = el('ul', { className: 'staff-list waiter-pending' });
  const alerts = el('div', { className: 'waiter-alerts' }, calls, pendingBox);
  const paintAlerts = () => {
    calls.paint();
    const pending = live.items.filter((o) => o.status === 'yangi');
    pendingBox.replaceChildren(...pending.map((o) => orderCard(o, { quick: true })));
    alerts.hidden = !pending.length && !live.calls.length;
    paintTabs('stollar');
  };
  listeners.clear();
  listeners.add(paintAlerts);
  paintAlerts();
  app.replaceChildren(alerts, el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: 'Stollar' }),
    can('order.create') ? el('button', { type: 'button', className: 'btn btn-small', textContent: '🥡 Saboy buyurtma', onclick: () => openPos({ title: 'Saboy (olib ketish)', target: 'saboy', meta: { waiter: profile?.name || '' }, onDone: () => sentBack('Saboy') }) }) : ''), box);
  box.append(el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  await load();
}

function viewList() {
  stopView();
  const tab = listTab();
  view.tab = tab;
  paintTabs(tab);
  window.scrollTo(0, 0);
  return viewTables();
}

/* ───────── Kirish va ruxsat ───────── */
function gate(e) {
  if (e?.code === 'login' || e?.status === 401) {
    showLogin();
    return true;
  }
  if (e?.status === 403 && e.code === 'perm') {
    alert(e.message);
    return true;
  }
  if (e?.status === 403) {
    stopView();
    clearTimeout(pollTimer);
    app.replaceChildren(el('div', { className: 'empty-state' },
      el('h2', { textContent: 'Ruxsat yo‘q' }), el('p', { textContent: e.message }),
      el('p', { className: 'muted', textContent: profile?.phone ? `Admin “Xodimlar → Ruxsatlar” bo‘limida ochib beradi: ${profile.phone}` : '' }),
      el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Boshqa hisob bilan kirish', onclick: logout })));
    return true;
  }
  return false;
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  profile = null;
  clearTimeout(pollTimer);
  $('#staff-tabs').hidden = true;
  $('#scan-top').hidden = true;
  $('#staff-name').textContent = '';
  showLogin();
}

function start() {
  setPerms(profile.perms);
  // boshqa lavozimdagi xodim (omborchi, kassir...) shu oynadan kirsa — o'z sahifasiga
  const other = homeFor('page.ofitsiant');
  if (other) return location.replace(other);
  $('#staff-name').textContent = profile.name || '';
  if (!can('page.ofitsiant')) return gate({ status: 403, message: 'Sizga ofitsiant sahifasi ochilmagan.' });
  if (!$('.sound-toggle')) $('#staff-name').after(soundToggle());
  $('#scan-top').hidden = !can('order.accept');
  poll();
  if (scanned) return viewOrder(scanned.id, scanned.token);
  viewList();
}

function showLogin() {
  stopView();
  $('#staff-tabs').hidden = true;
  $('#scan-top').hidden = true;
  mountPinLogin(app, {
    title: 'Ofitsiant',
    logo: siteInfo.logo || '/logo.jpg',
    name: siteInfo.name || 'Oqtosh Restoran',
    onSuccess(p) {
      profile = p;
      start();
    },
  });
}

$('#scan-top').addEventListener('click', () => scanStart());
prewarmScanner();
$('#staff-logout').addEventListener('click', logout);

window.addEventListener('hashchange', () => {
  readScan();
  if (!profile || !can('page.ofitsiant')) return;
  if (scanned && location.hash.startsWith('#o=')) return viewOrder(scanned.id, scanned.token);
  scanned = null;
  viewList();
});

readScan();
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
