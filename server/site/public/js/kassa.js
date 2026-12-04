import { $, el, api, formatPrice, phoneHref, applyInfo, modsLine } from './common.js';
import { scannerSupported, openScanner } from './scanner.js';
import { mountPinLogin } from './pinlogin.js';
import { offlineScreen } from './offline.js';
import { setPerms, can, canAny, homeFor } from './perms.js';
import { floorLayout, floorTitle, numTile, ALL } from './floor.js';
import { alertNew, soundToggle, newItemsWatcher } from './alerts.js';
import { billCard, qtyText, qn, showKg, fmtTime, pctText, STATUS_CLASS, ROUND_LABEL } from './bill.js';
import { noteInfo, printButton, printHere, kitchenControl } from './printagent.js';
import { kgDialog, noteDialog, ORDER_NOTES, dropMenuCache } from './posorder.js';
import { draftOf, clearDraft, draftCount as kpDraftCount, lineSum as kpLineSum, kgText, lineFor, addLine, sendDraft, menuPanel, countDialog, keypad } from './kassapos.js';
import { qtyEditDialog } from './qtyedit.js';
import { openTabActions } from './tabactions.js';
import { listenPulse, onPulse, withP, nextDelay } from './livepulse.js';
import { sinovStatus, enterSinov, exitSinovHref } from './sinov.js';

// Kassa paneli.
//   #stollar   — zal bo'yicha stollar (band stol — summasi bilan), tepada: tasdiqlanmagan buyurtmalar va chaqiruvlar
//   #hisob=ID  — stol hisobi: tepada JAMI va "To'landi — stolni yopish", pastda sozlash (foiz, ofitsiant, birlashtirish)
//   #yetkazish — yetkazib berish buyurtmalari
//   #tarix     — yopilgan hisoblar (kunlar bo'yicha)
//   #smena     — smena: ochish, kassaga pul kiritish/olish, X-hisobot, yopish (Z)
// Har bir tugma xodim ruxsatiga qarab ko'rsatiladi (admin → Xodimlar → Ruxsatlar).

const app = $('#app');
// hisob ekrani: tanlangan qator, saboy, izoh, ro'yxat holati — har stol uchun (qayta chizilganda saqlanadi)
const KP_SEL = new Map();
const KP_SABOY = new Map();
const KP_NOTE = new Map();
const KP_SCROLL = new Map();
let kpUid = 0;
const KP_LEAVE = { fn: null }; // hisob ekranidan chiqishda — yuborilmagan taomlarni so'rash
let profile = null;
let viewTimer = null;
const live = { items: [], calls: [], loaded: false };
const TABS = ['cheklar', 'stollar', 'yetkazish', 'tarix', 'smena', 'sozlamalar', 'hisobot', 'ishhaqi', 'qarzlar', 'xarajat', 'taomlar'];
let siteInfo = {};
let hallKey = (() => {
  try {
    return localStorage.getItem('oq_kassa_hall') || '';
  } catch {
    return '';
  }
})();
const setHall = (k) => {
  hallKey = k;
  try {
    localStorage.setItem('oq_kassa_hall', k);
  } catch {}
};
let floorBy = 'hall'; // stollar: zallar bo'yicha yoki ofitsiantlar bo'yicha
let waiterKey = ALL;

// Tepadagi qator (Mison kabi): chapda ekran nomi, o'rtada (kerak bo'lsa) qidiruv, o'ngda shu ekran tugmalari.
// screen: 'cheklar' | 'stollar' | 'order' | '' (boshqa bo'limlar — sarlavha sahifaning o'zida)
function screenHead(screen, { title = '', sub = '', more = [], extra = null } = {}) {
  document.body.dataset.kscreen = screen || '';
  const box = $('#k-screen');
  if (!box) return;
  box.hidden = !screen;
  box.replaceChildren(...(screen ? [el('div', { className: `kx-screen-title${screen === 'order' ? ' kp-title' : ''}` }, el('h1', { textContent: title }), sub ? el('p', { textContent: sub }) : '', ...more), extra || ''] : []));
}
const DSTATUS = { kutilmoqda: 'Tayyorlanmoqda', yolda: 'Kuryer yo‘lda', yetkazildi: 'Yetkazildi' };
const state = { histDays: 1 };

const stopView = () => clearTimeout(viewTimer);
const ago = (iso) => {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  return min < 1 ? 'hozirgina' : min < 60 ? `${min} daq. oldin` : fmtTime(iso);
};
const whereOf = (o) => (o.mode === 'delivery' ? '🛵 Yetkazib berish' : o.tableLabel || `Stol ${o.table}`);
const addrText = (a) => (a ? [a.text, a.apartment && `xonadon ${a.apartment}`, a.entrance && `${a.entrance}-podyezd`, a.floor && `${a.floor}-qavat`].filter(Boolean).join(', ') : '');
const money = (n) => formatPrice(n).replace(' so‘m', '');

/* ───────── Kuzatuv: yangi buyurtmalar va chaqiruvlar ───────── */
const watch = newItemsWatcher();
const callWatch = newItemsWatcher();
let pollTimer = null;
let onLive = null;
async function poll() {
  clearTimeout(pollTimer);
  try {
    const r = await api(withP('/api/staff/orders?mode=all'));
    if (r.perms) setPerms(r.perms);
    live.items = r.items;
    live.calls = r.calls || [];
    live.loaded = true;
    noteInfo(r.print);
    listenPulse(r.pulse?.url);
    const pending = r.items.filter((o) => o.status === 'yangi');
    watch(pending.map((o) => o.id), (ids) => {
      const first = pending.find((o) => o.id === ids[0]);
      alertNew(ids.length > 1 ? `${ids.length} ta yangi buyurtma` : first?.mode === 'delivery' ? 'Yangi yetkazish buyurtmasi' : 'Yangi buyurtma', first ? whereOf(first).replace('🛵 ', '') : '');
    });
    callWatch(live.calls.map((c) => `${c.tabId}@${c.at}`), (keys) => {
      const c = live.calls.find((x) => `${x.tabId}@${x.at}` === keys[0]);
      if (c) alertNew(c.tableLabel, c.label);
    });
    const n = pending.length + live.calls.length;
    document.title = `${n ? `(${n}) ` : ''}Kassa`;
    const b = $('#kassa-badge');
    b.hidden = !n;
    b.textContent = n;
    onLive?.();
  } catch (e) {
    if (gate(e)) return;
  }
  pollTimer = setTimeout(poll, nextDelay());
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && profile && live.loaded) poll();
});
// "Yurak urishi": buyurtma yoki stol o'zgardi — ro'yxat va ochiq bo'lim darhol yangilanadi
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

async function acceptQuick(id, btn) {
  btn.disabled = true;
  btn.textContent = '…';
  try {
    await api(`/api/kassa/orders/${id}/accept`, { method: 'POST', body: '{}' });
    await poll();
    return true;
  } catch (e) {
    if (!gate(e)) alert(e.message);
    btn.disabled = false;
    btn.textContent = 'Qabul';
    return false;
  }
}

// "Chop etish" tugmasi (kassa printeri; printer tanlanmagan bo'lsa — shu qurilmada)
function printCtl(body, className) {
  const box = printButton(body, { label: 'Chop etish', className, local: () => window.print() });
  box.querySelector('button').replaceChildren(el('b', { textContent: '🖨', ariaHidden: 'true' }), el('span', { textContent: 'Chop etish' }));
  return box;
}

/* ───────── Ochiq cheklar (bosh ekran) ─────────
   Chapda ochiq cheklar jadvali (№, zal/stol, xodim, vaqt, summa), o'ngda tanlangan chekning taomlari va jami.
   Pastda: ⋮ (buyurtmani o'zgartirish), Chek o'chirish, Ochish, Chop etish, To'lash. */
const KC = { sel: '', filter: 'all', q: '', sort: 'no', dir: 1 };
const KH = { sel: '', filter: 'all', q: '', sort: 'closed', dir: -1 }; // yopilgan cheklar
async function payTab(tab, btn, onDone) {
  const pay = await payDialog({ title: tab.tableLabel, total: tab.total, pending: tab.pending });
  if (!pay) return;
  btn.disabled = true;
  try {
    const r = await api(`/api/kassa/tabs/${tab.id}/close`, { method: 'POST', body: JSON.stringify(pay) });
    if (r.print?.printed && r.print.self) printHere();
    const change = r.tab.payment?.change ? ` · qaytim ${formatPrice(r.tab.payment.change)}` : '';
    toastDone(`${tab.tableLabel} yopildi · ${formatPrice(tab.total)} · ${r.tab.payment?.label || ''}${change}${r.print?.printed ? ' · chek chiqyapti' : ''}`);
    poll();
    onDone?.(r);
  } catch (e) {
    if (!gate(e)) alert(e.message);
  } finally {
    btn.disabled = false;
  }
}
async function viewChecks({ closed = false } = {}) {
  const S = closed ? KH : KC; // yopilgan cheklar — o'z holati (tanlov, qidiruv, saralash)
  const strip = closed ? null : alertsStrip(() => load());
  onLive = strip ? () => strip.paint() : null;
  const shiftBar = el('div', { className: 'shift-bar', hidden: true });
  const search = el('input', { type: 'search', className: 'kc-search', placeholder: 'Qidirish…', ariaLabel: 'Cheklarni qidirish', value: S.q, autocomplete: 'off' });
  const chips = el('div', { className: 'kc-chips', role: 'group', ariaLabel: closed ? 'Davr' : 'Saralash' });
  const tbody = el('tbody');
  const thead = el('thead');
  const totalEl = el('strong');
  const detail = el('section', { className: 'kc-detail', ariaLabel: 'Buyurtma ro‘yxati' });
  const bar = el('footer', { className: 'kc-bar' });
  let tabs = [];
  const delivCount = () => live.items.filter((o) => o.mode === 'delivery' && !['yetkazildi', 'bekor', 'rad'].includes(o.status) && !o.paidAt).length;
  const kindOf = (t) => (closed ? (t.cancelled ? 'cancelled' : 'paid') : t.kind === 'saboy' ? 'saboy' : 'table');
  const sumOf = (t) => (t.cancelled ? t.cancelled.sum || 0 : t.total || 0);
  const shown = () => {
    const q = S.q.trim().toLowerCase();
    const list = tabs.filter((t) => (S.filter === 'all' || kindOf(t) === S.filter)
      && (!q || [t.number, t.tableLabel, t.hall, t.waiterName, t.customerName, t.customerPhone, t.closedByName, t.payment?.label].filter(Boolean).join(' ').toLowerCase().includes(q)));
    const key = { no: (t) => t.number || 0, table: (t) => `${t.hall || ''} ${t.tableLabel}`, waiter: (t) => t.waiterName || '', time: (t) => t.openedAt || '', closed: (t) => t.closedAt || '', sum: sumOf }[S.sort];
    return list.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'ru', { numeric: true })) * S.dir;
    });
  };
  const selected = () => tabs.find((t) => t.id === S.sel) || null;
  const open = (t) => { location.hash = `hisob=${t.id}`; };
  const seg = () => (can('tab.history') ? el('div', { className: 'kc-seg', role: 'tablist', ariaLabel: 'Cheklar' },
    el('a', { href: '#cheklar', role: 'tab', className: closed ? '' : 'is-on', ariaSelected: String(!closed), textContent: 'Ochiq' }),
    el('a', { href: '#tarix', role: 'tab', className: closed ? 'is-on' : '', ariaSelected: String(closed), textContent: 'Yopilgan' })) : '');
  function paintChips() {
    const n = (k) => tabs.filter((t) => k === 'all' || kindOf(t) === k).length;
    const chip = (k, icon, label, count, onclick) => el('button', { type: 'button', className: `kc-chip${S.filter === k ? ' is-on' : ''}`, ariaPressed: String(S.filter === k), title: label, onclick },
      el('b', { textContent: count }), el('span', { textContent: icon, ariaHidden: 'true' }), el('small', { textContent: label }));
    if (closed) {
      const day = (d, label) => el('button', { type: 'button', className: `kc-day${state.histDays === d ? ' is-on' : ''}`, ariaPressed: String(state.histDays === d), textContent: label, onclick: () => { state.histDays = d; S.sel = ''; load(); } });
      return chips.replaceChildren(
        day(1, 'Bugun'), day(2, 'Kecha bilan'), day(7, '7 kun'), day(30, '30 kun'),
        chip('all', '🧾', 'Hammasi', n('all'), () => { S.filter = 'all'; paint(); }),
        chip('cancelled', '🗑', 'O‘chirilgan', n('cancelled'), () => { S.filter = S.filter === 'cancelled' ? 'all' : 'cancelled'; paint(); }));
    }
    chips.replaceChildren(
      chip('all', '🧾', 'Hammasi', n('all'), () => { S.filter = 'all'; paint(); }),
      chip('table', '🪑', 'Stol', n('table'), () => { S.filter = 'table'; paint(); }),
      chip('saboy', '↗', 'O‘zim bilan', n('saboy'), () => { S.filter = 'saboy'; paint(); }),
      can('delivery.manage') ? chip('deliv', '🛵', 'Yetkazish', delivCount(), () => { location.hash = 'yetkazish'; }) : '');
  }
  function paintHead() {
    const th = (k, label, cls = '') => el('th', { className: cls, ariaSort: S.sort === k ? (S.dir > 0 ? 'ascending' : 'descending') : 'none' },
      el('button', { type: 'button', className: `kc-sort${S.sort === k ? ' is-on' : ''}`, onclick: () => { S.dir = S.sort === k ? -S.dir : 1; S.sort = k; paint(); } }, label, S.sort === k ? (S.dir > 0 ? ' ↑' : ' ↓') : ''));
    thead.replaceChildren(el('tr', {}, th('no', '№', 'is-no'), th('table', 'ZAL / STOL'), th('waiter', 'XODIM'),
      closed ? th('closed', 'YOPILDI', 'is-num') : th('time', 'VAQT', 'is-num'), th('sum', 'SUMMA', 'is-num')));
  }
  function paintDetail() {
    const t = selected();
    if (!t) {
      detail.replaceChildren(el('h2', { textContent: 'Buyurtma ro‘yxati' }), el('p', { className: 'kc-empty', textContent: tabs.length ? 'Chekni tanlang' : closed ? 'Bu davrda yopilgan chek yo‘q' : 'Ochiq chek yo‘q' }),
        el('dl', { className: 'kc-sums' }, ...[['Summa', '0'], ['Xizmat (0%)', '0'], ['Chegirma', '0']].map(([a, b]) => el('div', {}, el('dt', { textContent: a }), el('dd', { textContent: b }))),
          el('div', { className: 'kc-pay' }, el('dt', { textContent: closed ? 'TO‘LANGAN' : 'TO‘LOVGA' }), el('dd', { textContent: '0' }))));
      return;
    }
    const lines = [];
    for (const o of t.rounds) {
      for (const i of o.items) lines.push(el('li', { className: o.status === 'yangi' ? 'is-wait' : '' }, el('span', { className: 'kc-q', textContent: showKg(i) ? kgText(i.qty) : `${qn(i.qty)} ×` }),
        el('span', { className: 'kc-n' }, i.name, i.mods?.length ? el('small', { textContent: modsLine(i.mods) }) : '', o.status === 'yangi' && !closed ? el('small', { className: 'is-wait', textContent: 'tasdiqlanmagan' }) : ''),
        el('span', { className: 'kc-s', textContent: money(i.sum) })));
      for (const v of o.voided || []) lines.push(el('li', { className: 'is-void' }, el('span', { className: 'kc-q', textContent: showKg(v) ? kgText(v.qty) : `${qn(v.qty)} ×` }), el('span', { className: 'kc-n', textContent: v.name }), el('span', { className: 'kc-s', textContent: money(v.sum) })));
    }
    const row = (a, b, cls = '') => el('div', { className: cls }, el('dt', { textContent: a }), el('dd', { textContent: b }));
    const closedRows = closed ? [
      t.cancelled ? row('O‘chirildi', [t.cancelled.byName, t.cancelled.reason].filter(Boolean).join(' · ') || '—', 'is-disc') : '',
      t.payment ? row('To‘lov', `${t.payment.label || '—'}${t.payment.change ? ` · qaytim ${money(t.payment.change)}` : ''}`) : t.mergedInto ? row('Holat', 'boshqa hisobga qo‘shilgan') : t.cancelled ? '' : row('To‘lov', 'to‘lovsiz yopilgan', 'is-wait'),
      row('Yopildi', `${new Date(t.closedAt).toLocaleDateString('ru-RU')} ${fmtTime(t.closedAt)}${t.closedByName ? ` · ${t.closedByName}` : ''}`),
    ] : [];
    detail.replaceChildren(
      el('h2', {}, 'Buyurtma ro‘yxati', el('small', { textContent: ` · ${t.number ? `№ ${t.number} · ` : ''}${t.tableLabel}` })),
      el('ul', { className: 'kc-lines' }, lines.length ? lines : [el('li', { className: 'kc-empty', textContent: 'Taom yo‘q' })]),
      el('dl', { className: 'kc-sums' },
        row('Summa', money(t.subtotal)),
        t.kind === 'saboy' ? '' : row(`Xizmat (${pctText(t.servicePct || 0)})`, money(t.service || 0)),
        row('Chegirma', t.discountAmt ? `−${money(t.discountAmt)}` : '0', 'is-disc'),
        t.pending && !closed ? row('Tasdiqlanmagan (jamiga kirmagan)', money(t.pending), 'is-wait') : '',
        ...closedRows,
        el('div', { className: 'kc-pay' }, el('dt', { textContent: closed ? (t.cancelled ? 'O‘CHIRILGAN' : 'TO‘LANGAN') : 'TO‘LOVGA' }), el('dd', { textContent: money(closed ? sumOf(t) : t.total) }))));
  }
  function paintBar() {
    const t = selected();
    const btn = (icon, label, onclick, { disabled = false, cls = '' } = {}) => el('button', { type: 'button', className: `kc-btn${cls ? ` ${cls}` : ''}`, disabled, onclick, title: label },
      el('b', { textContent: icon, ariaHidden: 'true' }), el('span', { textContent: label }));
    if (closed) {
      // yopilgan chek: ko'rish, to'lov chekini qayta chiqarish, qayta ochish (keyin hamma amallar ishlaydi)
      const print = t && !t.cancelled && t.payment && can('bill.print')
        ? printCtl({ tabId: t.id }, 'kc-btn is-print')
        : btn('🖨', 'Chop etish', null, { disabled: true, cls: 'is-print' });
      return bar.replaceChildren(
        btn('✎', 'Ko‘rish', () => t && open(t), { disabled: !t, cls: 'is-open' }),
        el('span', { className: 'kc-gap' }),
        print,
        btn('↩', t?.cancelled ? 'Chekni tiklash' : 'Qayta ochish', () => t && reopenTabDialog(t), { disabled: !t || !can('tab.reopen') || Boolean(t.mergedInto), cls: 'is-pay is-reopen' }));
    }
    const payBtn = btn('💵', 'To‘lash', null, { disabled: !t || !can('tab.pay'), cls: 'is-pay' });
    payBtn.addEventListener('click', () => t && payTab(t, payBtn, () => { S.sel = ''; load(); }));
    const print = t && can('bill.print') && t.rounds.some((o) => o.status === 'qabul')
      ? printCtl({ tabId: t.id }, 'kc-btn is-print')
      : btn('🖨', 'Chop etish', null, { disabled: true, cls: 'is-print' });
    bar.replaceChildren(
      btn('⋮', 'Amallar', () => t && openTabActions(t, { meId: `tg:${profile?.id}`, onChanged: (r, a) => { poll(); if (a === 'split') S.sel = r.tab.id; load(); }, extra: kassaExtra(t) }), { disabled: !t, cls: 'is-more' }),
      btn('✕', 'Chek o‘chirish', () => t && cancelTabDialog(t), { disabled: !t || !can('tab.cancel'), cls: 'is-cancel' }),
      btn('✎', 'Ochish', () => t && open(t), { disabled: !t, cls: 'is-open' }),
      el('span', { className: 'kc-gap' }),
      print, payBtn);
  }
  const when = (iso) => (state.histDays > 1 && iso && new Date(iso).toDateString() !== new Date().toDateString() ? `${new Date(iso).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })} ` : '');
  function paint() {
    if (!tbody.isConnected && tabs.length) return;
    paintChips();
    paintHead();
    const list = shown();
    tbody.replaceChildren(...(list.length ? list.map((t) => {
      const billed = !closed && billedOf(t);
      const on = t.id === S.sel;
      const tr = el('tr', { className: `kc-row${on ? ' is-on' : ''}${billed ? ' is-billed' : ''}${t.pending && !closed ? ' has-pending' : ''}${t.cancelled ? ' is-cancelled' : ''}`, tabIndex: 0, ariaSelected: String(on) },
        el('td', { className: 'is-no', textContent: t.number || '—' }),
        el('td', {}, placeText(t), t.kind === 'saboy' ? el('small', { className: 'kc-tag', textContent: '↗ o‘zim bilan' }) : '',
          closed && t.cancelled ? el('small', { className: 'kc-tag is-new', textContent: '🗑 o‘chirilgan' }) : '',
          closed && t.mergedInto ? el('small', { className: 'kc-tag', textContent: 'qo‘shilgan' }) : '',
          closed && t.payment?.label ? el('small', { className: 'kc-tag is-pay', textContent: t.payment.label }) : '',
          !closed && kpDraftCount(t.id) ? el('small', { className: 'kc-tag is-draft', textContent: '✎ yuborilmagan' }) : '', !closed && t.pending ? el('small', { className: 'kc-tag is-new', textContent: 'yangi' }) : '',
          !closed && t.call && !t.call.ack ? el('small', { className: 'kc-tag is-new', textContent: t.call.kind === 'bill' ? '🧾 hisob so‘radi' : '🔔' }) : ''),
        el('td', { className: t.waiterName ? '' : 'muted', textContent: t.waiterName || '—' }),
        closed
          ? el('td', { className: 'is-num' }, el('small', { className: 'kc-from', textContent: `${fmtTime(t.openedAt)} –` }), `${when(t.closedAt)}${fmtTime(t.closedAt)}`)
          : el('td', { className: 'is-num' }, billed ? el('small', { className: 'kc-billed', textContent: fmtTime(t.billPrintedAt) }) : '', fmtTime(t.openedAt)),
        el('td', { className: 'is-num is-sum', textContent: money(closed ? sumOf(t) : t.total) }));
      tr.addEventListener('click', () => {
        if (S.sel === t.id && tr.classList.contains('is-on')) return open(t); // ikkinchi bosish — ochiladi
        S.sel = t.id;
        paint();
      });
      tr.addEventListener('dblclick', () => open(t));
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(t); });
      return tr;
    }) : [el('tr', {}, el('td', { colSpan: 5, className: 'kc-empty', textContent: tabs.length ? 'Topilmadi' : closed ? 'Bu davrda yopilgan chek yo‘q' : 'Ochiq chek yo‘q — “+ Qo‘shish” yoki “Stol”' }))]));
    // yopilganlarda jami — faqat to'langanlar (o'chirilgan va qo'shilganlar emas)
    totalEl.textContent = money(list.reduce((s2, t) => s2 + (closed ? (t.cancelled || t.mergedInto ? 0 : t.total || 0) : t.total || 0), 0));
    paintDetail();
    paintBar();
  }
  search.addEventListener('input', () => {
    S.q = search.value;
    paint();
  });
  async function load() {
    stopView();
    try {
      ({ items: tabs } = await api(closed ? `/api/kassa/tabs?scope=closed&days=${state.histDays}` : '/api/kassa/tabs'));
      for (const t of tabs) rememberTab(t);
    } catch (e) {
      if (gate(e)) return;
      return tbody.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'form-error', textContent: e.message })));
    }
    if (!tbody.isConnected) return;
    if (S.sel && !tabs.some((t) => t.id === S.sel)) S.sel = '';
    paint();
    if (closed) return;
    api(withP('/api/kassa/shift?brief=1')).then((r) => paintShiftBar(shiftBar, r, { warnOnly: true })).catch(() => {});
    viewTimer = setTimeout(load, nextDelay());
    viewReload = () => tbody.isConnected && !document.querySelector('dialog[open]') && load();
  }
  screenHead('cheklar', { title: closed ? 'Yopilgan cheklar' : 'Ochiq cheklar', sub: (siteInfo.name || '').toUpperCase() });
  app.replaceChildren(el('div', { className: `kc${closed ? ' is-closed' : ''}` },
    shiftBar,
    strip || '',
    el('div', { className: 'kc-body' },
      el('section', { className: 'kc-list' },
        el('div', { className: 'kc-tools' }, seg(), search, chips),
        el('div', { className: 'kc-table-wrap' }, el('table', { className: 'kc-table' }, thead, tbody)),
        el('div', { className: 'kc-total' }, el('span', { textContent: closed ? '💵 TO‘LANGAN' : '💵 JAMI' }), totalEl)),
      detail),
    bar));
  tbody.append(el('tr', {}, el('td', { colSpan: 5, className: 'kc-empty', textContent: 'Yuklanmoqda…' })));
  await load();
}

/* ───────── Stollar ───────── */
function alertsStrip(onChange) {
  const box = el('div', { className: 'k-alerts' });
  box.paint = () => {
    const pending = live.items.filter((o) => o.status === 'yangi');
    box.replaceChildren(
      ...live.calls.map((c) => el('div', { className: `k-alert is-call is-${c.kind}` },
        el('span', { className: 'k-alert-icon', textContent: c.kind === 'bill' ? '🧾' : '🔔', ariaHidden: 'true' }),
        el('button', { type: 'button', className: 'k-alert-main', onclick: () => (location.hash = `hisob=${c.tabId}`) },
          el('strong', { textContent: c.tableLabel }), el('span', { textContent: `${c.label} · ${ago(c.at)}` })),
        el('button', { type: 'button', className: 'btn btn-small btn-ghost', textContent: 'Ko‘rdim', onclick: async (e) => {
          e.currentTarget.disabled = true;
          await api(`/api/staff/calls/${c.tabId}/ack`, { method: 'POST', body: '{}' }).catch(() => {});
          await poll();
        } }))),
      ...pending.map((o) => {
        const delivery = o.mode === 'delivery';
        const btn = el('button', { type: 'button', className: 'btn btn-small btn-accept', textContent: delivery ? 'To‘lov va qabul' : 'Qabul', hidden: !can('order.accept') });
        btn.addEventListener('click', async () => {
          if (delivery) return viewOrder(o.id);
          if (await acceptQuick(o.id, btn)) onChange?.();
        });
        return el('div', { className: 'k-alert is-new' },
          el('span', { className: 'k-alert-icon', textContent: o.mode === 'delivery' ? '🛵' : '🆕', ariaHidden: 'true' }),
          el('button', { type: 'button', className: 'k-alert-main', onclick: () => viewOrder(o.id) },
            el('strong', { textContent: `#${o.number} · ${whereOf(o).replace('🛵 ', '')}` }),
            el('span', { textContent: `${o.items.slice(0, 2).map((i) => `${qtyText(i)} ${i.name}`).join(', ')}${o.items.length > 2 ? '…' : ''} · ${formatPrice(o.total)} · ${ago(o.createdAt)}` })),
          btn);
      }));
  };
  box.paint();
  return box;
}

async function viewFloor() {
  const box = el('div', { className: 'floor' });
  let data = null;
  const newOrder = (t) => (can('order.create') ? (location.hash = `yangi=${t.id}`) : alert('Buyurtma kiritishga ruxsatingiz yo‘q.'));
  // stol: katta raqam; band — ko'k, pastida ofitsiant; chek chiqqan — qizil; tasdiqlanmagan buyurtma — qizil nuqta
  const tableBtn = (t, hall = '') => numTile(t, {
    onclick: () => (t.tab ? (location.hash = `hisob=${t.tab.id}`) : newOrder(t)),
    cls: `${t.tab?.billPrinted ? ' is-billed' : ''}${t.tab?.pending ? ' has-pending' : ''}${t.tab?.kind === 'saboy' ? ' is-saboy' : ''}${kpDraftCount(t.tab ? t.tab.id : `new:${t.id}`) ? ' has-draft' : ''}`,
    waiter: t.tab?.waiterName || '',
    hall,
    title: [hall, t.name, t.tab ? `${money(t.tab.total)} so‘m${t.tab.guests ? ` · ${t.tab.guests} kishi` : ''}` : 'bo‘sh — yangi buyurtma'].filter(Boolean).join(' · '),
    badges: [
      t.tab?.kind === 'saboy' ? el('span', { className: 'mt-ico', textContent: '🥡', ariaHidden: 'true' }) : '',
      t.tab?.splits ? el('span', { className: 'mt-ico', textContent: `✂${t.tab.splits}`, title: `+${t.tab.splits} chek` }) : '',
      t.tab?.call && !t.tab.call.ack ? el('span', { className: 'mt-bell', textContent: t.tab.call.kind === 'bill' ? '🧾' : '🔔' }) : '',
      t.tab?.pending ? el('span', { className: 'floor-dot', ariaLabel: 'yangi buyurtma bor' }) : '',
    ],
  });
  const key = () => (floorBy === 'waiter' ? waiterKey : hallKey);
  const head = () => screenHead('stollar', { title: floorBy === 'waiter' ? 'Ofitsiantlar' : 'Zal', sub: data ? floorTitle(data, key(), floorBy).toUpperCase() : '' });
  function paint() {
    if (!data || !box.isConnected) return;
    head();
    box.replaceChildren(!data.halls.length && !data.loose.length ? el('p', { className: 'empty-line', textContent: 'Stollar hali kiritilmagan va ochiq hisob yo‘q.' })
      : floorLayout({ data, key: key(), tableBtn, look: 'mison', by: floorBy, onKey: (k) => {
        if (floorBy === 'waiter') waiterKey = k;
        else setHall(k);
        paint();
      } }));
    for (const b of bar.querySelectorAll('[data-by]')) b.classList.toggle('is-on', b.dataset.by === floorBy);
  }
  async function load() {
    stopView();
    checkShift().then(relock);
    try {
      data = await api(withP('/api/staff/tables'));
    } catch (e) {
      if (gate(e)) return;
      return box.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
    if (!box.isConnected) return;
    const sc = [box.querySelector('.floor2-main')?.scrollTop || 0, box.querySelector('.floor-halls')?.scrollTop || 0];
    paint();
    // yangilanganda surilgan joy saqlanadi
    const m = box.querySelector('.floor2-main');
    const h = box.querySelector('.floor-halls');
    if (m) m.scrollTop = sc[0];
    if (h) h.scrollTop = sc[1];
    viewTimer = setTimeout(load, nextDelay());
    viewReload = () => box.isConnected && load();
  }
  const barBtn = (icon, label, onclick, { cls = '', by = '', disabled = false } = {}) => {
    const b = el('button', { type: 'button', className: `kc-btn${cls ? ` ${cls}` : ''}`, title: label, disabled, onclick },
      el('b', { textContent: icon, ariaHidden: 'true' }), el('span', { textContent: label }));
    if (by) b.dataset.by = by;
    return b;
  };
  const by = (v) => () => {
    if (floorBy === v) return;
    floorBy = v;
    box.querySelector('.floor2-main')?.scrollTo(0, 0);
    paint();
  };
  const bar = el('footer', { className: 'kc-bar kf-bar' },
    barBtn('‹', 'Cheklar', () => { location.hash = 'cheklar'; }, { cls: 'is-back' }),
    barBtn('🪑', 'Stollar', by('hall'), { cls: 'is-tab', by: 'hall' }),
    barBtn('👥', 'Ofitsiantlar', by('waiter'), { cls: 'is-tab', by: 'waiter' }),
    can('order.create') ? barBtn('+', 'Yangi buyurtma', () => newOrderPicker(), { cls: 'is-new' }) : '',
    el('span', { className: 'kc-gap' }),
    barBtn('💡', 'Stol rangi', colorsDialog, { cls: 'is-colors' }));
  head();
  app.replaceChildren(el('div', { className: 'kf' }, box, bar));
  box.append(el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  await load();
}

// Stol ranglari nimani bildiradi
function colorsDialog() {
  const s = (cls, no, waiter, text) => el('div', { className: 'kf-color' },
    el('span', { className: `floor-table mt${cls}` }, el('span', { className: 'mt-no', textContent: no }), waiter ? el('span', { className: 'mt-waiter', textContent: waiter }) : ''),
    el('span', { textContent: text }));
  toolDialog('Stol ranglari', el('div', { className: 'kf-colors' },
    s('', '1', '', 'Bo‘sh stol — bosilsa, yangi buyurtma'),
    s(' is-busy', '2', 'Ofitsiant', 'Band — pastida ofitsiant ismi'),
    s(' is-busy is-billed', '3', 'Ofitsiant', 'Hisob cheki chiqarilgan'),
    s(' is-busy has-pending', '4', 'Ofitsiant', 'Tasdiqlanmagan yangi buyurtma bor (qizil nuqta)'),
    s(' has-draft', '5', '', 'Kassada yozilgan, hali yuborilmagan taom bor'),
    s(' is-busy is-mison', '6', 'Ofitsiant', 'Mison kassasining o‘zida ochilgan hisob')));
}

// Smena holati (stollar tepasida): ochilmagan bo'lsa — ogohlantirish va "Smena ochish"
/* ───────── Smena qulfi: kassa smena ochish bilan boshlanadi ─────────
   Admin → To'lovlar → "Kassa smena ochish bilan boshlansin" (standart: yoqilgan). Smena yopiq bo'lsa kassa
   sahifasi (kompyuter dasturi ham) faqat "Smenani ochish" oynasini ko'rsatadi; "Smena" va "Sozlamalar" ochiq qoladi. */
const SHIFT = { known: false, open: false, gate: false };
function noteShift(r) {
  if (!r) return;
  SHIFT.known = true;
  SHIFT.open = Boolean(r.current) && r.current.status !== 'closed';
  SHIFT.gate = r.gate === true;
}
async function checkShift() {
  try {
    noteShift(await api(withP('/api/kassa/shift?brief=1')));
  } catch {}
}
const shiftLocked = (tab = currentTab()) => SHIFT.gate && SHIFT.known && !SHIFT.open && !['smena', 'sozlamalar', 'taomlar'].includes(tab);
// ochiq turgan oynada smena yopilib qolsa (boshqa kassada Z) — qulf oynasiga
const relock = () => shiftLocked() && !document.querySelector('dialog[open]') && route();

function viewShiftGate() {
  stopView();
  onLive = null;
  $('#kassa-tabs').hidden = true;
  screenHead('');
  const cash = el('input', { id: 'gate-cash', type: 'text', inputMode: 'numeric', autocomplete: 'off', placeholder: '0', className: 'gate-cash', ariaLabel: 'Boshlang‘ich naqd' });
  cash.addEventListener('input', () => {
    const d = cash.value.replace(/\D/g, '').slice(0, 10);
    cash.value = d ? String(Number(d)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : '';
  });
  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const go = el('button', { type: 'submit', className: 'btn btn-pay btn-wide gate-open', textContent: 'Smenani ochish' });
  const form = el('form', { className: 'gate-form', noValidate: true },
    el('label', { htmlFor: 'gate-cash', textContent: 'Kassadagi boshlang‘ich naqd (mayda pul)' }),
    el('div', { className: 'gate-cash-row' }, cash, el('span', { textContent: 'so‘m' })), err, go);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    go.disabled = true;
    go.textContent = 'Ochilmoqda…';
    try {
      const r = await api('/api/kassa/shift/open', { method: 'POST', body: JSON.stringify({ openingCash: Number(cash.value.replace(/\D/g, '')) || 0 }) });
      Object.assign(SHIFT, { known: true, open: true });
      toastDone(`Smena #${r.shift?.number || ''} ochildi`);
      route();
    } catch (ex) {
      if (gate(ex)) return;
      if (ex.status === 409) { // boshqa kassa allaqachon ochgan
        await checkShift();
        if (!shiftLocked()) return route();
      }
      err.textContent = ex.message;
      err.hidden = false;
      go.disabled = false;
      go.textContent = 'Smenani ochish';
    }
  });
  const link = (label, onclick) => el('button', { type: 'button', className: 'btn-link', textContent: label, onclick });
  app.replaceChildren(el('div', { className: 'shift-gate' },
    el('div', { className: 'shift-gate-card' },
      el('span', { className: 'shift-gate-icon', ariaHidden: 'true', textContent: '🔒' }),
      el('h1', { textContent: 'Smena yopiq' }),
      el('p', { className: 'muted', textContent: `${profile?.name ? `${profile.name}, k` : 'K'}assada ishlash uchun avval smenani oching.` }),
      can('shift.open') ? form : el('p', { className: 'notice', textContent: 'Smenani ochishga ruxsatingiz yo‘q — kassir yoki admin ochsin. Ochilishi bilan kassa o‘zi ishga tushadi.' }),
      el('div', { className: 'shift-gate-links' },
        canAny('reports.view', 'shift.close') ? link('Oldingi smenalar', () => { location.hash = 'smena'; }) : '',
        link('⚙ Sozlamalar', () => { location.hash = 'sozlamalar'; }),
        link('🔁 Boshqa xodim', () => logout())))));
  // boshqa kassada ochilsa — shu yerda ham o'zi ochiladi (yozilgan summa o'chmaydi)
  const wait = async () => {
    await checkShift();
    if (!app.contains(form) && !app.querySelector('.shift-gate')) return;
    if (!shiftLocked()) return route();
    viewTimer = setTimeout(wait, 20_000);
  };
  viewTimer = setTimeout(wait, 20_000);
  setTimeout(() => cash.isConnected && cash.focus({ preventScroll: true }), 60);
}

function paintShiftBar(bar, r, { warnOnly = false } = {}) {
  noteShift(r);
  if (relock()) return;
  if (!bar.isConnected) return;
  const c = r.current;
  bar.hidden = warnOnly && Boolean(c); // ochiq cheklarda faqat smena ochilmagan bo'lsa ko'rinadi
  if (bar.hidden) return;
  bar.className = `shift-bar${c ? '' : ' is-warn'}`;
  bar.replaceChildren(
    el('span', { textContent: c ? `🟢 Smena #${c.number} · ${fmtTime(c.openedAt)} dan · ${c.openedByName}${c.auto ? ' (o‘zi ochildi)' : ''}` : `⚠️ Smena ochilmagan${r.required ? ' — to‘lov olinmaydi' : ' — birinchi to‘lov smenani o‘zi ochadi'}` }),
    canAny('shift.open', 'shift.close', 'shift.cash', 'reports.view') ? el('a', { className: 'btn btn-small btn-ghost', href: '#smena', textContent: c ? 'Smena' : 'Smena ochish' }) : '');
}

/* ───────── Stol hisobi: hisobni yopish oynasi ─────────
   Yuqorida — asboblar paneli (+ buyurtma, saboy, chegirma, xizmat haqi, ofitsiant, ko'chirish, birlashtirish);
   ⚙ Sozlamalar — hisob ichida emas, sarlavhadagi alohida tugma (Stollar, Smena, Tarix yonida);
   chapda — barcha ochiq stollar (raqami, zali, ofitsianti, summasi); o'ngda — tanlangan stol buyurtmalari;
   pastda — "Chek chiqarish" (kassa printeri) va "To'lov" (usulni tanlash → tasdiqlash → hisob yopiladi). */
// "Стол 5" → "5", "Стол 5 + Стол 6" → "5+6", saboy → 🥡
// bo'lingan chek: "Стол 5 · 2-chek" → "5/2"
const tableNo = (t) => {
  const n = t.kind === 'saboy' ? '🥡' : String(t.tableLabel || '').replace(/ · \d+-chek$/, '').split(' + ').map((x) => (x.match(/(\d+[a-zA-Zа-яА-Я]?)\s*$/) || [])[1] || x.slice(0, 3)).join('+');
  return t.splitNo ? `${n}/${t.splitNo}` : n;
};
const billedOf = (t) => {
  const last = (t.rounds || []).reduce((m, r) => (r.createdAt > m ? r.createdAt : m), '');
  return Boolean(t.billPrintedAt && t.billPrintedAt >= last);
};
// "Asosiy zal · Стол 5" → "Стол 5" (zal alohida ko'rsatiladi)
const shortLabel = (t) => (t.hall && String(t.tableLabel).startsWith(`${t.hall} · `) ? t.tableLabel.slice(t.hall.length + 3) : t.tableLabel);
// "ZAL / Stol 3"; kabina, hovli, karavat, ayvon — nomining o'zida bor ("Kabina 3") — zal qayta yozilmaydi
const placeText = (t) => {
  const s = shortLabel(t) || '';
  const h = String(t.hall || '');
  return h && !s.toLowerCase().startsWith(h.toLowerCase().slice(0, 4)) ? `${h.toUpperCase()} / ${s}` : s;
};
const byTable = (a, b) => String(a.hall || '').localeCompare(String(b.hall || ''), 'ru') || String(a.tableLabel).localeCompare(String(b.tableLabel), 'ru', { numeric: true });

const kgNum = (q) => String(Math.round(q * 1000) / 1000).replace('.', ',');

function toolDialog(title, body) {
  const dlg = el('dialog', { className: 'k-dlg' },
    el('div', { className: 'k-dlg-head' }, el('h2', { textContent: title }),
      el('button', { type: 'button', className: 'k-dlg-x', ariaLabel: 'Yopish', textContent: '×', onclick: () => dlg.close() })),
    el('div', { className: 'k-dlg-body' }, body));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

// eskirgan javob ekranni bosib ketmasligi uchun: har bir ko'rinish o'z raqamini oladi
// Ro'yxatdagi cheklar to'liq keladi — chek bosilganda shu nusxadan darhol ochiladi (internet sekin bo'lsa ham),
// serverdagi eng yangi holati fonda olinadi: farq bo'lsa ekran yangilanadi. To'lov yangi holat kelgach ochiladi.
const TAB_CACHE = new Map(); // id → { tab, at }
const TAB_CACHE_MS = 5 * 60_000;
const rememberTab = (t) => t?.id && !t.isNew && TAB_CACHE.set(t.id, { tab: t, at: Date.now() });
let renderSeq = 0;
// opts.cache — ro'yxatdan ochilganda (nusxadan darhol); opts.preset — tayyor ma'lumot bilan qayta chizish
async function viewTab(id, { cache = false, preset = null } = {}) {
  stopView();
  onLive = null;
  const seq = ++renderSeq;
  let tab;
  let syncing = null; // nusxadan ochilgan bo'lsa — serverdan yangi holat (true — o'zgargan, ekran qayta chizildi)
  let floor = { halls: [] };
  // yangi buyurtma (bo'sh stol yoki saboy): hisob hali yo'q — chek bo'sh, birinchi "Oshxonaga yuborish" hisobni ochadi
  const isNewId = String(id).startsWith('new:');
  try {
    if (isNewId) {
      floor = await api('/api/staff/tables').catch(() => ({ halls: [] }));
      const tid = String(id).slice(4);
      const saboy = tid === 'saboy';
      let hall = '';
      let name = saboy ? 'Saboy (olib ketish)' : '';
      let label = '';
      for (const h of floor.halls || []) for (const t of h.tables) if (String(t.id) === tid) { hall = h.name; name = t.name; label = t.label || ''; }
      if (!name) throw new Error('Stol topilmadi');
      const busy = (floor.halls || []).flatMap((h) => h.tables).find((t) => String(t.id) === tid && t.tab);
      if (busy) return void (location.hash = `hisob=${busy.tab.id}`); // boshqa kassa/ofitsiant ochib qo'ygan
      tab = { id, isNew: true, newTarget: saboy ? 'saboy' : 'table', tableId: saboy ? '' : tid, status: 'open', kind: saboy ? 'saboy' : 'table', rounds: [], subtotal: 0, total: 0, pending: 0, service: 0, servicePct: 0, discountAmt: 0,
        hall, tableLabel: label || (hall ? `${hall} · ${name}` : name), openedAt: new Date().toISOString() };
    } else if (preset) {
      tab = preset;
    } else {
      const hit = cache ? TAB_CACHE.get(String(id)) : null;
      if (hit && Date.now() - hit.at < TAB_CACHE_MS) {
        tab = hit.tab;
        const before = JSON.stringify(hit.tab);
        syncing = api(`/api/kassa/tabs/${encodeURIComponent(id)}`).then(({ tab: fresh }) => {
          rememberTab(fresh);
          if (seq !== renderSeq || JSON.stringify(fresh) === before) return false;
          if (document.querySelector('dialog[open]')) return false; // ochiq oynani buzmaymiz (amaldan keyin baribir yangilanadi)
          viewTab(id, { preset: fresh });
          return true;
        }, (e) => {
          if (seq !== renderSeq) return false;
          if (e.status === 404 || e.status === 403) {
            TAB_CACHE.delete(String(id));
            viewTab(id);
            return true;
          }
          return false; // internet yo'q — nusxa ko'rinib turadi
        });
      } else {
        ({ tab } = await api(`/api/kassa/tabs/${encodeURIComponent(id)}`));
        rememberTab(tab);
      }
    }
  } catch (e) {
    if (seq !== renderSeq) return;
    return gate(e) || app.replaceChildren(el('div', { className: 'empty-state' }, el('h2', { textContent: e.message }), backTo('cheklar')));
  }
  if (seq !== renderSeq) return;
  if (preset) rememberTab(tab);
  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const act = async (btn, path, body, after) => {
    err.hidden = true;
    btn.disabled = true;
    try {
      const r = await api(`/api/kassa/tabs/${tab.id}/${path}`, { method: 'POST', body: JSON.stringify(body || {}) });
      document.querySelectorAll('dialog.k-dlg[open]').forEach((d) => d.close());
      after ? after(r) : viewTab(tab.id);
    } catch (e) {
      if (gate(e)) return;
      const dErr = btn.closest('dialog')?.querySelector('.form-error');
      (dErr || err).textContent = e.message;
      (dErr || err).hidden = false;
      btn.disabled = false;
    }
  };
  const isOpen = tab.status === 'open';
  const billed = billedOf(tab);
  const pendingRounds = tab.rounds.filter((o) => o.status === 'yangi');

  /* — to'lov — */
  const closeBtn = el('button', { type: 'button', className: 'btn btn-pay' }, el('span', { textContent: '✓ To‘lov' }), el('em', { textContent: formatPrice(tab.total) }));
  closeBtn.addEventListener('click', async () => {
    if (syncing) {
      // nusxadan ochilgan — to'lovdan oldin serverdagi aniq summa kerak
      closeBtn.disabled = true;
      const changed = await syncing;
      closeBtn.disabled = false;
      if (changed) return; // ekran yangi ma'lumot bilan qayta chizildi — kassir summani ko'rib qayta bosadi
    }
    const pay = await payDialog({ title: tab.tableLabel, total: tab.total, pending: tab.pending });
    if (!pay) return;
    // Click Pass bir necha soniya oladi — tugma holatni ko'rsatadi
    const label = closeBtn.firstChild.textContent;
    if (pay.payment?.qr) closeBtn.firstChild.textContent = '⏳ Click tekshirilmoqda…';
    await act(closeBtn, 'close', pay, (r) => {
      if (r.print?.printed && r.print.self) printHere();
      const change = r.tab.payment?.change ? ` · qaytim ${formatPrice(r.tab.payment.change)}` : '';
      toastDone(`${tab.tableLabel} yopildi · ${formatPrice(tab.total)} · ${r.tab.payment?.label || ''}${change}${r.print?.printed ? ' · chek chiqyapti' : ''}`);
      location.hash = 'cheklar';
    });
    closeBtn.firstChild.textContent = label;
  });
  const after = () => {
    poll();
    viewTab(tab.id);
  };

  /* — ⋮ amallar: buyurtmani o'zgartirish (ofitsiant oynasidagi bilan bir xil) + kassaga xos: olib tashlash, chekni o'chirish — */
  const canAdd = isOpen && can('order.create');
  const actChanged = (r, a) => {
    poll();
    if (a === 'split') location.hash = `hisob=${r.tab.id}`;
    else viewTab(tab.id);
  };
  const actions = (start = '') => (tab.isNew ? toastDone('Avval taom yuboring — keyin chek ochiladi') : openTabActions(tab, { meId: `tg:${profile?.id}`, start, onChanged: actChanged, extra: kassaExtra(tab) }));

  /* — yuborilmagan taomlar (menyudan bosilganlar) va tanlangan qator — */
  const draft = draftOf(tab.id);
  let sel = KP_SEL.get(tab.id) || null; // { kind: 'd', uid } | { kind: 's', oid, idx }
  const setSel = (v) => {
    sel = v;
    KP_SEL.set(tab.id, v);
    paintCheck();
  };
  const selDraft = () => (sel?.kind === 'd' ? draft.find((l) => l.uid === sel.uid) || null : null);
  const selSent = () => {
    if (sel?.kind !== 's') return null;
    const o = tab.rounds.find((x) => x.id === sel.oid);
    const i = o?.items.find((x) => x.idx === sel.idx);
    return o && i ? { o, i } : null;
  };
  const draftTotal = () => draft.reduce((s2, l) => s2 + kpLineSum(l), 0);
  let takeawayDraft = KP_SABOY.get(tab.id) || false;
  let commentDraft = KP_NOTE.get(tab.id) || '';
  const busyFlag = { sending: false };
  const sendBtn = el('button', { type: 'button', className: 'kp-bar-btn is-send' });
  // then: 'home' — yuborilgach asosiy "Ochiq cheklar"ga qaytadi; 'stay' — shu chekda qoladi (masalan, to'lovdan oldin);
  // 'none' — hech qayerga (chiqib ketishda — o'zi boradi)
  const send = async ({ then = 'home' } = {}) => {
    if (!draft.length || busyFlag.sending) return false;
    busyFlag.sending = true;
    err.hidden = true;
    sendBtn.disabled = true;
    try {
      const r = await sendDraft(tab, draft, { takeaway: tab.kind === 'saboy' ? false : takeawayDraft, comment: commentDraft });
      clearDraft(tab.id);
      KP_SABOY.delete(tab.id);
      KP_NOTE.delete(tab.id);
      KP_SEL.delete(tab.id);
      toastDone(`${tab.tableLabel}: oshxonaga yuborildi`);
      poll();
      if (then === 'home') location.hash = 'cheklar';
      else if (then === 'stay') {
        if (tab.isNew && r.tabId) location.hash = `hisob=${r.tabId}`;
        else viewTab(tab.id);
      }
      return true;
    } catch (e) {
      if (gate(e)) return false;
      err.textContent = e.message;
      err.hidden = false;
      paintCheck();
      return false;
    } finally {
      busyFlag.sending = false;
    }
  };
  sendBtn.addEventListener('click', () => send());
  // boshqa joyga o'tishdan oldin: yuborilmagan taom bo'lsa — so'raladi
  const leave = async (go) => {
    if (!draft.length) return go();
    const v = await choiceDialog(`Yuborilmagan ${kpDraftCount(tab.id)} ta taom bor`, 'Ular shu stolda saqlanib turadi, lekin oshxonaga hali bormagan.', [['send', '🍳 Yuborish va o‘tish', 'btn-pay'], ['keep', 'Saqlab o‘tish', ''], ['stay', 'Qolish', 'btn-ghost']]);
    if (v === 'send') {
      if (await send({ then: 'none' })) go();
    } else if (v === 'keep') go();
  };
  KP_LEAVE.fn = leave;

  /* — chek (chapda) — */
  const linesBox = el('ul', { className: 'kp-lines', ariaLabel: 'Chek qatorlari' });
  const sumsBox = el('div', { className: 'kp-sums' });
  const keysBox = el('div', { className: 'kp-keys', role: 'toolbar', ariaLabel: 'Tanlangan qator' });
  const line = ({ q, name, sub = [], sum, time = '', cls = '', on = false, onclick = null, uid = '' }) => {
    const node = el(onclick ? 'button' : 'div', { type: onclick ? 'button' : undefined, className: `kp-line${cls}${on ? ' is-sel' : ''}`, ariaPressed: onclick ? String(on) : undefined, onclick },
      el('span', { className: 'kp-line-q', textContent: q }),
      el('span', { className: 'kp-line-n' }, el('span', { textContent: name }), ...sub.filter(Boolean).map((t) => (t instanceof Node ? t : el('small', { textContent: t })))),
      el('span', { className: 'kp-line-s' }, el('b', { textContent: money(sum) }), time ? el('small', { textContent: time }) : ''));
    if (uid) node.dataset.uid = uid;
    return el('li', {}, node);
  };
  const qBox = (i) => qn(i.qty);
  function paintCheck() {
    const rowsOut = [];
    for (const o of tab.rounds) {
      if (o.status !== 'qabul') rowsOut.push(el('li', { className: `kp-round is-${o.status}` }, el('button', { type: 'button', className: 'kp-round-head', onclick: () => viewOrder(o.id, () => viewTab(tab.id)) },
        el('b', { textContent: `#${o.number}` }), el('span', { className: `status-chip ${STATUS_CLASS[o.status] || ''}`, textContent: ROUND_LABEL[o.status] || o.status }), el('span', { className: 'kp-round-sum', textContent: money(o.total) }))));
      for (const i of o.items) {
        const on = sel?.kind === 's' && sel.oid === o.id && sel.idx === i.idx;
        rowsOut.push(line({
          q: qBox(i), name: i.name, sum: i.sum, time: fmtTime(o.createdAt), on, cls: `${o.takeaway && tab.kind !== 'saboy' ? ' is-takeaway' : ''}${o.status === 'yangi' ? ' is-wait' : ''}`,
          sub: [showKg(i) ? 'kg' : '', i.mods?.length ? modsLine(i.mods) : '', i.note ? el('small', { className: 'line-note', textContent: `💬 ${i.note}` }) : '', i.taken ? el('small', { className: 'line-taken', textContent: '✓ olindi' }) : '', o.takeaway && tab.kind !== 'saboy' ? '🥡 saboy' : ''],
          onclick: () => setSel(on ? null : { kind: 's', oid: o.id, idx: i.idx }),
        }));
      }
      for (const v of o.voided || []) rowsOut.push(line({ q: qn(v.qty), name: v.name, sub: [v.reason ? `olib tashlandi: ${v.reason}` : 'olib tashlandi'], sum: v.sum, cls: ' is-void' }));
      for (const m of o.moved || []) rowsOut.push(line({ q: qn(m.qty), name: m.name, sub: [`→ ${m.splitNo ? `${m.splitNo}-chek` : 'boshqa chek'}`], sum: m.sum, cls: ' is-void' }));
    }
    if (draft.length) {
      rowsOut.push(el('li', { className: 'kp-cut', ariaHidden: 'true' }));
      for (const l of draft) {
        const on = sel?.kind === 'd' && sel.uid === l.uid;
        rowsOut.push(line({
          q: qn(l.qty), name: l.name, sum: kpLineSum(l), on, cls: ' is-draft', uid: l.uid, time: 'yangi',
          sub: [l.kg && !l.noUnit ? 'kg' : '', l.modNames, l.amount ? `${formatPrice(l.amount)}lik` : '', l.note ? el('small', { className: 'line-note', textContent: `💬 ${l.note}` }) : '', l.taken ? el('small', { className: 'line-taken', textContent: '✓ olindi' }) : '', takeawayDraft ? '🥡 saboy' : ''],
          onclick: () => setSel(on ? null : { kind: 'd', uid: l.uid }),
        }));
      }
    }
    if (!rowsOut.length) rowsOut.push(el('li', { className: 'kp-empty', textContent: canAdd ? 'Chek bo‘sh — o‘ngdan taom tanlang.' : 'Hali buyurtma yo‘q.' }));
    linesBox.replaceChildren(...rowsOut);
    linesBox.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' });

    const row = (k, v, cls = '') => el('div', { className: cls }, el('dt', { textContent: k }), el('dd', { textContent: v }));
    sumsBox.replaceChildren(
      el('div', { className: 'kp-sums-btns' },
        el('button', { type: 'button', className: 'kp-mini', textContent: 'Chegirma', disabled: !isOpen || tab.isNew || !can('tab.discount'), onclick: () => actions('discount') }),
        el('button', { type: 'button', className: 'kp-mini', textContent: 'Xizmat', disabled: !isOpen || tab.isNew || tab.kind === 'saboy' || !can('tab.service'), onclick: () => actions('service') })),
      el('dl', { className: 'kp-sums-vals' },
        row('Summa', money(tab.subtotal)),
        tab.kind === 'saboy' ? '' : row(`Xizmat (${pctText(tab.servicePct || 0)})`, money(tab.service || 0)),
        row('Chegirma', tab.discountAmt ? `−${money(tab.discountAmt)}` : '0', tab.discountAmt ? 'is-disc' : ''),
        draft.length ? row('Yangi (yuborilmagan)', `+${money(draftTotal())}`, 'is-draft') : '',
        row('Jami', money(tab.total), 'kp-total')));

    // tanlangan qator uchun: 123 ✎ × + −
    const d = selDraft();
    const sn = selSent();
    const editable = sn && sn.o.status === 'qabul' && !sn.o.payment;
    const key = (txt, label, onclick, disabled, cls = '') => el('button', { type: 'button', className: `kp-key-btn${cls ? ` ${cls}` : ''}`, textContent: txt, title: label, ariaLabel: label, disabled: !isOpen || disabled, onclick });
    const sentItem = sn ? menuP.itemById(sn.i.id) : null;
    keysBox.replaceChildren(
      key('123', d?.noUnit || sn?.i.noUnit ? 'Miqdorini yozish' : d?.kg || sn?.i.unit === 'kg' ? 'Og‘irligini yozish' : 'Sonini yozish', async () => {
        if (d) {
          if (d.kg) {
            const v = await kgDialog(d.name, d.qty, d.price, d.amount || 0, { whole: d.kgAll, max: d.kgAll ? 999 : 50 });
            if (!v) return;
            d.qty = v.qty;
            d.amount = v.amount || 0;
          } else {
            const n = await countDialog({ title: d.name, value: d.qty });
            if (!n) return;
            d.qty = n;
          }
          return paintCheck();
        }
        if (sn) {
          const r = await qtyEditDialog(sn.o, sn.i);
          if (!r) return;
          poll();
          viewTab(tab.id);
        }
      }, !(d || (editable && can('order.edit'))), 'is-num'),
      key('✎', 'Oshxonaga izoh (shu taomga)', async () => {
        if (!d) return;
        const v = await noteDialog({ title: `${d.name} — oshxonaga izoh`, value: d.note || '' });
        if (v === null) return;
        d.note = v;
        paintCheck();
      }, !d),
      // "Olindi": ofitsiant/kassir taomni oldin olib ketgan — oshxona chekida "OLINDI", qayta tayyorlanmaydi
      key('✓ Olindi', 'Olindi — oshxona qayta tayyorlamaydi (chekda “OLINDI”)', () => {
        if (!d) return;
        d.taken = !d.taken;
        paintCheck();
      }, !d, `is-taken${d?.taken ? ' is-on' : ''}`),
      key('×', 'Olib tashlash', () => {
        if (d) {
          draft.splice(draft.indexOf(d), 1);
          return setSel(null);
        }
        if (sn) voidItem(sn.o, sn.i, null, { after: () => viewTab(tab.id) });
      }, !(d || (editable && can('order.void'))), 'is-del'),
      key('+', 'Ko‘paytirish', () => {
        if (d) {
          d.qty = Math.min(d.kgAll ? 999 : 50, Math.round((d.qty + (d.kg ? d.step : 1)) * 1000) / 1000);
          d.amount = 0;
          return paintCheck();
        }
        if (sentItem) pick(sentItem);
      }, !(d || (sentItem && canAdd))),
      key('−', 'Kamaytirish', () => {
        if (d) {
          d.amount = 0;
          d.qty = Math.round((d.qty - (d.kg ? d.step : 1)) * 1000) / 1000;
          if (d.qty <= 0 || d.qty < (d.kg && !d.kgAll ? Math.max(d.min, d.step) : d.kg ? 0.01 : 1)) draft.splice(draft.indexOf(d), 1);
          return paintCheck();
        }
        if (sn) voidItem(sn.o, sn.i, null, { after: () => viewTab(tab.id) });
      }, !(d || (editable && can('order.void')))));

    sendBtn.disabled = !draft.length;
    sendBtn.replaceChildren(el('b', { textContent: '🔥', ariaHidden: 'true' }), el('span', { textContent: draft.length ? `Yuborish · ${kpDraftCount(tab.id)}` : 'Yuborish' }));
    sabBtn.classList.toggle('is-on', takeawayDraft);
    sabBtn.ariaPressed = String(takeawayDraft);
    noteBtn.classList.toggle('is-on', Boolean(commentDraft));
  }

  /* — menyu: taomlar va kategoriyalar — */
  const pick = async (item) => {
    if (!canAdd) return;
    const ln = await lineFor(item);
    if (!ln) return;
    ln.uid = ++kpUid;
    const l = addLine(draft, ln);
    if (!l.uid) l.uid = ++kpUid;
    setSel({ kind: 'd', uid: l.uid });
    const node = linesBox.querySelector(`[data-uid="${l.uid}"]`);
    if (node) {
      node.scrollIntoView({ block: 'nearest' });
      node.classList.remove('pos-line-flash');
      void node.offsetWidth;
      node.classList.add('pos-line-flash');
    }
    navigator.vibrate?.(10);
  };
  const menuP = menuPanel({ onPick: pick });
  menuP.ready.then(() => paintCheck());

  /* — chek sarlavhasi: ofitsiant, vaqt, mehmonlar, ↗ saboy, ⋮ amallar — */
  const sabBtn = el('button', { type: 'button', className: 'kp-ico', title: 'O‘zim bilan (saboy) — yangi taomlar olib ketiladi', ariaLabel: 'O‘zim bilan', textContent: '↗', hidden: tab.kind === 'saboy' || !canAdd,
    onclick: () => { takeawayDraft = !takeawayDraft; KP_SABOY.set(tab.id, takeawayDraft); paintCheck(); } });
  const noteBtn = el('button', { type: 'button', className: 'kp-bar-btn', title: 'Butun buyurtmaga izoh (oshxonaga)' }, el('b', { textContent: '👨‍🍳', ariaHidden: 'true' }), el('span', { textContent: 'Oshxonaga izoh' }));
  noteBtn.addEventListener('click', async () => {
    if (!draft.length && !tab.isNew) return actions('kitchen-note');
    const v = await noteDialog({ title: 'Butun buyurtmaga izoh', value: commentDraft, quick: ORDER_NOTES, max: 300 });
    if (v === null) return;
    commentDraft = v;
    KP_NOTE.set(tab.id, v);
    paintCheck();
  });
  const checkHead = el('div', { className: 'kp-check-head' },
    el('span', { className: `kp-waiter${tab.waiterName ? '' : ' is-none'}`, textContent: tab.waiterName || (tab.isNew ? (profile?.name || '') : 'ofitsiant yo‘q') }),
    el('span', { className: 'kp-time', textContent: fmtTime(tab.openedAt) }),
    el('span', { className: 'kp-guests', title: 'Mehmonlar soni' }, '👤 ', String(tab.guests || 1)),
    tab.billPrintedAt ? el('span', { className: 'kp-billed', textContent: `🧾 ${fmtTime(tab.billPrintedAt)}` }) : '',
    el('span', { className: 'kp-gap' }),
    sabBtn,
    el('button', { type: 'button', className: 'kp-ico is-more', title: 'Amallar', ariaLabel: 'Amallar', textContent: '⋮', disabled: tab.isNew, onclick: () => actions() }));

  /* — buyurtma sarlavhasi va qidiruv: tepadagi qatorda (Menyu va Chiqish yonida), Mison kabi — */
  const headTitle = () => screenHead('order', {
    title: tab.isNew ? (tab.kind === 'saboy' ? 'Yangi saboy buyurtma' : 'Yangi buyurtma') : `Buyurtma № ${tab.number || '—'}`,
    sub: `${placeText(tab)}${tab.kind === 'saboy' ? ' · olib ketish' : ''}${!isOpen ? ` · ${tab.cancelled ? 'o‘chirilgan' : 'yopilgan'}` : ''}`,
    more: [isOpen && tab.reopens?.length ? el('p', { className: 'k-reopened', textContent: tab.reopens.map((r) => `↩ ${fmtTime(r.at)} qayta ochildi · ${r.byName} · ${r.reason}${r.payment ? ` · bekor qilingan to‘lov ${formatPrice(r.payment.amount)} (${r.payment.label})` : ''}`).join(' | ') }) : '',
      tab.note ? el('p', { className: 'kp-note', textContent: `🧾 ${tab.note}` }) : ''],
    extra: isOpen ? menuP.search : null,
  });

  /* — pastki panel — */
  const printBox = tab.rounds.some((o) => o.status === 'qabul') && can('bill.print')
    ? printCtl({ tabId: tab.id }, 'kp-bar-btn is-print')
    : el('button', { type: 'button', className: 'kp-bar-btn is-print', disabled: true }, el('b', { textContent: '🖨', ariaHidden: 'true' }), el('span', { textContent: 'Chop etish' }));
  const closedNote = tab.cancelled
    ? `🗑 O‘chirilgan · ${fmtTime(tab.cancelled.at)}${tab.cancelled.byName ? ` · ${tab.cancelled.byName}` : ''} · ${tab.cancelled.reason}`
    : `Yopilgan · ${fmtTime(tab.closedAt)}${tab.closedByName ? ` · ${tab.closedByName}` : ''}${tab.payment ? ` · ${tab.payment.label}${tab.payment.change ? `, qaytim ${formatPrice(tab.payment.change)}` : ''}` : ''}${tab.mergedInto ? ' · boshqa hisobga qo‘shilgan' : ''}`;
  closeBtn.className = 'kp-bar-btn is-pay';
  closeBtn.replaceChildren(el('b', { textContent: '💵', ariaHidden: 'true' }), el('span', { textContent: `To‘lash · ${money(tab.total)}` }));
  if (tab.isNew) closeBtn.disabled = true;
  closeBtn.addEventListener('click', async (e) => {
    if (!draft.length) return;
    e.stopImmediatePropagation();
    const v = await choiceDialog('Yuborilmagan taomlar bor', 'To‘lovdan oldin ular oshxonaga yuborilsinmi (chekka qo‘shiladi)?', [['send', '🔥 Yuborish', 'btn-pay'], ['stay', 'Qaytish', 'btn-ghost']]);
    if (v === 'send') await send({ then: 'stay' });
  }, { capture: true });
  const barBtn = (icon, label, onclick, { disabled = false, cls = '' } = {}) => el('button', { type: 'button', className: `kp-bar-btn${cls ? ` ${cls}` : ''}`, disabled, onclick, title: label },
    el('b', { textContent: icon, ariaHidden: 'true' }), el('span', { textContent: label }));
  const bar = el('footer', { className: 'kp-bar' },
    barBtn('‹', 'Orqaga', () => leave(() => { location.hash = 'cheklar'; }), { cls: 'is-back' }),
    isOpen ? noteBtn : '',
    isOpen ? barBtn('🙍', 'Mijoz', () => actions('customer'), { disabled: tab.isNew || !can('order.create'), cls: 'is-customer' }) : '',
    isOpen ? barBtn('🧾', 'Chekka izoh', () => actions('note'), { disabled: tab.isNew || !can('bill.print') }) : '',
    barBtn('+', 'Yangi buyurtma', () => leave(() => newOrderPicker()), { disabled: !can('order.create'), cls: 'is-new' }),
    el('span', { className: 'kp-bar-gap' }),
    err,
    printBox,
    isOpen ? (can('tab.pay') ? closeBtn : el('span', { className: 'kp-bar-note', textContent: 'To‘lovga ruxsat yo‘q' }))
      : tab.status === 'closed' && can('tab.reopen') ? barBtn('↩', tab.cancelled ? 'Chekni tiklash' : 'Qayta ochish', () => reopenTabDialog(tab), { cls: 'is-pay is-reopen' }) : '',
    isOpen && canAdd ? sendBtn : '');

  const pendingBox = pendingRounds.length ? el('div', { className: 'k-pending' },
    el('p', { textContent: `Tasdiqlanmagan: ${pendingRounds.length} ta · ${formatPrice(tab.pending)}` }),
    ...pendingRounds.map((o) => {
      const btn = el('button', { type: 'button', className: 'btn btn-small btn-accept', textContent: `#${o.number} qabul` });
      btn.addEventListener('click', async () => { if (await acceptQuick(o.id, btn)) viewTab(tab.id); });
      return btn;
    })) : '';
  const check = el('section', { className: 'kp-check print-area' },
    el('div', { className: 'print-only' }, el('h2', { textContent: tab.tableLabel }), el('p', { textContent: new Date().toLocaleString('ru-RU') })),
    checkHead, pendingBox, linesBox, sumsBox, isOpen ? keysBox : '');
  const right = isOpen ? [menuP.items, menuP.cats]
    : [el('section', { className: 'kp-closed' }, el('div', { className: `notice${tab.cancelled ? ' is-bad' : ' is-ok'}`, textContent: closedNote }),
      tab.reopens?.length ? el('p', { className: 'muted small', textContent: tab.reopens.map((r) => `↩ ${fmtTime(r.at)} qayta ochildi · ${r.byName} · ${r.reason}`).join('\n') }) : '',
      el('p', { className: 'muted', textContent: 'Bu hisob yopilgan — menyudan taom qo‘shib bo‘lmaydi.' }))];
  paintCheck();
  const screen = el('div', { className: `kp${isOpen ? '' : ' is-closed'}` }, el('div', { className: 'kp-body' }, check, ...right), bar);
  app.replaceChildren(screen);
  headTitle();
  linesBox.scrollTop = KP_SCROLL.get(tab.id) ?? linesBox.scrollHeight;
  linesBox.addEventListener('scroll', () => KP_SCROLL.set(tab.id, linesBox.scrollTop), { passive: true });
  // boshqa kassa yoki ofitsiant o'zgartirsa — ochiq oyna yo'q bo'lsa darhol yangilanadi
  viewReload = () => {
    if (screen.isConnected && !document.querySelector('dialog[open]')) viewTab(tab.id);
  };
}

// ⋮ amallar ichida kassaga xos qatorlar (ofitsiantda yo'q)
function kassaExtra(tab) {
  const isOpen = tab.status === 'open';
  const hasItems = tab.rounds.some((o) => o.status === 'qabul' && o.items.length);
  return [
    { key: 'void', icon: '−', label: 'Taomni olib tashlash', perm: ['order.void'], value: '', off: hasItems ? '' : 'Qabul qilingan taom yo‘q', run: () => voidPicker(tab) },
    { key: 'cancel', icon: '🗑', label: 'Chekni o‘chirish', perm: ['tab.cancel'], value: '', run: () => cancelTabDialog(tab) },
    ...(!isOpen && tab.status === 'closed' ? [{ key: 'reopen', icon: '↩', label: tab.cancelled ? 'Chekni tiklash' : 'Qayta ochish', perm: ['tab.reopen'], value: '', always: true, run: () => reopenTabDialog(tab) }] : []),
  ];
}

// Yangi buyurtma: bo'sh stolni tanlash (yoki saboy) → buyurtma oynasi
async function newOrderPicker() {
  if (!can('order.create')) return alert('Buyurtma kiritishga ruxsatingiz yo‘q.');
  let data;
  try {
    data = await api(withP('/api/staff/tables'));
  } catch (e) {
    return gate(e) || alert(e.message);
  }
  let dlg = null;
  const go = (h) => {
    dlg?.close();
    location.hash = h;
  };
  const halls = (data.halls || []).map((h) => el('section', { className: 'kn-hall' },
    el('h3', { textContent: h.name }),
    el('div', { className: 'kn-grid' }, h.tables.map((t) => el('button', {
      type: 'button', className: `kn-table${t.tab ? ' is-busy' : ''}`, title: t.tab ? `${t.name} — band (${formatPrice(t.tab.total || 0)})` : t.name,
      onclick: () => go(t.tab ? `hisob=${t.tab.id}` : `yangi=${t.id}`),
    }, el('b', { textContent: t.name }), el('small', { textContent: t.tab ? formatPrice(t.tab.total || 0) : 'bo‘sh' }))))));
  dlg = toolDialog('Yangi buyurtma — stolni tanlang', el('div', { className: 'kn-pick' },
    el('button', { type: 'button', className: 'btn btn-wide kn-saboy', textContent: '↗ O‘zim bilan (saboy)', onclick: () => go('yangi=saboy') }),
    ...(halls.length ? halls : [el('p', { className: 'muted', textContent: 'Stollar kiritilmagan.' })])));
  dlg.classList.add('kn-dlg');
}

// Bir nechta tanlovli savol (yuborilmagan taomlar va h.k.)
function choiceDialog(title, text, opts) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { className: 'pay-dialog kp-choice' });
    let result = null;
    dlg.append(el('h2', { textContent: title }), el('p', { textContent: text }),
      el('div', { className: 'kp-choice-row' }, opts.map(([v, label, cls]) => el('button', { type: 'button', className: `btn ${cls}`, textContent: label, onclick: () => { result = v; dlg.close(); } }))));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(result);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}

/* ───────── Davr tanlash (hisobot va ish haqi) ───────── */
const RANGES = [['bugun', 'Bugun', 0, 0], ['kecha', 'Kecha', 1, 1], ['7', '7 kun', 6, 0], ['30', '30 kun', 29, 0]];
const tday = (n) => new Date(Date.now() + 5 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);
const rangeQuery = (k) => {
  const r = RANGES.find((x) => x[0] === k) || RANGES[0];
  return `from=${tday(r[2])}&to=${tday(r[3])}`;
};
const rangeChips = (cur, on) => el('div', { className: 'chips k-range', role: 'group', ariaLabel: 'Davr' },
  RANGES.map(([k, label]) => el('button', { type: 'button', ariaPressed: String(cur === k), textContent: label, onclick: () => on(k) })));
const repSection = (title, ...body) => el('section', { className: 'k-rep-card' }, el('h2', { textContent: title }), ...body);
// gorizontal ustunlar: nomi, ustun, qiymati (bitta rang — miqdor)
function hbars(list, { value, label, sub }) {
  if (!list.length) return el('p', { className: 'muted', textContent: 'Bu davrda ma’lumot yo‘q.' });
  const max = Math.max(1, ...list.map(value));
  return el('ul', { className: 'k-bars' }, list.map((x) => {
    const bar = el('i');
    bar.style.width = `${Math.max(2, Math.round((value(x) / max) * 100))}%`;
    return el('li', {},
      el('span', { className: 'k-bar-label' }, el('b', { textContent: label(x) }), sub ? el('small', { textContent: sub(x) }) : ''),
      el('span', { className: 'k-bar', ariaHidden: 'true' }, bar),
      el('strong', { textContent: money(value(x)) }));
  }));
}

/* ───────── Savdo hisoboti ───────── */
let repRange = 'bugun';
async function viewReport() {
  const box = el('div', { className: 'k-rep' }, el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  const chips = el('div');
  app.replaceChildren(el('div', { className: 'k-set' },
    el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: 'Savdo hisoboti' }), backTo('sozlamalar')), chips, box));
  const load = async () => {
    chips.replaceChildren(rangeChips(repRange, (k) => {
      repRange = k;
      load();
    }));
    let r;
    try {
      r = await api(`/api/kassa/report?${rangeQuery(repRange)}`);
    } catch (e) {
      if (gate(e)) return;
      return box.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
    if (!box.isConnected) return;
    const t = r.totals;
    const stat = (v, label, cls = '') => el('div', { className: `staff-stat ${cls}` }, el('strong', { textContent: v }), el('span', { textContent: label }));
    const hours = r.byHour.filter((h) => h.revenue);
    box.replaceChildren(
      el('div', { className: 'staff-stats k-rep-stats' },
        stat(money(r.payments.reduce((a, p) => a + p.amount, 0)), 'kassaga tushdi, so‘m', 'is-main'),
        stat(money(t.revenue), 'taomlar savdosi, so‘m'), stat(t.cheques, 'buyurtma'), stat(money(t.avg), 'o‘rtacha buyurtma, so‘m'),
        stat(money(t.service), 'xizmat haqi, so‘m'), stat(t.cancelled ? `${t.cancelled} · ${money(t.cancelledSum)}` : '0', 'bekor qilingan')),
      el('div', { className: 'k-rep-grid' },
        repSection('To‘lov turlari', hbars(r.payments, { value: (p) => p.amount, label: (p) => p.name, sub: (p) => `${p.count} ta chek` })),
        repSection('Ofitsiantlar', hbars(r.waiters, { value: (w) => w.revenue, label: (w) => w.name, sub: (w) => `${w.cheques} ta · o‘rtacha ${money(w.avg)}` })),
        repSection('Eng ko‘p sotilgan taomlar', hbars(r.products, { value: (x) => x.sum, label: (x) => x.name, sub: (x) => `${String(x.qty).replace('.', ',')} ta${x.category ? ` · ${x.category}` : ''}` })),
        repSection('Soatlar bo‘yicha', hbars(hours, { value: (h) => h.revenue, label: (h) => h.label, sub: (h) => `${h.cheques} ta` })),
        r.types.length > 1 ? repSection('Buyurtma turi', hbars(r.types, { value: (x) => x.revenue, label: (x) => x.name, sub: (x) => `${x.cheques} ta` })) : ''));
  };
  await load();
}

/* ───────── Xodimlar ish haqi ───────── */
let wageRange = 'bugun';
const rateText = (r) => [r.daily ? `${money(r.daily)}/kun` : '', r.pct ? `${pctText(r.pct)} ${r.base === 'sales' ? 'savdodan' : 'xizmat haqidan'}` : '', r.perDelivery ? `${money(r.perDelivery)}/yetkazish` : ''].filter(Boolean).join(' + ') || 'stavka yo‘q';
async function viewWages() {
  const box = el('div', { className: 'k-rep' }, el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  const chips = el('div');
  let last = null;
  const edit = can('wages.manage') ? el('button', { type: 'button', className: 'btn btn-ghost', textContent: '✎ Stavkalar', onclick: () => ratesDialog(last?.rows || [], load) }) : '';
  app.replaceChildren(el('div', { className: 'k-set' },
    el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: 'Xodimlar ish haqi' }), el('div', { className: 'row' }, edit, backTo('sozlamalar'))), chips, box));
  async function load() {
    chips.replaceChildren(rangeChips(wageRange, (k) => {
      wageRange = k;
      load();
    }));
    let r;
    try {
      r = await api(`/api/kassa/wages?${rangeQuery(wageRange)}`);
    } catch (e) {
      if (gate(e)) return;
      return box.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
    if (!box.isConnected) return;
    last = r;
    const work = (x) => [x.tabs ? `${x.tabs} stol` : '', x.orders ? `${x.orders} buyurtma` : '', x.closed ? `${x.closed} chek yopdi` : '', x.deliveries ? `${x.deliveries} yetkazish` : ''].filter(Boolean).join(' · ') || '—';
    box.replaceChildren(
      r.unset ? el('p', { className: 'notice', textContent: `${r.unset} ta xodimga stavka belgilanmagan${can('wages.manage') ? ' — “✎ Stavkalar”dan kiriting.' : ' — admin yoki menejer kiritadi.'}` }) : '',
      el('div', { className: 'om-table-wrap' }, el('table', { className: 'om-table k-wage-table' },
        el('thead', {}, el('tr', {}, ...['Xodim', 'Kun', 'Ish', 'Savdo', 'Xizmat haqi', 'Stavka', 'Hisoblangan', 'Olgan', 'Qo‘lga'].map((h, i) => el('th', { className: i >= 3 && i !== 5 ? 'num' : '', textContent: h })))),
        el('tbody', {}, r.rows.map((x) => el('tr', { className: x.earned || x.taken ? '' : 'is-zero' },
          el('td', {}, el('b', { textContent: x.name }), el('small', { textContent: x.roleLabel || x.position || '' })),
          el('td', { className: 'num', textContent: x.days }),
          el('td', { textContent: work(x) }),
          el('td', { className: 'num', textContent: money(x.sales) }),
          el('td', { className: 'num', textContent: money(x.service) }),
          el('td', {}, el('span', { textContent: rateText(x.rate) }), x.ownRate ? el('small', { textContent: 'alohida' }) : ''),
          el('td', { className: 'num k-earned', textContent: money(x.earned) }),
          el('td', { className: 'num', textContent: x.taken ? `−${money(x.taken)}` : '—' }),
          el('td', { className: `num k-earned${x.toPay < 0 ? ' is-bad' : ''}`, textContent: money(x.toPay) })))),
        el('tfoot', {}, el('tr', {}, el('td', { colSpan: 6, textContent: `Jami · ${r.range.from === r.range.to ? r.range.from : `${r.range.from} — ${r.range.to}`}` }), el('td', { className: 'num k-earned', textContent: formatPrice(r.total) }),
          el('td', { className: 'num', textContent: r.taken ? `−${money(r.taken)}` : '—' }), el('td', { className: 'num k-earned', textContent: formatPrice(r.toPay) })))) ),
      el('p', { className: 'muted small', textContent: 'Ishlagan kun — xodim buyurtma yozgan/qabul qilgan, stolga xizmat qilgan, chek yopgan yoki yetkazgan kun. Xizmat haqi — o‘sha xodim stollaridagi “obslujivanie”. Olgan — “Ishchilar xarajati”da yozilgani (ovqat, sigaret, avans); Qo‘lga = hisoblangan − olgan.' }));
  }
  await load();
}

// Stavkalar: lavozim bo'yicha standart va alohida xodimlar
async function ratesDialog(rows, onSaved) {
  let rates;
  try {
    rates = await api('/api/kassa/wages/rates');
  } catch (e) {
    return alert(e.message);
  }
  const ROLES = [['waiter', 'Ofitsiant'], ['cashier', 'Kassir'], ['courier', 'Kuryer'], ['storekeeper', 'Omborchi'], ['cook', 'Oshpaz']];
  const rateRow = (r, { courier = false } = {}) => {
    const daily = el('input', { type: 'text', inputMode: 'numeric', value: r.daily || '', placeholder: '0', ariaLabel: 'Kunlik, so‘m' });
    const pct = el('input', { type: 'text', inputMode: 'decimal', value: r.pct || '', placeholder: '0', ariaLabel: 'Foiz' });
    const base = el('select', { ariaLabel: 'Foiz nimadan' }, el('option', { value: 'service', textContent: 'xizmat haqidan' }), el('option', { value: 'sales', textContent: 'savdodan' }));
    base.value = r.base || 'service';
    const per = el('input', { type: 'text', inputMode: 'numeric', value: r.perDelivery || '', placeholder: '0', ariaLabel: 'Har yetkazish, so‘m' });
    const node = el('div', { className: 'k-rate' },
      el('label', {}, el('span', { textContent: 'Kunlik, so‘m' }), daily),
      el('label', {}, el('span', { textContent: 'Foiz, %' }), pct),
      el('label', {}, el('span', { textContent: 'Foiz nimadan' }), base),
      courier ? el('label', {}, el('span', { textContent: 'Har yetkazish, so‘m' }), per) : '');
    node.value = () => ({ daily: daily.value, pct: pct.value, base: base.value, perDelivery: courier ? per.value : 0 });
    return node;
  };
  const roleRows = ROLES.map(([k, label]) => ({ k, label, node: rateRow(rates.roles[k] || {}, { courier: k === 'courier' }) }));
  const staffRows = rows.filter((x) => x.role).map((x) => {
    const own = rates.staff[x.id];
    const on = el('input', { type: 'checkbox', className: 'switch', checked: Boolean(own) });
    const node = rateRow(own || rates.roles[x.role] || {}, { courier: x.role === 'courier' });
    node.hidden = !own;
    on.addEventListener('change', () => (node.hidden = !on.checked));
    return { x, on, node };
  });
  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const save = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Saqlash' });
  const body = el('div', { className: 'k-rates' },
    el('h3', { textContent: 'Lavozim bo‘yicha (hamma uchun)' }),
    ...roleRows.map((r) => el('div', { className: 'k-rate-block' }, el('b', { textContent: r.label }), r.node)),
    staffRows.length ? el('h3', { textContent: 'Alohida stavka (xodimga)' }) : '',
    ...staffRows.map((r) => el('div', { className: 'k-rate-block' },
      el('label', { className: 'toggle' }, r.on, el('span', {}, el('b', { textContent: r.x.name }), ` · ${r.x.roleLabel}`)), r.node)),
    err, save);
  const dlg = toolDialog('Ish haqi stavkalari', body);
  save.addEventListener('click', async () => {
    save.disabled = true;
    err.hidden = true;
    try {
      await api('/api/kassa/wages/rates', { method: 'PUT', body: JSON.stringify({
        roles: Object.fromEntries(roleRows.map((r) => [r.k, r.node.value()])),
        staff: Object.fromEntries(staffRows.map((r) => [r.x.id, r.on.checked ? r.node.value() : null])),
      }) });
      dlg.close();
      onSaved();
    } catch (e) {
      if (gate(e)) return;
      err.textContent = e.message;
      err.hidden = false;
      save.disabled = false;
    }
  });
}

/* ───────── 🍽 Menyu tahriri (alohida faylda — faqat ochilganda yuklanadi) ───────── */
async function viewMenuEdit() {
  const seq = renderSeq;
  app.replaceChildren(el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  let mod;
  try {
    mod = await import('./menuedit.js');
  } catch (e) {
    return app.replaceChildren(el('p', { className: 'form-error', textContent: `Menyu tahririni ochib bo‘lmadi: ${e.message}` }));
  }
  if (seq !== renderSeq) return;
  mod.mountMenuEdit(app, { back: backTo('sozlamalar'), onChanged: () => dropMenuCache(), gate });
}

/* ───────── Kassa sozlamalari (⚙) ───────── */
function viewSettings() {
  const tile = (icon, title, text, href, on) => el(href ? 'a' : 'button', { className: 'k-set-tile', ...(href ? { href } : { type: 'button', onclick: on }) },
    el('b', { textContent: icon, ariaHidden: 'true' }), el('strong', { textContent: title }), el('span', { textContent: text }));
  const tiles = [
    canAny('shift.open', 'shift.close', 'shift.cash', 'reports.view') ? tile('🧮', 'Smena va hisobot', 'Smenani ochish/yopish, X va Z hisobot, kassaga pul kiritish va olish', '#smena') : '',
    can('tab.history') ? tile('📜', 'Yopilgan cheklar', 'Bugungi va oldingi kunlardagi to‘langan hisoblar', '#tarix') : '',
    can('reports.view') ? tile('📊', 'Savdo hisoboti', 'Bugun, kecha, hafta, oy: to‘lov turlari, ofitsiantlar, eng ko‘p sotilgan taomlar, soatlar', '#hisobot') : '',
    can('debt.collect') ? tile('📒', 'Qarzlar', 'Kim qancha qarz: ro‘yxat, qidiruv va qarz to‘lovini olish', '#qarzlar') : '',
    can('staff.expense') ? tile('👷', 'Ishchilar xarajati', 'Oshpaz, shashlikchi, ofitsiant… kim nima oldi (ovqat, sigaret, avans) — ish haqidan ushlanadi', '#xarajat') : '',
    can('wages.view') ? tile('💰', 'Xodimlar ish haqi', 'Ishlagan kunlar, xizmat foizi ulushi, kuryer yetkazishlari — kim qancha oladi', '#ishhaqi') : '',
    can('delivery.manage') ? tile('🛵', 'Yetkazib berish', 'Yetkazish buyurtmalari: to‘lov, kuryer, holat', '#yetkazish') : '',
    can('menu.edit') ? tile('🍽', 'Menyu tahriri', 'Yangi taom, narx, stop-list; bo‘limlarni qo‘shish va o‘chirish', '#taomlar') : '',
    tile('🔁', 'Boshqa xodim kirishi', 'Smenani topshirish: hozirgi xodim chiqadi, keyingisi PIN bilan kiradi', '', logout),
  ].filter(Boolean);
  const grid = el('div', { className: 'k-set-grid' }, ...tiles);
  app.replaceChildren(el('div', { className: 'k-set' },
    el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: 'Kassa sozlamalari' }), backTo('cheklar')),
    grid));
  // 🧪 sinov (o'quv) rejimi — serverda sinov nusxasi bo'lsa
  sinovStatus().then((s) => {
    if (!s.on || !grid.isConnected) return;
    const t = s.here
      ? tile('🧪', 'Sinov rejimidan chiqish', 'Haqiqiy kassaga qaytish. Sinovda qilingan hamma narsa nusxada qoladi.', exitSinovHref('/xodim/kassa.html'))
      : tile('🧪', 'Sinov (o‘quv) rejimi', 'Mashq uchun: buyurtma, to‘lov, smena — hammasi nusxada, haqiqiy hisobga tushmaydi', '', async (e) => {
        const b = e.currentTarget;
        const v = await choiceDialog('Sinov (o‘quv) rejimi', 'Kassa haqiqiy ma’lumotlarning nusxasida ochiladi. U yerdagi buyurtma va to‘lovlar haqiqiy hisobga tushmaydi. Chiqish — chap chetdagi sariq yorliqda.', [['go', '🧪 Kirish', 'btn-pay'], ['stay', 'Bekor', 'btn-ghost']]);
        if (v !== 'go') return;
        b.disabled = true;
        enterSinov('/xodim/kassa.html').catch((err) => {
          b.disabled = false;
          if (!gate(err)) alert(err.message);
        });
      });
    t.classList.add('k-set-sinov');
    grid.append(t);
  });
}

// 👷 Ishchilar xarajati: har bir ishchining "oynasi" — nima olgani (menyudan yoki naqd avans) yoziladi, oy bo'yicha jami.
// Ro'yxatda hamma: kassaga kiradigan xodimlar + oshpaz, shashlikchi kabi ishchilar (shu yerda qo'shiladi).
let workerMonth = '';
const monthOf = (shift = 0) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + shift);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const monthLabel = (m) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
const monthChips = (onPick) => el('div', { className: 'chips range-chips' }, ...[[monthOf(0), 'Bu oy'], [monthOf(-1), 'O‘tgan oy']].map(([m, label]) =>
  el('button', { type: 'button', className: (workerMonth || monthOf(0)) === m ? 'is-on' : '', ariaPressed: String((workerMonth || monthOf(0)) === m), textContent: label, onclick: () => { workerMonth = m; onPick(); } })));

function viewWorkers() {
  const seq = renderSeq;
  const head = el('div', { className: 'staff-stats' });
  const grid = el('div', { className: 'worker-grid' }, el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  const chips = el('div');
  const add = el('button', { type: 'button', className: 'btn btn-ghost', textContent: '+ Ishchi qo‘shish', onclick: () => workerDialog(load) });
  async function load() {
    chips.replaceChildren(monthChips(load));
    let r;
    try {
      r = await api(`/api/kassa/workers?month=${workerMonth || monthOf(0)}`);
    } catch (e) {
      if (gate(e)) return;
      return grid.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
    if (seq !== renderSeq) return;
    head.replaceChildren(
      el('div', { className: 'staff-stat is-wait' }, el('strong', { textContent: money(r.total) }), el('span', { textContent: `${monthLabel(r.month)} — jami olingan, so‘m` })),
      el('div', { className: 'staff-stat' }, el('strong', { textContent: r.items.length }), el('span', { textContent: 'ishchi' })));
    grid.replaceChildren(...r.items.map((w) => el('a', { className: `worker-card${w.total ? '' : ' is-zero'}`, href: `#xarajat=${encodeURIComponent(w.id)}` },
      el('strong', { className: 'worker-name', textContent: w.name }),
      el('span', { className: 'worker-pos', textContent: w.position }),
      el('b', { className: 'worker-sum', textContent: w.total ? formatPrice(w.total) : '—' }),
      el('span', { className: 'muted small', textContent: w.count ? `${w.count} ta yozuv` : 'hali yo‘q' }))));
  }
  app.replaceChildren(el('div', { className: 'k-set worker-view' },
    el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: 'Ishchilar xarajati' }), el('div', { className: 'row' }, add, backTo('sozlamalar'))),
    el('p', { className: 'muted', textContent: 'Ishchini tanlang va u nima olganini yozing: ovqat, ichimlik, sigaret (menyudan, narxi o‘zi qo‘yiladi) yoki naqd avans. Oy oxirida ish haqidan ushlanadi.' }),
    chips, head, grid));
  load();
}

function workerDialog(onDone) {
  const POS = ['Oshpaz', 'Shashlikchi', 'Somsapaz', 'Nonvoy', 'Salatchi', 'Idish yuvuvchi', 'Farrosh', 'Qorovul', 'Administrator', 'Boshqa'];
  const dlg = el('dialog', { className: 'pay-dialog worker-dialog' });
  const name = el('input', { id: 'worker-name', placeholder: 'Ism, familiya', maxLength: 60, autocomplete: 'off' });
  const pos = el('select', { id: 'worker-pos' }, ...POS.map((p) => el('option', { value: p, textContent: p })));
  const err = el('p', { className: 'form-error', hidden: true });
  const ok = el('button', { type: 'button', className: 'btn btn-pay btn-wide', textContent: '✓ Qo‘shish' });
  ok.addEventListener('click', async () => {
    ok.disabled = true;
    try {
      await api('/api/kassa/workers', { method: 'POST', body: JSON.stringify({ name: name.value, position: pos.value }) });
      dlg.close();
      onDone();
    } catch (e) {
      ok.disabled = false;
      if (gate(e)) return dlg.close();
      err.textContent = e.message;
      err.hidden = false;
    }
  });
  dlg.append(el('h2', { textContent: 'Yangi ishchi' }),
    el('p', { className: 'muted small', textContent: 'Kassaga kirmaydigan ishchilar: oshpaz, shashlikchi, idish yuvuvchi… Kassaga kiradigan xodimlar ro‘yxatda o‘zi bor.' }),
    el('label', { className: 'pay-row' }, el('span', { textContent: 'Ismi' }), name),
    el('label', { className: 'pay-row' }, el('span', { textContent: 'Lavozimi' }), pos), err, ok,
    el('button', { type: 'button', className: 'btn btn-ghost btn-wide', textContent: 'Bekor qilish', onclick: () => dlg.close() }));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  setTimeout(() => name.focus(), 50);
}

function viewWorker(id) {
  const seq = renderSeq;
  const box = el('div', { className: 'worker-hist' }, el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  const head = el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: 'Ishchi' }), backTo('xarajat'));
  const chips = el('div');
  const stats = el('div', { className: 'staff-stats' });
  let worker = null;
  const addBtn = el('button', { type: 'button', className: 'btn btn-pay', id: 'worker-add', textContent: '+ Nima oldi — yozish', onclick: async () => {
    if (worker && (await expenseDialog(worker))) load();
  } });
  async function load() {
    chips.replaceChildren(monthChips(load));
    let r;
    try {
      r = await api(`/api/kassa/workers/${encodeURIComponent(id)}/expenses?month=${workerMonth || monthOf(0)}`);
    } catch (e) {
      if (gate(e)) return;
      return box.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
    if (seq !== renderSeq) return;
    worker = r.worker;
    head.replaceChildren(el('h1', {}, r.worker.name, el('small', { className: 'worker-pos', textContent: ` · ${r.worker.position}` })), backTo('xarajat'));
    stats.replaceChildren(el('div', { className: 'staff-stat is-wait' }, el('strong', { textContent: money(r.total) }), el('span', { textContent: `${monthLabel(r.month)} — olgan, so‘m (ish haqidan ushlanadi)` })),
      el('div', { className: 'staff-stat' }, el('strong', { textContent: r.items.length }), el('span', { textContent: 'yozuv' })));
    const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });
    box.replaceChildren(...(r.items.length ? r.items.map((x) => el('article', { className: 'worker-row' },
      el('div', { className: 'worker-row-main' },
        el('strong', { textContent: [...x.lines.map((l) => `${String(l.qty).replace('.', ',')} × ${l.name}`), x.cash ? `Naqd avans ${formatPrice(x.cash)}` : ''].filter(Boolean).join(', ') }),
        el('span', { className: 'muted small', textContent: [fmtTime(x.at), x.note, x.byName ? `yozdi: ${x.byName}` : ''].filter(Boolean).join(' · ') })),
      el('b', { className: 'worker-row-sum', textContent: formatPrice(x.total) }),
      x.day === todayStr ? el('button', { type: 'button', className: 'line-void', ariaLabel: 'O‘chirish', title: 'Xato yozilgan bo‘lsa — o‘chirish', textContent: '×', onclick: async () => {
        if (!confirm('Bu yozuv o‘chirilsinmi?')) return;
        try {
          await api(`/api/kassa/expenses/${x.id}`, { method: 'DELETE' });
          load();
        } catch (e) {
          if (!gate(e)) alert(e.message);
        }
      } }) : ''))
      : [el('p', { className: 'k-empty', textContent: 'Bu oyda hali hech narsa olmagan.' })]));
  }
  app.replaceChildren(el('div', { className: 'k-set worker-view' }, head, el('div', { className: 'row wrap' }, addBtn), chips, stats, box));
  load();
}

// Nima oldi: menyudan (qidiruv, soni) va/yoki naqd avans + izoh
async function expenseDialog(w) {
  let menu;
  try {
    menu = await api('/api/staff/menu');
  } catch (e) {
    if (!gate(e)) alert(e.message);
    return null;
  }
  // "hamma taom 1 kg" rejimidagi taomlar ham (ular asli dona) — ishchi olgani soni bilan yoziladi
  const items = (menu.items || []).filter((i) => (!i.byWeight || i.byWeight.all) && !i.options?.length);
  return new Promise((resolve) => {
    const picked = new Map(); // id → qty
    const dlg = el('dialog', { className: 'pay-dialog expense-dialog' });
    const q = el('input', { type: 'search', id: 'exp-search', className: 'search-input', placeholder: 'Taom, ichimlik, sigaret…', autocomplete: 'off' });
    const list = el('div', { className: 'exp-list' });
    const chosen = el('div', { className: 'exp-chosen' });
    const cash = el('input', { type: 'text', id: 'exp-cash', inputMode: 'numeric', placeholder: '0', autocomplete: 'off' });
    const note = el('input', { type: 'text', id: 'exp-note', placeholder: 'Izoh: avans, tushlik…', maxLength: 200, autocomplete: 'off' });
    const total = el('strong', { className: 'exp-total' });
    const err = el('p', { className: 'form-error', hidden: true });
    const num = (x) => Math.round(Number(String(x.value).replace(/\s/g, '')) || 0);
    const byId = new Map(items.map((i) => [String(i.id), i]));
    const paintChosen = () => {
      chosen.replaceChildren(...[...picked].map(([id, n]) => {
        const it = byId.get(id);
        return el('div', { className: 'exp-line' }, el('span', { textContent: it.name }),
          el('div', { className: 'exp-qty' },
            el('button', { type: 'button', ariaLabel: 'Kamaytirish', textContent: '−', onclick: () => { if (n <= 1) picked.delete(id); else picked.set(id, n - 1); paintChosen(); } }),
            el('b', { textContent: n }),
            el('button', { type: 'button', ariaLabel: 'Ko‘paytirish', textContent: '+', onclick: () => { picked.set(id, n + 1); paintChosen(); } })),
          el('span', { className: 'num', textContent: formatPrice((it.price || 0) * n) }));
      }));
      const t = [...picked].reduce((s, [id, n]) => s + (byId.get(id).price || 0) * n, 0) + num(cash);
      total.textContent = formatPrice(t);
    };
    const paintList = () => {
      const s = q.value.trim().toLowerCase();
      const found = (s ? items.filter((i) => i.name.toLowerCase().includes(s) || (i.category || '').toLowerCase().includes(s)) : items).slice(0, 40);
      list.replaceChildren(...found.map((i) => el('button', { type: 'button', className: 'exp-item', onclick: () => { picked.set(String(i.id), (picked.get(String(i.id)) || 0) + 1); paintChosen(); } },
        el('span', { textContent: i.name }), el('small', { textContent: formatPrice(i.price || 0) }))));
    };
    q.addEventListener('input', paintList);
    cash.addEventListener('input', paintChosen);
    paintList();
    paintChosen();
    const done = (v) => {
      resolve(v);
      dlg.close();
    };
    const ok = el('button', { type: 'button', className: 'btn btn-pay btn-wide', id: 'exp-save', textContent: '✓ Yozish' });
    ok.addEventListener('click', async () => {
      ok.disabled = true;
      err.hidden = true;
      try {
        const r = await api('/api/kassa/expenses', { method: 'POST', body: JSON.stringify({ workerId: w.id, lines: [...picked].map(([id, qty]) => ({ id, qty })), cash: num(cash), note: note.value }) });
        toastDone(`${w.name}: ${formatPrice(r.item.total)} yozildi`);
        done(r.item);
      } catch (e) {
        ok.disabled = false;
        if (gate(e)) return done(null);
        err.textContent = e.message;
        err.hidden = false;
      }
    });
    dlg.append(el('h2', { textContent: `${w.name} — nima oldi?` }), q, list, chosen,
      el('div', { className: 'exp-cash' }, el('label', { className: 'pay-row' }, el('span', { textContent: 'Naqd avans' }), cash), el('label', { className: 'pay-row' }, el('span', { textContent: 'Izoh' }), note)),
      el('div', { className: 'exp-sum' }, el('span', { textContent: 'Jami (ish haqidan ushlanadi)' }), total), err, ok,
      el('button', { type: 'button', className: 'btn btn-ghost btn-wide', textContent: 'Bekor qilish', onclick: () => done(null) }));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    setTimeout(() => q.focus(), 50);
  });
}

// 📒 Qarzlar: ochiq/yopilgan qarzlar, qidiruv (ism yoki telefon), qarz to'lovini olish
const DEBT_FILTERS = [['open', 'Ochiq'], ['closed', 'Yopilgan'], ['all', 'Hammasi']];
let debtFilter = 'open';
function viewDebts() {
  const seq = renderSeq;
  const q = el('input', { type: 'search', id: 'debt-search', className: 'search-input', placeholder: 'Ism yoki telefon', autocomplete: 'off' });
  const sum = el('div', { className: 'debt-sum' });
  const list = el('div', { className: 'debt-list' }, el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  const chips = el('div', { className: 'chips range-chips' });
  const paintChips = () => chips.replaceChildren(...DEBT_FILTERS.map(([k, label]) => el('button', { type: 'button', className: debtFilter === k ? 'is-on' : '', ariaPressed: String(debtFilter === k), textContent: label, onclick: () => { debtFilter = k; paintChips(); load(); } })));
  paintChips();
  let timer = null;
  q.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(load, 250);
  });
  async function load() {
    let r;
    try {
      r = await api(`/api/kassa/debts?status=${debtFilter}&q=${encodeURIComponent(q.value.trim())}`);
    } catch (e) {
      if (gate(e)) return;
      return list.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
    if (seq !== renderSeq) return;
    sum.replaceChildren(
      el('div', { className: 'staff-stat is-wait' }, el('strong', { textContent: money(r.total.left) }), el('span', { textContent: 'jami ochiq qarz, so‘m' })),
      el('div', { className: 'staff-stat' }, el('strong', { textContent: r.total.count }), el('span', { textContent: 'qarzdor' })));
    list.replaceChildren(...(r.items.length ? r.items.map((d) => el('article', { className: `debt-row${d.status === 'closed' ? ' is-closed' : ''}` },
      el('div', { className: 'debt-main' },
        el('strong', { className: 'debt-name', textContent: d.name }),
        el('a', { className: 'debt-phone', href: phoneHref(d.phone), textContent: d.phone }),
        el('span', { className: 'muted small', textContent: `${d.source.label || ''} · ${fmtTime(d.createdAt)} · ${d.byName}` }),
        d.payments.length ? el('details', { className: 'debt-hist' }, el('summary', { textContent: `To‘lovlar · ${d.payments.length}` }),
          el('ul', {}, d.payments.map((p) => el('li', { textContent: `${fmtTime(p.at)} · ${p.label} · ${formatPrice(p.amount)} · ${p.byName}` })))) : ''),
      el('div', { className: 'debt-side' },
        el('strong', { className: 'debt-amount', textContent: d.status === 'closed' ? '✓ To‘langan' : formatPrice(d.left) }),
        el('span', { className: 'muted small', textContent: d.paid ? `${formatPrice(d.amount)} dan ${formatPrice(d.paid)} to‘landi` : `qarz ${formatPrice(d.amount)}` }),
        d.status === 'open' ? el('button', { type: 'button', className: 'btn btn-pay debt-pay', textContent: 'To‘lash', onclick: async () => {
          const res = await debtPayDialog(d);
          if (res) {
            toastDone(`${d.name}: ${formatPrice(res.amount)} qabul qilindi${res.debt.left ? ` · qoldi ${formatPrice(res.debt.left)}` : ' · qarz yopildi'}${res.change ? ` · qaytim ${formatPrice(res.change)}` : ''}`);
            load();
          }
        } }) : '')))
      : [el('p', { className: 'k-empty', textContent: debtFilter === 'open' ? 'Ochiq qarz yo‘q.' : 'Topilmadi.' })]));
  }
  app.replaceChildren(el('div', { className: 'k-set debt-view' },
    el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: 'Qarzlar' }), backTo('sozlamalar')),
    el('div', { className: 'staff-stats' }, sum), el('div', { className: 'debt-tools' }, q, chips), list));
  load();
}

// Qarz to'lovi: summa (bo'lib ham) va to'lov turi; naqdda qaytim
async function debtPayDialog(d) {
  const list = (await payMethods()).filter((m) => m.kind !== 'click' || !clickPassOn);
  return new Promise((resolve) => {
    let method = list[0]?.key || 'naqd';
    const dlg = el('dialog', { className: 'pay-dialog' });
    const amount = el('input', { type: 'text', id: 'debtpay-amount', inputMode: 'numeric', value: String(d.left), autocomplete: 'off' });
    const given = el('input', { type: 'text', id: 'debtpay-given', inputMode: 'numeric', value: '', placeholder: 'aniq', autocomplete: 'off' });
    const err = el('p', { className: 'form-error', hidden: true });
    const num = (x) => Math.round(Number(String(x.value).replace(/\s/g, '')) || 0);
    const cash = el('label', { className: 'pay-row' }, el('span', { textContent: 'Berildi' }), given);
    const methods = el('div', { className: 'pay-methods' });
    const paint = () => {
      methods.replaceChildren(...list.map((m) => el('button', { type: 'button', className: `pay-method${method === m.key ? ' is-on' : ''}`, ariaPressed: String(method === m.key), textContent: `${METHOD_ICON[m.kind] || ''}${m.label}`, onclick: () => { method = m.key; paint(); } })));
      cash.hidden = method !== 'naqd';
    };
    paint();
    const done = (v) => {
      resolve(v);
      dlg.close();
    };
    const ok = el('button', { type: 'button', className: 'btn btn-pay btn-wide', textContent: '✓ Qabul qilish' });
    ok.addEventListener('click', async () => {
      const a = num(amount);
      if (!a || a > d.left) {
        err.textContent = `Summa 1 dan ${formatPrice(d.left)} gacha bo‘lsin.`;
        err.hidden = false;
        return;
      }
      ok.disabled = true;
      try {
        const r = await api(`/api/kassa/debts/${d.id}/pay`, { method: 'POST', body: JSON.stringify({ amount: a, method, received: method === 'naqd' && given.value.trim() ? num(given) : a }) });
        done({ ...r, amount: a });
      } catch (e) {
        ok.disabled = false;
        if (gate(e)) return done(null);
        err.textContent = e.message;
        err.hidden = false;
      }
    });
    dlg.append(
      el('h2', { textContent: `Qarz to‘lovi · ${d.name}` }),
      el('div', { className: 'k-total' }, el('span', { textContent: 'QARZ' }), el('strong', { textContent: formatPrice(d.left) })),
      el('p', { className: 'muted small', textContent: `${d.phone} · ${d.source.label || ''} · ${fmtTime(d.createdAt)}` }),
      el('label', { className: 'pay-row' }, el('span', { textContent: 'To‘laydi' }), amount),
      el('div', { className: 'chips quick-chips' }, el('button', { type: 'button', textContent: 'Hammasi', onclick: () => { amount.value = String(d.left); } }),
        d.left > 2000 ? el('button', { type: 'button', textContent: 'Yarmi', onclick: () => { amount.value = String(Math.round(d.left / 2000) * 1000); } }) : ''),
      methods, cash, err,
      el('div', { className: 'row' }, ok, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => done(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    setTimeout(() => amount.select(), 50);
  });
}

// To'lov: turi (admin yoqqan: naqd, karta, Click, Payme, Uzum, Humo...), naqdda berilgan pul va qaytim, to'lov cheki
//   payDialog({ title, total, pending, note }) → { payment: { method, received }, print } | null
let methodsCache = null;
let clickPassOn = false;
async function payMethods() {
  if (!methodsCache) {
    methodsCache = api('/api/kassa/payments').then((r) => {
      clickPassOn = Boolean(r.clickPass);
      return r.items;
    }).catch(() => [{ key: 'naqd', label: 'Naqd', kind: 'cash' }, { key: 'karta', label: 'Karta', kind: 'card' }]);
  }
  return methodsCache;
}
const METHOD_ICON = { cash: '💵 ', card: '💳 ' };
async function payDialog({ title, total, pending = 0, note = '' }) {
  const list = await payMethods();
  return new Promise((resolve) => {
    let method = list[0]?.key || 'naqd';
    const dlg = el('dialog', { className: 'pay-dialog' });
    const received = el('input', { type: 'text', inputMode: 'numeric', className: 'pay-received', value: String(total), ariaLabel: 'Berilgan pul' });
    const change = el('strong', { className: 'pay-change' });
    const err = el('p', { className: 'form-error', hidden: true });
    const printCb = el('input', { type: 'checkbox', className: 'switch', checked: true });
    const val = () => Math.round(Number(received.value.replace(/\s/g, '')) || 0);
    const cashBox = el('div', { className: 'pay-cash' });
    const isCash = () => method === 'naqd';
    // Click Pass: mijoz Click ilovasidagi QR'ni ko'rsatadi — skaner (klaviatura kabi) kodni yozib Enter bosadi
    const kindOf = () => list.find((m) => m.key === method)?.kind;
    const qr = el('input', { type: 'text', className: 'pay-qr', autocomplete: 'off', spellcheck: false, placeholder: 'Skaner shu yerga yozadi…', ariaLabel: 'Click QR kodi' });
    // 📒 Qarz: hammasi yoki bir qismi qarzga (ism + telefon); qolgan qismi tanlangan turda hozir to'lanadi
    let debtOn = false;
    const dName = el('input', { type: 'text', id: 'debt-name', maxLength: 60, autocomplete: 'off', placeholder: 'Ism familiya' });
    const dPhone = el('input', { type: 'tel', id: 'debt-phone', inputMode: 'tel', maxLength: 20, autocomplete: 'off', placeholder: '+998 90 123 45 67' });
    const dPaid = el('input', { type: 'text', id: 'debt-paid', inputMode: 'numeric', value: '0', autocomplete: 'off' });
    const dLeft = el('strong', { className: 'debt-left' });
    const dInfo = el('p', { className: 'notice warn debt-info', hidden: true });
    const paidVal = () => Math.max(0, Math.round(Number(dPaid.value.replace(/\s/g, '')) || 0));
    const paintDebt = () => {
      const left = total - paidVal();
      dLeft.textContent = left > 0 ? formatPrice(left) : '—';
      dLeft.classList.toggle('is-bad', left <= 0);
      methods.classList.toggle('is-dim', debtOn && !paidVal());
      ok.textContent = debtOn ? (paidVal() ? `📒 ${formatPrice(paidVal())} to‘landi, qolgani qarzga` : '📒 Hammasini qarzga yozish') : '✓ To‘landi';
    };
    dPaid.addEventListener('input', paintDebt);
    let lastPhone = '';
    const lookPhone = async () => {
      const digits = dPhone.value.replace(/\D/g, '');
      if (digits.length < 9 || digits === lastPhone) return;
      lastPhone = digits;
      try {
        const r = await api(`/api/kassa/debts/phone?phone=${encodeURIComponent(dPhone.value)}`);
        dInfo.hidden = !r.count;
        dInfo.textContent = r.count ? `Bu raqamda ochiq qarz bor: ${formatPrice(r.left)} (${r.count} ta)${r.name ? ` — ${r.name}` : ''}` : '';
        if (r.name && !dName.value.trim()) dName.value = r.name;
      } catch {}
    };
    dPhone.addEventListener('input', lookPhone);
    const debtBox = el('div', { className: 'pay-debt', hidden: true },
      el('label', { className: 'debt-field' }, el('span', { textContent: 'Telefon' }), dPhone),
      el('label', { className: 'debt-field' }, el('span', { textContent: 'Ism' }), dName),
      dInfo,
      el('label', { className: 'debt-field' }, el('span', { textContent: 'Hozir to‘laydi' }), dPaid),
      el('div', { className: 'debt-field is-left' }, el('span', { textContent: 'Qarzga qoladi' }), dLeft),
      el('div', { className: 'chips quick-chips' },
        el('button', { type: 'button', textContent: 'Hammasi qarzga', onclick: () => { dPaid.value = '0'; paintDebt(); } }),
        el('button', { type: 'button', textContent: 'Yarmi', onclick: () => { dPaid.value = String(Math.round(total / 2000) * 1000); paintDebt(); } })));
    const debtBtn = can('tab.debt') && total > 0 ? el('button', { type: 'button', className: 'pay-debt-toggle', ariaPressed: 'false', textContent: '📒 Qarzga yozish' }) : null;
    debtBtn?.addEventListener('click', () => {
      debtOn = !debtOn;
      debtBtn.ariaPressed = String(debtOn);
      debtBtn.classList.toggle('is-on', debtOn);
      debtBtn.textContent = debtOn ? '✕ Qarzsiz to‘lash' : '📒 Qarzga yozish';
      debtBox.hidden = !debtOn;
      err.hidden = true;
      paintKind();
      paintDebt();
      if (debtOn) setTimeout(() => dPhone.focus(), 30);
    });
    const qrBox = el('div', { className: 'pay-qr-box' },
      el('div', { className: 'pay-qr-head' }, el('b', { textContent: '📷 Mijozning Click QR kodini skanerlang' }),
        el('span', { className: 'muted small', textContent: 'Click ilovasi → “Click Pass” → QR. Pul shu zahoti yechiladi.' })),
      el('div', { className: 'pay-qr-row' }, qr,
        scannerSupported() ? el('button', { type: 'button', className: 'btn btn-ghost', textContent: '📷 Kamera', onclick: () => openScanner((text) => {
          qr.value = String(text || '').trim();
          if (qr.value.length >= 6) done({ payment: { method, qr: qr.value }, print: printCb.checked });
        }) }) : ''));
    qr.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (qr.value.trim().length < 6) return;
      done({ payment: { method, qr: qr.value.trim() }, print: printCb.checked });
    });
    const paintKind = () => {
      cashBox.hidden = !isCash() || debtOn;
      qrBox.hidden = debtOn || !(clickPassOn && kindOf() === 'click');
      if (!qrBox.hidden) setTimeout(() => qr.focus(), 30);
    };
    const paintChange = () => {
      const c = val() - total;
      change.textContent = c >= 0 ? formatPrice(c) : `yetmaydi ${formatPrice(-c)}`;
      change.classList.toggle('is-bad', c < 0);
    };
    received.addEventListener('input', paintChange);
    const ups = [...new Set([total, ...[10000, 50000, 100000].map((r) => Math.ceil(total / r) * r), Math.ceil(total / 100000) * 100000 + 100000])].filter((v) => v >= total).slice(0, 4);
    cashBox.append(
      el('label', { className: 'pay-row' }, el('span', { textContent: 'Berildi' }), received),
      el('div', { className: 'chips quick-chips' }, ups.map((v) => el('button', { type: 'button', textContent: v === total ? 'Aniq' : money(v), onclick: () => { received.value = String(v); received.dataset.fresh = '1'; paintChange(); } }))),
      keypad(received, { onChange: paintChange, thousands: true }),
      el('div', { className: 'pay-row' }, el('span', { textContent: 'Qaytim' }), change));
    const methods = el('div', { className: 'pay-methods' });
    let ok = null;
    const paintMethods = () => {
      methods.replaceChildren(...list.map((m) => el('button', { type: 'button', className: `pay-method${method === m.key ? ' is-on' : ''}`, ariaPressed: String(method === m.key), textContent: `${METHOD_ICON[m.kind] || ''}${m.label}`, onclick: () => { method = m.key; paintMethods(); paintKind(); } })));
    };
    const done = (v) => {
      resolve(v);
      dlg.close();
    };
    ok = el('button', { type: 'button', className: 'btn btn-pay btn-wide', textContent: '✓ To‘landi' });
    paintMethods();
    paintKind();
    paintChange();
    ok.addEventListener('click', () => {
      if (debtOn) {
        const bad = dPhone.value.replace(/\D/g, '').length < 9 ? 'Telefon raqamini to‘liq yozing.' : dName.value.trim().length < 2 ? 'Qarzdorning ismini yozing.' : paidVal() >= total ? 'Hammasi to‘lansa — “Qarzsiz to‘lash”ni tanlang.' : '';
        if (bad) {
          err.textContent = bad;
          err.hidden = false;
          return;
        }
        return done({ payment: { method, debt: { name: dName.value.trim(), phone: dPhone.value, paid: paidVal() } }, print: printCb.checked });
      }
      if (isCash() && val() < total) {
        err.textContent = 'Berilgan pul jamidan kam.';
        err.hidden = false;
        return;
      }
      done({ payment: { method, received: isCash() ? val() : total }, print: printCb.checked });
    });
    dlg.append(
      el('h2', { textContent: `To‘lov · ${title}` }),
      el('div', { className: 'k-total' }, el('span', { textContent: 'JAMI' }), el('strong', { textContent: formatPrice(total) })),
      pending ? el('p', { className: 'notice', textContent: `Tasdiqlanmagan ${formatPrice(pending)} bekor qilinadi.` }) : '',
      note ? el('p', { className: 'muted small', textContent: note }) : '',
      methods, cashBox, qrBox, debtBtn || '', debtBox,
      el('label', { className: 'toggle' }, printCb, el('span', { textContent: 'To‘lov chekini chiqarish (kassa printeri)' })),
      err,
      el('div', { className: 'row' }, ok, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => done(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    setTimeout(() => received.select(), 50);
  });
}

// Buyurtmani bekor qilish: sabab + (Mison yoqilgan bo'lsa) Mison'dagi bekor qilish sababi
let causesCache = null;
function cancelDialog(order) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { className: 'pay-dialog cancel-dialog' });
    const reason = el('textarea', { rows: 2, maxLength: 200, placeholder: 'Sabab: mijoz voz kechdi, xato yozildi…', className: 'pos-comment' });
    const cause = el('select', { className: 'cancel-cause', ariaLabel: 'Mison sababi', hidden: true });
    const err = el('p', { className: 'form-error', hidden: true });
    const onlyMison = order.status !== 'qabul';
    const done = (v) => {
      resolve(v);
      dlg.close();
    };
    const ok = el('button', { type: 'button', className: 'btn btn-danger btn-wide', textContent: onlyMison ? 'Mison’dan o‘chirish' : 'Bekor qilish' });
    ok.addEventListener('click', () => {
      const c = causesCache?.find((x) => String(x.id) === cause.value);
      if (c?.commentRequired && !reason.value.trim()) {
        err.textContent = 'Bu sabab uchun izoh yozish shart.';
        err.hidden = false;
        return;
      }
      done({ reason: reason.value.trim(), causeId: cause.value || '' });
    });
    dlg.append(
      el('h2', { textContent: `${onlyMison ? 'Mison’dan o‘chirish' : 'Bekor qilish'} · #${order.number}` }),
      el('p', { className: 'muted', textContent: onlyMison
        ? 'Saytda bu buyurtma allaqachon bekor. Mison kassasidagi nusxasi o‘chiriladi.'
        : `${formatPrice(order.total)} hisobdan olib tashlanadi.${order.kitchenStations?.length ? ' Oshxonaga “BEKOR QILINDI” cheki chiqadi.' : ''}${order.misonOpen ? ' Mison kassasidan ham o‘chiriladi.' : ''}` }),
      order.misonOpen ? el('p', { className: 'muted small', textContent: 'Eslatma: Mison kassasi buyurtmani qabul qilib bo‘lgan bo‘lsa, uni faqat Mison kassasining o‘zida o‘chirish mumkin.' }) : '',
      reason, cause, err,
      el('div', { className: 'row' }, ok, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Yopish', onclick: () => done(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    if (order.misonOpen) {
      (causesCache ? Promise.resolve({ items: causesCache }) : api('/api/kassa/mison/cancel-causes')).then((r) => {
        causesCache = r.items || [];
        if (!causesCache.length) return;
        cause.replaceChildren(el('option', { value: '', textContent: 'Mison sababi (ixtiyoriy)' }), ...causesCache.map((c) => el('option', { value: String(c.id), textContent: c.name })));
        const def = causesCache.find((c) => c.isDefault);
        if (def) cause.value = String(def.id);
        cause.hidden = false;
      }).catch(() => {});
    }
    setTimeout(() => reason.focus(), 50);
  });
}

function toastDone(text) {
  const t = el('div', { className: 'k-toast', role: 'status', textContent: `✓ ${text}` });
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
}

/* ───────── Bitta buyurtma ───────── */
async function viewOrder(id, back) {
  stopView();
  onLive = null;
  window.scrollTo(0, 0);
  let order;
  try {
    ({ order } = await api(`/api/kassa/orders/${encodeURIComponent(id)}`));
  } catch (e) {
    return gate(e) || app.replaceChildren(el('div', { className: 'empty-state' }, el('h2', { textContent: e.message }), backTo()));
  }
  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const goBack = back || (() => route());
  const canVoid = can('order.void') && order.status === 'qabul' && !order.payment;
  // Yetkazish: to'lov (kerak bo'lsa qabul bilan) → kassa printeridan "TO'LANDI" cheki, taomlar o'z printerlaridan
  const payDelivery = async (btn) => {
    const pay = await payDialog({ title: `Yetkazish #${order.number}`, total: order.total, note: order.status === 'yangi' ? 'To‘lovdan keyin buyurtma qabul qilinadi va taomlar oshxona printerlaridan chiqadi.' : '' });
    if (!pay) return;
    err.hidden = true;
    btn.disabled = true;
    try {
      const r = await api(`/api/kassa/orders/${order.id}/pay`, { method: 'POST', body: JSON.stringify(pay) });
      if (r.print?.printed && r.print.self) printHere();
      poll();
      toastDone(`#${order.number} to‘landi · ${r.order.payment.label}${r.order.payment.change ? ` · qaytim ${formatPrice(r.order.payment.change)}` : ''}${r.print?.printed ? ' · chek chiqyapti' : ''}`);
      viewOrder(order.id, back);
    } catch (e) {
      if (gate(e)) return;
      err.textContent = e.message;
      err.hidden = false;
      btn.disabled = false;
    }
  };
  const act = async (btn, path, body) => {
    err.hidden = true;
    btn.disabled = true;
    try {
      await api(`/api/kassa/orders/${order.id}/${path}`, { method: 'POST', body: JSON.stringify(body || {}) });
      poll();
      goBack();
    } catch (e) {
      if (gate(e)) return;
      err.textContent = e.message;
      err.hidden = false;
      btn.disabled = false;
    }
  };
  const blocks = [
    el('button', { type: 'button', className: 'back', onclick: goBack }, '← Orqaga'),
    el('div', { className: 'order-head reveal' },
      el('p', { className: `status-chip ${STATUS_CLASS[order.status] || ''}`, textContent: order.statusLabel }),
      el('h1', { className: 'staff-order-title', textContent: `#${order.number} · ${whereOf(order)}` }),
      el('p', { className: 'muted', textContent: `${ago(order.createdAt)} · ${order.customerName || 'Mijoz'}` },
        order.customerPhone ? el('span', {}, ' · ', el('a', { href: phoneHref(order.customerPhone), textContent: order.customerPhone })) : '')),
    order.mode === 'delivery' ? el('div', { className: 'addr-card' },
      el('p', { textContent: `📍 ${addrText(order.address)}` }),
      order.address?.landmark ? el('p', { className: 'muted small', textContent: `Mo‘ljal: ${order.address.landmark}` }) : '',
      el('p', { className: 'muted small', textContent: `${order.deliveryKm ? `${String(order.deliveryKm).replace('.', ',')} km · ` : ''}yetkazish ${formatPrice(order.deliveryFee)}${order.deliveryPhone ? ` · ${order.deliveryPhone}` : ''}${order.courierName ? ` · kuryer: ${order.courierName}` : ''}` })) : '',
    el('ul', { className: 'order-lines big' }, order.items.map((i) => el('li', {},
      el('span', {}, `${qtyText(i)} ${i.name}`, i.mods?.length ? el('small', { className: 'line-mods', textContent: modsLine(i.mods) }) : '', i.note ? el('small', { className: 'line-note', textContent: `💬 ${i.note}` }) : '', i.taken ? el('small', { className: 'line-taken', textContent: '✓ olindi' }) : ''),
      el('span', { className: 'line-right' }, el('span', { textContent: formatPrice(i.sum) }),
        order.status === 'qabul' && !order.payment && can('order.edit') ? el('button', { type: 'button', className: 'line-edit', ariaLabel: `${i.name} — ${i.noUnit ? 'miqdorini' : i.unit === 'kg' ? 'og‘irligini' : 'sonini'} o‘zgartirish`, title: i.noUnit ? 'Miqdorini o‘zgartirish' : i.unit === 'kg' ? 'Og‘irligini o‘zgartirish' : 'Sonini o‘zgartirish', textContent: i.unit === 'kg' && !i.noUnit ? '⚖' : '✎', onclick: async () => {
          const r = await qtyEditDialog(order, i);
          if (!r) return;
          poll();
          viewOrder(order.id, back);
        } }) : '',
        canVoid ? el('button', { type: 'button', className: 'line-void', ariaLabel: `${i.name} — olib tashlash`, title: 'Olib tashlash', textContent: '−', onclick: () => voidItem(order, i, back) }) : '')))),
    order.voided?.length ? el('ul', { className: 'order-lines voided' }, order.voided.map((v) => el('li', {},
      el('span', {}, `✕ ${showKg(v) ? `${qn(v.qty)} kg` : `${qn(v.qty)} ×`} ${v.name}`, el('small', { className: 'line-mods', textContent: `${v.reason}${v.byName ? ` · ${v.byName}` : ''}` })),
      el('span', { textContent: `−${formatPrice(v.sum)}` })))) : '',
    el('div', { className: 'cart-total' }, el('span', { textContent: 'Jami' }), el('strong', { textContent: formatPrice(order.total) })),
    order.payment ? el('p', { className: 'notice is-ok', textContent: `✓ To‘langan · ${order.payment.label}${order.payment.change ? ` · qaytim ${formatPrice(order.payment.change)}` : ''} · ${fmtTime(order.paidAt)} · ${order.payment.byName}` }) : '',
    order.comment ? el('p', { className: 'notice', textContent: `Izoh: ${order.comment}` }) : '',
    order.misonError && !order.misonOrderId ? el('p', { className: 'notice is-bad', textContent: `Mison: ${order.misonError}` }) : '',
    order.misonOrderId ? el('p', { className: 'muted small', textContent: `Mison: ${order.misonStatus || 'kassaga yuborilgan'}` }) : '',
    order.status === 'bekor' && order.cancelledByName ? el('p', { className: 'notice', textContent: `Bekor qildi: ${order.cancelledByName}${order.cancelReason ? ` — ${order.cancelReason}` : ''}` }) : '',
    order.misonCancelError && order.misonOpen ? el('p', { className: 'notice is-bad', textContent: `Mison’dan o‘chmadi: ${order.misonCancelError}. Mison kassasining o‘zida o‘chiring (buyurtmani yaratgan foydalanuvchi yoki o‘chirish huquqi bor administrator).` }) : '',
    err,
  ];
  const delivery = order.mode === 'delivery';
  const canPay = can('tab.pay') && can('delivery.manage');
  if (delivery && !order.payment && canPay && (order.status === 'qabul' || (order.status === 'yangi' && can('order.accept')))) {
    const payBtn = el('button', { type: 'button', className: 'btn btn-pay btn-wide', textContent: order.status === 'yangi' ? '💳 To‘lov va qabul qilish' : '💳 To‘lovni qabul qilish' });
    payBtn.addEventListener('click', () => payDelivery(payBtn));
    blocks.push(payBtn);
  }
  if (order.status === 'yangi' && can('order.accept')) {
    const accept = el('button', { type: 'button', className: `btn ${delivery ? 'btn-ghost' : 'btn-accept'} btn-wide`, textContent: delivery ? 'Qabul qilish (to‘lov keyin — kuryerga)' : 'Qabul qilish' });
    accept.addEventListener('click', () => act(accept, 'accept'));
    const reject = el('button', { type: 'button', className: 'btn-link danger', textContent: 'Rad etish' });
    reject.addEventListener('click', () => {
      const reason = prompt('Rad etish sababi (mijozga yuboriladi):', '');
      if (reason !== null) act(reject, 'reject', { reason });
    });
    blocks.push(accept, reject);
  } else if (order.mode === 'delivery' && order.status === 'qabul' && order.deliveryStatus !== 'yetkazildi' && can('delivery.manage')) {
    const done = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Yetkazildi deb belgilash' });
    done.addEventListener('click', () => confirm('Buyurtma mijozga yetkazildimi?') && act(done, 'delivered'));
    blocks.push(done);
  }
  if ((order.status === 'qabul' || order.status === 'yangi') && can('bill.print')) blocks.push(printButton({ orderId: order.id }, { label: '🖨 Buyurtma chekini chiqarish' }));
  blocks.push(kitchenControl(order));
  if (can('order.cancel') && !order.payment && (order.status === 'qabul' || (order.misonOpen && (order.status === 'bekor' || order.status === 'rad')))) {
    const cancel = el('button', { type: 'button', className: 'btn-link danger', textContent: order.status === 'qabul' ? '✖ Buyurtmani bekor qilish' : '✖ Mison’dan o‘chirish' });
    cancel.addEventListener('click', async () => {
      const r = await cancelDialog(order);
      if (!r) return;
      err.hidden = true;
      cancel.disabled = true;
      try {
        const res = await api(`/api/kassa/orders/${order.id}/cancel`, { method: 'POST', body: JSON.stringify(r) });
        poll();
        if (res.mison && !res.mison.ok) {
          alert(`Saytda bekor qilindi.\n\nMison’dan o‘chmadi: ${res.mison.message}\n\nMison kassasining o‘zida o‘chiring.`);
          viewOrder(order.id, back);
          return;
        }
        toastDone(res.mison?.ok ? 'Bekor qilindi — Mison’dan ham o‘chirildi' : 'Bekor qilindi');
        goBack();
      } catch (e) {
        if (gate(e)) return;
        err.textContent = e.message;
        err.hidden = false;
        cancel.disabled = false;
      }
    });
    blocks.push(cancel);
  }
  app.replaceChildren(...blocks.filter(Boolean));
}

// Taomni hisobdan olib tashlash: miqdor (dona bo'lsa) va sabab; oshxonaga "BEKOR" cheki chiqadi
const VOID_REASONS = ['Mijoz voz kechdi', 'Xato kiritildi', 'Taom tugagan', 'Uzoq kutildi', 'Sifat yoqmadi'];

// Stol hisobidan taomni olib tashlash: qaysi taom (masalan 2 ta nondan 1 tasi) → soni → sabab
function voidPicker(tab) {
  const rounds = tab.rounds.filter((o) => o.status === 'qabul' && o.items.length);
  let dlg = null;
  const list = el('ul', { className: 'void-pick' }, rounds.flatMap((o) => o.items.map((i) => el('li', {},
    el('button', { type: 'button', className: 'void-pick-row', onclick: () => {
      dlg?.close();
      voidItem(o, i, null, { after: () => viewTab(tab.id) });
    } },
    el('span', { className: 'void-pick-qty', textContent: qtyText(i) }),
    el('span', { className: 'void-pick-name' }, el('b', { textContent: i.name }), el('small', { className: 'muted', textContent: ` · #${o.number}${i.note ? ` · ${i.note}` : ''}` })),
    el('span', { className: 'void-pick-sum', textContent: formatPrice(i.sum) }),
    el('span', { className: 'void-pick-x', ariaHidden: 'true', textContent: '−' }))))));
  dlg = toolDialog(`Olib tashlash · ${tab.tableLabel}`, el('div', { className: 'ctl' },
    el('p', { className: 'muted small', textContent: 'Taomni tanlang — keyin nechta olib tashlashni va sababini yozasiz.' }), list));
}

// Butun chekni o'chirish: stoldagi hamma buyurtma bekor bo'ladi (oshxonaga "BEKOR" cheki), stol bo'shaydi
const TAB_CANCEL_REASONS = ['Noto‘g‘ri stolga yozildi', 'Mijoz ketib qoldi', 'Ikki marta yozildi', 'Sinov buyurtma'];
function cancelTabDialog(tab) {
  const reason = el('textarea', { id: 'tab-cancel-reason', rows: 2, maxLength: 200, className: 'pos-comment', placeholder: 'Sabab (majburiy)' });
  const err = el('p', { className: 'form-error', hidden: true });
  const ok = el('button', { type: 'button', className: 'btn btn-danger btn-wide', textContent: `🗑 ${tab.tableLabel} — chekni o‘chirish` });
  let dlg = null;
  ok.addEventListener('click', async () => {
    if (reason.value.trim().length < 3) {
      err.textContent = 'Sababini yozing yoki tanlang.';
      err.hidden = false;
      return;
    }
    ok.disabled = true;
    try {
      const r = await api(`/api/kassa/tabs/${tab.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: reason.value.trim() }) });
      dlg.close();
      poll();
      if (r.mison?.length) alert(`Chek saytda o‘chirildi.\n\nMison’dan o‘chmadi:\n${r.mison.join('\n')}\n\nMison kassasining o‘zida o‘chiring.`);
      else toastDone(`${tab.tableLabel} — chek o‘chirildi`);
      location.hash = 'cheklar';
    } catch (e) {
      ok.disabled = false;
      if (gate(e)) return dlg.close();
      err.textContent = e.message;
      err.hidden = false;
    }
  });
  dlg = toolDialog(`Chekni o‘chirish · ${tab.tableLabel}`, el('div', { className: 'ctl' },
    el('p', { className: 'notice warn', textContent: `Stoldagi hamma buyurtma (${formatPrice(tab.total)}) bekor qilinadi, stol bo‘shaydi. Oshxonaga “BEKOR” cheki chiqadi. Kim va nega o‘chirgani smena hisobotida ko‘rinadi.` }),
    el('div', { className: 'chips quick-chips' }, TAB_CANCEL_REASONS.map((t) => el('button', { type: 'button', textContent: t, onclick: () => { reason.value = t; } }))),
    reason, err, ok));
}
// Yopilgan yoki o'chirilgan hisobni qayta ochish (xato yopilganda): to'lov bekor qilinadi, stol yana band bo'ladi,
// o'chirilgan bo'lsa — buyurtmalar tiklanadi va oshxonaga "QAYTA TIKLANDI" cheki chiqadi
const REOPEN_REASONS = ['Xato yopildi', 'Noto‘g‘ri to‘lov turi', 'Taom qo‘shish kerak', 'Xato o‘chirildi'];
function reopenTabDialog(tab) {
  const reason = el('textarea', { id: 'tab-reopen-reason', rows: 2, maxLength: 200, className: 'pos-comment', placeholder: 'Sabab (majburiy)' });
  const err = el('p', { className: 'form-error', hidden: true });
  const ok = el('button', { type: 'button', className: 'btn btn-primary btn-wide', textContent: `↩ ${tab.tableLabel} — ${tab.cancelled ? 'chekni tiklash' : 'qayta ochish'}` });
  let dlg = null;
  ok.addEventListener('click', async () => {
    if (reason.value.trim().length < 3) {
      err.textContent = 'Sababini yozing yoki tanlang.';
      err.hidden = false;
      return;
    }
    ok.disabled = true;
    try {
      const r = await api(`/api/kassa/tabs/${tab.id}/reopen`, { method: 'POST', body: JSON.stringify({ reason: reason.value.trim() }) });
      dlg.close();
      poll();
      const notes = [
        r.payment ? `${formatPrice(r.payment.amount)} (${r.payment.label}) to‘lovi bekor qilindi` : '',
        r.restored ? `${r.restored} ta buyurtma tiklandi` : '',
      ].filter(Boolean).join(' · ');
      toastDone(`${r.tab.tableLabel} qayta ochildi${notes ? ` · ${notes}` : ''}`);
      if (r.busy?.length || r.misonGone) {
        alert([
          r.busy?.length ? `${r.busy.join(', ')} hozir band (boshqa hisob). Hisob stolsiz ochildi — “Birlashtirish” yoki “Ko‘chirish” bilan stolga qo‘shing.` : '',
          r.misonGone ? `${r.misonGone} ta buyurtma Mison’dan o‘chirilgan edi — Mison kassasida qayta kiriting.` : '',
        ].filter(Boolean).join('\n\n'));
      }
      location.hash = `hisob=${tab.id}`;
      viewTab(tab.id);
    } catch (e) {
      ok.disabled = false;
      if (gate(e)) return dlg.close();
      err.textContent = e.message;
      err.hidden = false;
    }
  });
  const what = tab.cancelled
    ? `O‘chirilgan buyurtmalar (${formatPrice(tab.cancelled.sum)}) tiklanadi, oshxonaga “QAYTA TIKLANDI” cheki chiqadi. Stol yana band bo‘ladi.`
    : `Hisob yana ochiq bo‘ladi, stol band bo‘ladi.${tab.payment ? ` Olingan to‘lov (${formatPrice(tab.payment.amount || tab.total)}, ${tab.payment.label}) bekor qilinadi — yopganda to‘lovni qayta kiritasiz.` : ''}`;
  dlg = toolDialog(`${tab.cancelled ? 'Chekni tiklash' : 'Qayta ochish'} · ${tab.tableLabel}`, el('div', { className: 'ctl' },
    el('p', { className: 'notice', textContent: `${what} Kim va nega ochgani hisobda va Telegram guruhida ko‘rinadi.` }),
    el('div', { className: 'chips quick-chips' }, REOPEN_REASONS.map((t) => el('button', { type: 'button', textContent: t, onclick: () => { reason.value = t; } }))),
    reason, err, ok));
}
function voidItem(order, item, back, { after = null } = {}) {
  const dlg = el('dialog', { className: 'pay-dialog cancel-dialog' });
  // "hamma mahsulot" rejimidagi dona taom butun son bo'lsa — dona kabi (− / +)
  const kg = item.unit === 'kg' && !(item.kgAll && Number.isInteger(item.qty));
  let qty = 1;
  const qtyEl = el('strong', { className: 'void-qty', textContent: '1' });
  // kg taom: qancha olib tashlanadi (sukut — hammasi), masalan 2,5 kg dan 1 kg
  const u = item.noUnit ? '' : ' kg'; // birligi ko'rsatilmaydigan taom — faqat son
  const kgIn = kg ? el('input', { type: 'text', inputMode: 'decimal', className: 'pos-kg void-kg', autocomplete: 'off', ariaLabel: item.noUnit ? 'Olib tashlanadigan miqdor' : 'Olib tashlanadigan og‘irlik, kg', value: kgNum(item.qty) }) : null;
  const step = (d) => {
    qty = Math.min(item.qty, Math.max(1, qty + d));
    qtyEl.textContent = qty;
  };
  const reason = el('textarea', { rows: 2, maxLength: 200, className: 'pos-comment', placeholder: 'Sabab' });
  const err = el('p', { className: 'form-error', hidden: true });
  const ok = el('button', { type: 'button', className: 'btn btn-danger btn-wide', textContent: 'Olib tashlash' });
  ok.addEventListener('click', async () => {
    if (!reason.value.trim()) {
      err.textContent = 'Sababini yozing yoki tanlang.';
      err.hidden = false;
      return;
    }
    const sendQty = kg ? Math.round(Number(kgIn.value.replace(/\s/g, '').replace(',', '.')) * 1000) / 1000 : qty;
    if (kg && !(sendQty > 0 && sendQty <= item.qty)) {
      err.textContent = item.noUnit ? `0 dan ${kgNum(item.qty)} gacha yozing.` : `Og‘irlikni 0 dan ${kgNum(item.qty)} kg gacha yozing.`;
      err.hidden = false;
      return;
    }
    ok.disabled = true;
    try {
      const r = await api(`/api/kassa/orders/${order.id}/void`, { method: 'POST', body: JSON.stringify({ idx: item.idx, qty: sendQty, reason: reason.value.trim() }) });
      dlg.close();
      poll();
      if (r.misonOpen) alert('Taom saytdagi hisobdan olib tashlandi.\n\nMison kassasida ham shu taomni olib tashlang (Mison buyurtmasi API orqali o‘zgarmaydi).');
      else toastDone(`${item.name} olib tashlandi`);
      if (after) after();
      else viewOrder(order.id, back);
    } catch (e) {
      err.textContent = e.message;
      err.hidden = false;
      ok.disabled = false;
    }
  });
  dlg.append(
    el('h2', { textContent: `Olib tashlash · #${order.number}` }),
    el('p', { textContent: `${item.name} — ${kg ? `${kgNum(item.qty)}${u} bor` : `${item.qty} ta bor`}` }),
    kg ? el('label', { className: 'pos-kg-row' }, el('span', { textContent: `Qancha olib tashlanadi${u ? ', kg' : ''}` }), kgIn,
      el('span', { className: 'chips quick-chips' }, [...new Set([1, 0.5, item.qty].filter((v) => v <= item.qty))].map((v) => el('button', { type: 'button', textContent: v === item.qty ? `Hammasi (${kgNum(v)}${u})` : `${kgNum(v)}${u}`, onclick: () => { kgIn.value = kgNum(v); } })))) : '',
    !kg && item.qty > 1 ? el('div', { className: 'void-step' }, el('button', { type: 'button', className: 'btn btn-ghost', textContent: '−', onclick: () => step(-1) }), qtyEl, el('button', { type: 'button', className: 'btn btn-ghost', textContent: '+', onclick: () => step(1) }), el('span', { className: 'muted', textContent: 'ta' })) : '',
    el('div', { className: 'chips quick-chips' }, VOID_REASONS.map((t) => el('button', { type: 'button', textContent: t, onclick: () => { reason.value = t; } }))),
    reason, err,
    el('p', { className: 'muted small', textContent: `${order.kitchenStations?.length ? 'Oshxonaga “BEKOR” cheki chiqadi. ' : ''}Kim va nega olib tashlagani smena hisobotida ko‘rinadi.` }),
    el('div', { className: 'row' }, ok, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Yopish', onclick: () => dlg.close() })));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function orderRow(o, i) {
  const li = el('li', { className: 'reveal', style: `--i:${Math.min(i, 12)}` });
  li.append(el('button', { type: 'button', className: `staff-card ${STATUS_CLASS[o.status] || ''}`, onclick: () => viewOrder(o.id) },
    el('span', { className: 'staff-card-main' },
      el('strong', { className: 'staff-card-title' }, el('span', { className: 'staff-card-no', textContent: `#${o.number}` }), ' ', whereOf(o)),
      el('span', { className: 'muted', textContent: `${o.items.slice(0, 3).map((x) => `${qtyText(x)} ${x.name}`).join(', ')}${o.items.length > 3 ? '…' : ''}` }),
      o.mode === 'delivery' ? el('span', { className: 'muted small', textContent: `📍 ${addrText(o.address)}` }) : ''),
    el('span', { className: 'staff-card-side' },
      o.status === 'qabul' && o.deliveryStatus ? el('span', { className: 'kitchen-chip', textContent: `${DSTATUS[o.deliveryStatus] || ''}${o.courierName ? ` · ${o.courierName}` : ''}` }) : '',
      el('span', { className: 'staff-card-sum', textContent: formatPrice(o.total) }),
      el('span', { className: 'muted small', textContent: ago(o.createdAt) }))));
  if (o.status === 'yangi' && can('order.accept')) {
    const delivery = o.mode === 'delivery';
    const b = el('button', { type: 'button', className: 'btn btn-accept quick-accept', textContent: delivery ? 'To‘lov va qabul' : 'Qabul qilish' });
    b.addEventListener('click', async () => {
      if (delivery) return viewOrder(o.id);
      if (await acceptQuick(o.id, b)) route();
    });
    li.append(b);
  }
  return li;
}

/* ───────── Yetkazib berish ───────── */
async function viewDeliveries() {
  const box = el('div', {});
  onLive = null;
  async function load() {
    stopView();
    let items;
    try {
      ({ items } = await api(withP('/api/kassa/deliveries?days=1')));
    } catch (e) {
      if (gate(e)) return;
      return box.replaceChildren(el('p', { className: 'form-error', textContent: e.message }));
    }
    if (!box.isConnected) return;
    const groups = [
      ['Tasdiqlash kerak', items.filter((o) => o.status === 'yangi')],
      ['Tayyorlanmoqda', items.filter((o) => o.status === 'qabul' && (o.deliveryStatus || 'kutilmoqda') === 'kutilmoqda')],
      ['Kuryer yo‘lda', items.filter((o) => o.status === 'qabul' && o.deliveryStatus === 'yolda')],
      ['Yetkazildi', items.filter((o) => o.deliveryStatus === 'yetkazildi')],
      ['Rad / bekor', items.filter((o) => o.status === 'rad' || o.status === 'bekor')],
    ].filter(([, os]) => os.length);
    box.replaceChildren(...(groups.length ? groups.map(([title, os]) => el('section', {},
      el('h2', { className: 'list-head', textContent: `${title} · ${os.length}` }),
      el('ul', { className: 'staff-list' }, os.map(orderRow)))) : [el('p', { className: 'empty-line', textContent: 'Bugun yetkazish buyurtmasi yo‘q.' })]));
    viewTimer = setTimeout(load, nextDelay());
    viewReload = () => box.isConnected && load();
  }
  app.replaceChildren(el('div', { className: 'view-head' }, el('h1', { textContent: 'Yetkazib berish' })), box);
  box.append(el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  await load();
}

/* ───────── Tarix ───────── */
/* ───────── Smena ───────── */
const dt = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
function reportBlocks(r) {
  const stat = (n, label, cls = '') => el('div', { className: `staff-stat ${cls}` }, el('strong', { textContent: n }), el('span', { textContent: label }));
  const table = (rows) => el('dl', { className: 'k-pay-rows' }, rows.filter(Boolean).map(([a, b, cls]) => el('div', { className: cls || '' }, el('dt', { textContent: a }), el('dd', { textContent: b }))));
  return [
    el('div', { className: 'staff-stats' }, stat(money(r.revenue), 'savdo, so‘m'), stat(r.checks, 'chek'), stat(money(r.avg), 'o‘rtacha chek'), stat(money(r.expectedCash), 'kassada bo‘lishi kerak')),
    el('div', { className: 'shift-cols' },
      el('section', { className: 'card-lite' }, el('h3', { textContent: 'To‘lov turlari' }),
        r.methods.length ? table(r.methods.map((m) => [`${m.label} · ${m.count}`, formatPrice(m.sum)])) : el('p', { className: 'muted', textContent: 'Hali to‘lov yo‘q.' })),
      el('section', { className: 'card-lite' }, el('h3', { textContent: 'Naqd pul' }), table([
        ['Boshlang‘ich', formatPrice(r.openingCash)], ['Naqd savdo', formatPrice(r.cashSales)],
        r.debtPaid?.cash ? ['Qarz to‘lovlari (naqd)', `+${formatPrice(r.debtPaid.cash)}`] : null,
        r.cashIn ? ['Kiritildi', `+${formatPrice(r.cashIn)}`] : null, r.cashOut ? ['Olindi', `−${formatPrice(r.cashOut)}`] : null,
        ['Kassada bo‘lishi kerak', formatPrice(r.expectedCash), 'is-total'],
        r.countedCash !== null ? ['Sanaldi', formatPrice(r.countedCash)] : null,
        r.countedCash !== null ? ['Farq', `${r.diff > 0 ? '+' : ''}${formatPrice(r.diff)}`, r.diff ? 'is-bad' : 'is-ok'] : null])),
      el('section', { className: 'card-lite' }, el('h3', { textContent: 'Boshqa' }), table([
        ['Xizmat haqi', formatPrice(r.service)], r.discount ? [`Chegirmalar · ${r.discountCount}`, `−${formatPrice(r.discount)}`] : null,
        r.delivery ? ['Yetkazishlar', String(r.delivery)] : null,
        r.unpaid.count ? [`To‘lovsiz yopilgan · ${r.unpaid.count}`, formatPrice(r.unpaid.sum)] : null,
        r.debtGiven?.count ? [`Qarzga berildi · ${r.debtGiven.count}`, formatPrice(r.debtGiven.sum)] : null,
        r.debtPaid?.count ? [`Qarz to‘lovlari · ${r.debtPaid.count}`, formatPrice(r.debtPaid.sum)] : null,
        r.cancelled.count ? [`Bekor qilingan · ${r.cancelled.count}`, formatPrice(r.cancelled.sum)] : null,
        r.voided.count ? [`Olib tashlangan taom · ${r.voided.count}`, formatPrice(r.voided.sum)] : null,
        r.openTabs ? ['Ochiq hisoblar', `${r.openTabs} ta`] : null]))),
    r.ops.length ? el('section', { className: 'card-lite' }, el('h3', { textContent: 'Kassaga kiritilgan / olingan' }),
      table(r.ops.map((o) => [`${fmtTime(o.at)} · ${o.type === 'in' ? 'kiritildi' : 'olindi'}${o.reason ? ` · ${o.reason}` : ''} · ${o.byName}`, `${o.type === 'in' ? '+' : '−'}${formatPrice(o.amount)}`]))) : '',
    r.waiters.length ? el('section', { className: 'card-lite' }, el('h3', { textContent: 'Ofitsiantlar' }), table(r.waiters.map((w) => [`${w.name} · ${w.count} stol`, formatPrice(w.sum)]))) : '',
    r.items.length ? el('section', { className: 'card-lite' }, el('h3', { textContent: 'Ko‘p sotilgan taomlar' }), table(r.items.slice(0, 12).map((i) => [`${String(i.qty).replace('.', ',')} × ${i.name}`, formatPrice(i.sum)]))) : '',
    r.voided.list.length || r.cancelled.list.length ? el('section', { className: 'card-lite' }, el('h3', { textContent: 'Olib tashlangan va bekor qilinganlar' }),
      table([...r.voided.list.map((v) => [`#${v.number} · ${v.qty} × ${v.name} · ${v.reason} · ${v.byName}`, `−${formatPrice(v.sum)}`]), ...r.cancelled.list.map((c) => [`#${c.number} bekor · ${c.reason || '—'} · ${c.byName}`, `−${formatPrice(c.sum)}`])])) : '',
  ];
}

function moneyDialog({ title, text, amountLabel, withReason = false, reasonRequired = false, extra }) {
  return new Promise((resolve) => {
    const dlg = el('dialog', { className: 'pay-dialog' });
    const amount = el('input', { type: 'text', inputMode: 'numeric', className: 'pay-received', placeholder: '0', ariaLabel: amountLabel });
    const reason = withReason ? el('input', { type: 'text', maxLength: 120, placeholder: reasonRequired ? 'Sabab (majburiy)' : 'Izoh (ixtiyoriy)', className: 'pos-comment' }) : null;
    const err = el('p', { className: 'form-error', hidden: true });
    const done = (v) => {
      resolve(v);
      dlg.close();
    };
    const ok = el('button', { type: 'button', className: 'btn btn-pay btn-wide', textContent: 'Saqlash' });
    ok.addEventListener('click', () => {
      const n = Math.round(Number(amount.value.replace(/\s/g, '')));
      if (!Number.isFinite(n) || n < 0 || amount.value.trim() === '') {
        err.textContent = 'Summani yozing.';
        err.hidden = false;
        return;
      }
      if (reasonRequired && !reason.value.trim()) {
        err.textContent = 'Sababini yozing.';
        err.hidden = false;
        return;
      }
      done({ amount: n, reason: reason?.value.trim() || '' });
    });
    dlg.append(el('h2', { textContent: title }), text ? el('p', { className: 'muted', textContent: text }) : '',
      el('label', { className: 'pay-row' }, el('span', { textContent: amountLabel }), amount), extra?.(amount) || '', reason || '', err,
      el('div', { className: 'row' }, ok, el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Bekor', onclick: () => done(null) })));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(null);
    });
    document.body.append(dlg);
    dlg.showModal();
    setTimeout(() => amount.focus(), 50);
  });
}

async function viewShift(id = '') {
  onLive = null;
  stopView();
  const head = el('div', { className: 'view-head view-head-row' }, el('h1', { textContent: id ? 'Smena hisoboti' : 'Smena' }));
  app.replaceChildren(head, el('p', { className: 'muted', textContent: 'Yuklanmoqda…' }));
  let r;
  try {
    r = id ? { current: (await api(`/api/kassa/shift/${encodeURIComponent(id)}`)).shift, history: [] } : await api('/api/kassa/shift');
  } catch (e) {
    if (gate(e)) return;
    return app.replaceChildren(head, el('p', { className: 'form-error', textContent: e.message }));
  }
  const c = r.current;
  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const fail = (e, btn) => {
    if (gate(e)) return;
    err.textContent = e.message;
    err.hidden = false;
    if (btn) btn.disabled = false;
  };
  const post = async (path, body, btn) => {
    err.hidden = true;
    if (btn) btn.disabled = true;
    try {
      return await api(`/api/kassa/shift/${path}`, { method: 'POST', body: JSON.stringify(body || {}) });
    } catch (e) {
      fail(e, btn);
      return null;
    }
  };
  const printBtn = (sid) => (can('reports.view') ? el('button', { type: 'button', className: 'btn btn-ghost', textContent: '🖨 Hisobotni chiqarish', onclick: async (e) => {
    const b = e.currentTarget;
    const res = await post(`${sid}/print`, {}, b);
    if (!res) return;
    b.disabled = false;
    if (res.print?.printed && res.print.self) printHere();
    toastDone(res.print?.printed ? 'Hisobot printerga yuborildi' : `Chiqmadi: ${res.print?.reason || 'printer tanlanmagan'}`);
  } }) : '');
  const blocks = [head];
  if (!c) {
    const open = el('button', { type: 'button', className: 'btn btn-pay btn-wide', textContent: 'Smenani ochish' });
    open.addEventListener('click', async () => {
      const v = await moneyDialog({ title: 'Smenani ochish', text: 'Kassadagi boshlang‘ich naqd pulni sanab yozing (mayda pul).', amountLabel: 'Boshlang‘ich naqd' });
      if (!v) return;
      if (await post('open', { openingCash: v.amount }, open)) {
        Object.assign(SHIFT, { known: true, open: true });
        toastDone('Smena ochildi');
        viewShift();
      }
    });
    blocks.push(el('div', { className: 'empty-state' },
      el('h2', { textContent: 'Smena ochilmagan' }),
      el('p', { className: 'muted', textContent: r.required ? 'Smena ochilmaguncha to‘lov olinmaydi.' : 'Smena ochilmasa — birinchi to‘lov uni o‘zi ochadi (boshlang‘ich naqd 0).' }),
      can('shift.open') ? open : el('p', { className: 'notice', textContent: 'Smena ochishga ruxsatingiz yo‘q.' })), err);
  } else {
    blocks.push(el('p', { className: 'shift-line' }, el('strong', { textContent: `Smena #${c.number}` }),
      ` · ${dt(c.openedAt)} — ${c.status === 'closed' ? dt(c.closedAt) : 'hozir'} · ochdi: ${c.openedByName}${c.auto ? ' (birinchi to‘lov bilan o‘zi ochildi)' : ''}${c.closedByName ? ` · yopdi: ${c.closedByName}` : ''}`));
    const actions = el('div', { className: 'row wrap shift-actions' });
    if (c.status === 'open' && can('shift.cash')) {
      for (const [type, label] of [['in', '➕ Kassaga pul kiritish'], ['out', '➖ Kassadan pul olish']]) {
        actions.append(el('button', { type: 'button', className: 'btn btn-ghost', textContent: label, onclick: async (e) => {
          const v = await moneyDialog({ title: label.slice(2), amountLabel: 'Summa', withReason: true, reasonRequired: type === 'out', text: type === 'out' ? 'Masalan: inkassatsiya, xarajat (non, gaz), avans.' : 'Masalan: mayda pul qo‘shildi.' });
          if (v && (await post('cash', { type, amount: v.amount, reason: v.reason }, e.currentTarget))) viewShift();
        } }));
      }
    }
    if (c.revenue !== undefined) actions.append(printBtn(c.id));
    if (c.status === 'open' && can('shift.close')) {
      const close = el('button', { type: 'button', className: 'btn btn-danger', textContent: 'Smenani yopish (Z)' });
      close.addEventListener('click', async () => {
        if (c.openTabs && !confirm(`${c.openTabs} ta ochiq hisob bor. Ularning to‘lovi keyingi smenaga tushadi. Baribir yopilsinmi?`)) return;
        const v = await moneyDialog({
          title: `Smena #${c.number}ni yopish`, amountLabel: 'Sanalgan naqd', withReason: true,
          text: `Kassadagi naqd pulni sanang. Kassada bo‘lishi kerak: ${formatPrice(c.expectedCash)}.`,
          extra: (amount) => {
            const d = el('p', { className: 'pay-row' }, el('span', { textContent: 'Farq' }), el('strong', { className: 'pay-change', textContent: '—' }));
            amount.addEventListener('input', () => {
              const n = Math.round(Number(amount.value.replace(/\s/g, '')) || 0) - c.expectedCash;
              d.lastChild.textContent = `${n > 0 ? '+' : ''}${formatPrice(n)}`;
              d.lastChild.classList.toggle('is-bad', n !== 0);
            });
            return d;
          },
        });
        if (!v) return;
        const res = await post('close', { countedCash: v.amount, note: v.reason }, close);
        if (res) SHIFT.open = false;
        if (!res) return;
        if (res.print?.printed && res.print.self) printHere();
        toastDone(`Smena #${c.number} yopildi${res.shift.diff ? ` · farq ${formatPrice(res.shift.diff)}` : ''}${res.print?.printed ? ' · Z-hisobot chiqyapti' : ''}`);
        viewShift();
      });
      actions.append(close);
    }
    blocks.push(actions, err);
    if (c.revenue !== undefined) blocks.push(...reportBlocks(c));
    else if (c.ops) blocks.push(el('p', { className: 'muted', textContent: 'Hisobotni ko‘rishga ruxsatingiz yo‘q.' }));
  }
  const past = (r.history || []).filter((h) => h.status === 'closed');
  if (past.length) {
    blocks.push(el('h2', { className: 'list-head', textContent: 'Oldingi smenalar' }),
      el('div', { className: 'kassa-tabs' }, past.map((h) => el('button', { type: 'button', className: 'tab-card is-closed', onclick: () => viewShift(h.id) },
        el('span', { className: 'tab-card-table', textContent: `Smena #${h.number}` }),
        el('span', { className: 'tab-card-meta muted small', textContent: `${dt(h.openedAt)} — ${dt(h.closedAt)} · ${h.closedByName}${h.diff ? ` · farq ${formatPrice(h.diff)}` : ''}` }),
        el('span', { className: 'tab-card-total', textContent: formatPrice(h.revenue || 0) })))));
  }
  if (id) blocks.splice(1, 0, el('button', { type: 'button', className: 'back', onclick: () => viewShift() }, '← Smena'));
  app.replaceChildren(...blocks.filter(Boolean));
}

/* ───────── Yo'naltirish ───────── */
const backTo = (tab) => el('button', { type: 'button', className: 'back', onclick: () => (location.hash = tab || 'cheklar') }, '← Orqaga');
const currentTab = () => {
  const h = location.hash.slice(1);
  if (h.startsWith('hisob=') || h.startsWith('yangi=')) return 'hisob';
  if (h.startsWith('xarajat=')) return 'xarajat';
  return TABS.includes(h) ? h : 'cheklar';
};
// Hisob ekranidan chiqishda yuborilmagan taomlar so'raladi
const guardLeave = (go) => (currentTab() === 'hisob' && KP_LEAVE.fn ? KP_LEAVE.fn(go) : go());

/* ───────── Tepadagi tugmalar: Qo'shish · Stol · O'zim bilan · Yangilash · Menyu · Chiqish ───────── */
let navWired = false;
function wireNav() {
  if (navWired) return;
  navWired = true;
  const nav = $('#kassa-tabs');
  nav.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-tab]');
    if (a && currentTab() === 'hisob') {
      e.preventDefault();
      return guardLeave(() => { location.hash = a.dataset.tab; });
    }
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const what = b.dataset.act;
    if (what === 'add') guardLeave(() => newOrderPicker());
    else if (what === 'saboy') guardLeave(() => { location.hash = 'yangi=saboy'; });
    else if (what === 'refresh') {
      dropMenuCache();
      poll();
      route();
    } else if (what === 'menu') appMenu();
    else if (what === 'logout') guardLeave(() => logout());
  });
}
// Menyu: buyurtmadan boshqa hamma imkoniyatlar
function appMenu() {
  const live2 = live.items.filter((o) => o.status === 'yangi').length + live.calls.length;
  const items = [
    ['cheklar', '🧾', 'Ochiq cheklar', true],
    ['stollar', '🪑', 'Stollar', true],
    ['yetkazish', '🛵', 'Yetkazib berish', can('delivery.manage')],
    ['smena', '💼', 'Smena (X / Z hisobot, kassaga pul)', canAny('shift.open', 'shift.close', 'shift.cash', 'reports.view')],
    ['tarix', '↺', 'Yopilgan cheklar', can('tab.history')],
    ['hisobot', '📊', 'Savdo hisoboti', can('reports.view')],
    ['qarzlar', '📒', 'Qarzlar', can('debt.collect')],
    ['xarajat', '👷', 'Ishchilar xarajati', can('staff.expense')],
    ['ishhaqi', '💰', 'Xodimlar ish haqi', can('wages.view')],
    ['taomlar', '🍽', 'Menyu tahriri', can('menu.edit')],
    ['sozlamalar', '⚙', 'Kassa sozlamalari', true],
  ].filter((x) => x[3]);
  let dlg = null;
  const go = (h) => {
    dlg?.close();
    guardLeave(() => { location.hash = h; });
  };
  const cur = currentTab();
  dlg = toolDialog('Menyu', el('div', { className: 'km-menu' },
    live2 ? el('p', { className: 'notice is-warn', textContent: `🔔 Tasdiqlanmagan buyurtma va chaqiruvlar: ${live2} ta — “Stollar”da ko‘rinadi` }) : '',
    el('div', { className: 'km-grid' }, items.map(([h, icon, label]) => el('button', { type: 'button', className: `km-item${cur === h ? ' is-on' : ''}`, onclick: () => go(h) },
      el('b', { textContent: icon, ariaHidden: 'true' }), el('span', { textContent: label })))),
    el('p', { className: 'muted small km-who', textContent: `${profile?.name || ''}${siteInfo.name ? ` · ${siteInfo.name}` : ''}` })));
  dlg.classList.add('km-dlg');
}
function route() {
  stopView();
  onLive = null;
  renderSeq++;
  viewReload = null;
  const tab = currentTab();
  const nav = $('#kassa-tabs');
  nav.hidden = false;
  wireNav();
  KP_LEAVE.fn = null;
  for (const a of nav.querySelectorAll('a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  for (const b of nav.querySelectorAll('[data-act="add"], [data-act="saboy"]')) b.hidden = !can('order.create');
  document.body.classList.toggle('kassa-order', tab === 'hisob');
  screenHead('');
  window.scrollTo(0, 0);
  const h = location.hash.slice(1);
  if (shiftLocked(tab)) return viewShiftGate();
  if (h.startsWith('hisob=')) return viewTab(h.slice(6), { cache: true });
  if (h.startsWith('yangi=') && can('order.create')) return viewTab(`new:${decodeURIComponent(h.slice(6))}`);
  if (h.startsWith('xarajat=') && can('staff.expense')) return viewWorker(decodeURIComponent(h.slice(8)));
  if (tab === 'xarajat' && can('staff.expense')) return viewWorkers();
  if (tab === 'yetkazish' && can('delivery.manage')) return viewDeliveries();
  if (tab === 'tarix' && can('tab.history')) return viewChecks({ closed: true });
  if (tab === 'smena' && canAny('shift.open', 'shift.close', 'shift.cash', 'reports.view')) return viewShift();
  if (tab === 'sozlamalar') return viewSettings();
  if (tab === 'hisobot' && can('reports.view')) return viewReport();
  if (tab === 'ishhaqi' && can('wages.view')) return viewWages();
  if (tab === 'qarzlar' && can('debt.collect')) return viewDebts();
  if (tab === 'taomlar' && can('menu.edit')) return viewMenuEdit();
  if (tab === 'stollar') return viewFloor();
  return viewChecks();
}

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
  $('#kassa-tabs').hidden = true;
  $('#staff-name').textContent = '';
  showLogin();
}

function start() {
  setPerms(profile.perms);
  // boshqa lavozimdagi xodim (ofitsiant, omborchi) kassa oynasidan kirsa — o'z sahifasiga
  const other = homeFor('page.kassa');
  if (other) return location.replace(other);
  $('#staff-name').textContent = profile.name || '';
  if (!can('page.kassa')) return gate({ status: 403, message: 'Sizga kassa sahifasi ochilmagan.' });
  if (!$('.sound-toggle')) $('#staff-name').after(soundToggle());
  poll();
  checkShift().finally(route);
}

function showLogin() {
  stopView();
  $('#kassa-tabs').hidden = true;
  mountPinLogin(app, {
    title: 'Kassa',
    logo: siteInfo.logo || '/logo.jpg',
    name: siteInfo.name || 'Oqtosh Restoran',
    onSuccess(p) {
      profile = p;
      start();
    },
  });
}

window.addEventListener('hashchange', () => profile && can('page.kassa') && route());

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
