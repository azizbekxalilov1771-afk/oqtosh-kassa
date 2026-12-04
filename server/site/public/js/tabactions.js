import { el, api, formatPrice } from './common.js';
import { can } from './perms.js';
import { qtyText, fmtTime, pctText } from './bill.js';
import { dropMenuCache } from './posorder.js';

// "⋮ Amallar" — zakas oynasidagi amallar (Mison POS'dagi "Амаллар" menyusi kabi), ofitsiant va kassa uchun:
//   Ma'lumotni o'zgartirish — stol №, mehmonlar soni, ofitsiant, buyurtma turi (zal/saboy), mahsulot va chek tarixi
//   Buyurtmalarda ishlash  — hisobni to'lov uchun ajratish, boshqa stolga ajratish, birlashtirish
//   Boshqa                 — stop-list, mijoz, chegirma, xizmat foizi, oshxonaga izoh, chekka izoh
// Har amal — o'z ruxsati bilan (server ham tekshiradi). Ruxsat yo'q amal 🔒 bilan ko'rinadi.
//   openTabActions(tab, { meId, start, onChanged(r, action) })
//     meId  — joriy xodim ("tg:123"): ofitsiant faqat o'z stollari bilan ishlaydi
//     start — menyuni chetlab, to'g'ridan-to'g'ri shu amalni ochish ('kitchen-note', 'note', …)

const LOCK_HINT = 'Bu amalga ruxsatingiz yo‘q. Administrator Admin → “Xodimlar va ruxsatlar”da yoqib beradi.';
const KITCHEN_QUICK = ['Tezroq bo‘lsin', 'Hammasini birga olib chiqing', 'Keyingi taomni to‘xtatib turing', 'Avval salatlar', 'Achchiq qilmang', 'Mehmonlar kutyapti', 'Bolalar uchun'];
const BILL_QUICK = ['Hisob ikkiga bo‘linadi', 'Korporativ', 'Tug‘ilgan kun', 'Doimiy mijoz'];

export function toast(text) {
  const t = el('div', { className: 'k-toast', role: 'status', textContent: `✓ ${text}` });
  document.body.append(t);
  setTimeout(() => t.remove(), 3800);
}

const money = (v) => formatPrice(v || 0);
const discountText = (d) => (!d ? '' : d.type === 'pct' ? pctText(d.value) : formatPrice(d.value));

// extra — qo'shimcha guruh (kassa: olib tashlash, chekni o'chirish ...): [{ key, icon, label, perm, value, off, run }]
export function openTabActions(tab, { meId = '', start = '', onChanged = () => {}, extra = [] } = {}) {
  const onlyOwn = !can('table.others') && !can('page.kassa');
  const isOpen = tab.status === 'open';
  const saboy = tab.kind === 'saboy';
  const splitKind = tab.kind === 'split';
  const mineOrFree = (t) => !onlyOwn || !t.waiterId || t.waiterId === meId;

  const title = el('h2');
  const back = el('button', { type: 'button', className: 'ta-back', ariaLabel: 'Amallar ro‘yxatiga qaytish', textContent: '←', hidden: true });
  const body = el('div', { className: 'k-dlg-body ta-body' });
  const dlg = el('dialog', { className: 'k-dlg ta-dlg', ariaLabel: `Amallar · ${tab.tableLabel}` },
    el('div', { className: 'k-dlg-head' }, back, title,
      el('button', { type: 'button', className: 'k-dlg-x', ariaLabel: 'Yopish', textContent: '×', onclick: () => dlg.close() })),
    body);
  dlg.addEventListener('close', () => dlg.remove());
  back.addEventListener('click', () => showMenu());

  const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
  const fail = (msg) => {
    err.textContent = msg;
    err.hidden = false;
  };
  // amal: POST /api/staff/tabs/:id/<action>; muvaffaqiyatda oyna yopiladi va sahifa yangilanadi
  async function post(btn, action, payload, after) {
    err.hidden = true;
    if (btn) btn.disabled = true;
    try {
      const r = await api(`/api/staff/tabs/${encodeURIComponent(tab.id)}/${action}`, { method: 'POST', body: JSON.stringify(payload || {}) });
      dlg.close();
      after?.(r);
      onChanged(r, action);
      return r;
    } catch (e) {
      fail(e.message);
      if (btn) btn.disabled = false;
      return null;
    }
  }
  let tablesP = null;
  const tables = () => (tablesP ||= api('/api/staff/tables').catch((e) => {
    tablesP = null;
    throw e;
  }));
  const loading = () => el('p', { className: 'muted', textContent: 'Yuklanmoqda…' });
  // sekin yuklanadigan bo'lim: avval "Yuklanmoqda…", keyin natija (yoki xato)
  const lazy = (load) => {
    const box = el('div', { className: 'ta-lazy' }, loading());
    load().then((node) => box.replaceChildren(node), (e) => box.replaceChildren(el('p', { className: 'form-error', role: 'alert', textContent: e.message })));
    return box;
  };

  /* — stollar ro'yxati (zal bo'yicha) — */
  function tableGrid(list, onPick, { picked = null } = {}) {
    if (!list.length) return el('p', { className: 'notice', textContent: 'Mos stol yo‘q.' });
    const halls = [...new Set(list.map((t) => t.hall))];
    const btns = [];
    const grid = (ts) => el('div', { className: 'ta-tables' }, ts.map((t) => {
      const b = el('button', {
        type: 'button', className: `ta-table${t.tab ? ' is-busy' : ''}`, ...(picked ? { ariaPressed: 'false' } : {}),
        onclick: () => {
          if (picked) for (const x of btns) x.ariaPressed = String(x === b);
          onPick(t, b);
        },
      }, el('strong', { textContent: t.name }), el('small', { textContent: t.tab ? `band · ${money(t.tab.total)}${t.tab.waiterName ? ` · ${t.tab.waiterName}` : ''}` : t.capacity ? `bo‘sh · ${t.capacity} kishi` : 'bo‘sh' }));
      b.setAttribute('data-table', String(t.id));
      btns.push(b);
      return b;
    }));
    return el('div', { className: 'ta-halls' }, halls.length > 1
      ? halls.map((h) => el('div', {}, el('h4', { className: 'ta-hall', textContent: h || 'Zal' }), grid(list.filter((t) => t.hall === h))))
      : grid(list));
  }
  const allTables = (d) => (d.halls || []).flatMap((h) => h.tables.map((t) => ({ ...t, hall: h.name })));

  /* — taom tanlash (ajratish uchun): qaysi taomdan nechtasi — */
  function itemPicker(onChange) {
    const rows = tab.rounds.filter((o) => o.status === 'qabul').flatMap((o) => o.items.map((i) => ({ o, i, pick: 0 })));
    const sumOf = () => rows.reduce((s, r) => s + Math.round((r.i.sum * r.pick) / r.i.qty), 0);
    const lines = () => rows.filter((r) => r.pick).map((r) => ({ orderId: r.o.id, idx: r.i.idx, qty: r.pick }));
    const kgNum = (q) => String(Math.round(q * 1000) / 1000).replace('.', ',');
    const pickText = (r) => (r.i.unit === 'kg' ? `${kgNum(r.pick)}/${kgNum(r.i.qty)}${r.i.noUnit ? '' : ' kg'}` : `${r.pick} / ${r.i.qty}`);
    const line = (r) => {
      const n = el('span', { className: 'split-n' });
      const li = el('li', { className: 'split-row' },
        el('span', { className: 'split-name' }, el('strong', { textContent: r.i.name }), el('small', { textContent: `#${r.o.number} · ${qtyText(r.i)} · ${money(r.i.sum)}` })));
      const show = () => {
        n.textContent = pickText(r);
        li.classList.toggle('is-on', r.pick > 0);
        onChange();
      };
      // kg taom ham qisman: 1 kg qadam bilan (oxirgisi — qolgan og'irlik), "Hammasi" — to'liq
      const step = (d) => {
        r.pick = Math.max(0, Math.min(r.i.qty, Math.round((r.pick + d) * 1000) / 1000));
        show();
      };
      li.append(el('span', { className: 'split-step' },
        el('button', { type: 'button', ariaLabel: `${r.i.name} — kamaytirish`, textContent: '−', onclick: () => step(-1) }), n,
        el('button', { type: 'button', ariaLabel: `${r.i.name} — ko‘paytirish`, textContent: '+', onclick: () => step(1) }),
        el('button', { type: 'button', className: 'split-all', textContent: 'Hammasi', onclick: () => { r.pick = r.i.qty; show(); } })));
      n.textContent = pickText(r);
      return li;
    };
    const node = rows.length ? el('ul', { className: 'split-list' }, rows.map(line)) : el('p', { className: 'k-empty', textContent: 'Qabul qilingan taom yo‘q.' });
    return { node, lines, sum: sumOf, count: () => rows.filter((r) => r.pick).length };
  }

  /* ───────── amallar ───────── */
  const PANELS = {
    move: () => el('div', { className: 'ctl' },
      el('p', { className: 'muted small', textContent: 'Mijoz boshqa stolga o‘tdi — butun hisob o‘sha stolga ko‘chadi. Bo‘sh stolni tanlang.' }),
      lazy(async () => tableGrid(allTables(await tables()).filter((t) => !t.tab), (t, b) => {
        if (confirm(`${tab.tableLabel} hisobi ${t.name} stoliga ko‘chirilsinmi?`)) {
          post(b, 'move', { tableId: t.id }, (r) => toast(`${r.from || tab.tableLabel} → ${r.tab.tableLabel}${r.misonOrders ? ' · Mison kassasida ham stolni almashtiring' : ''}`));
        }
      })), err),

    guests: () => {
      let n = tab.guests || 1;
      const val = el('output', { className: 'ta-num', textContent: n });
      const set = (v) => {
        n = Math.max(1, Math.min(200, v));
        val.textContent = n;
        for (const b of chips.children) b.ariaPressed = String(Number(b.textContent) === n);
      };
      const chips = el('div', { className: 'chips quick-chips' }, [1, 2, 3, 4, 5, 6, 8, 10, 12, 15].map((v) => el('button', { type: 'button', textContent: v, ariaPressed: String(v === n), onclick: () => set(v) })));
      const save = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Saqlash' });
      save.addEventListener('click', () => post(save, 'guests', { guests: n }, () => toast(`${tab.tableLabel}: ${n} kishi`)));
      return el('div', { className: 'ctl' },
        el('div', { className: 'ta-stepper' },
          el('button', { type: 'button', ariaLabel: 'Kamaytirish', textContent: '−', onclick: () => set(n - 1) }), val,
          el('button', { type: 'button', ariaLabel: 'Ko‘paytirish', textContent: '+', onclick: () => set(n + 1) })),
        chips, save, err);
    },

    waiter: () => el('div', { className: 'ctl' },
      lazy(async () => {
        const { items } = await api('/api/staff/waiters');
        if (!items.length) return el('p', { className: 'notice', textContent: 'Ofitsiantlar ro‘yxati bo‘sh.' });
        return el('div', { className: 'ta-pick' }, items.map((s) => {
          const cur = s.id === tab.waiterId;
          const b = el('button', {
            type: 'button', className: `ta-opt${cur ? ' is-on' : ''}`, disabled: cur,
            onclick: () => {
              const away = onlyOwn && s.id !== meId;
              if (!confirm(`${tab.tableLabel} — endi ${s.name} qaraydi.${away ? '\nShundan keyin bu stolga siz kira olmaysiz.' : ''}`)) return;
              post(b, 'waiter', { staffId: s.id }, () => toast(`${tab.tableLabel} → ${s.name}`));
            },
          }, el('strong', { textContent: s.name }), el('small', { textContent: cur ? 'hozir shu stolda' : s.role === 'cashier' ? 'kassir' : 'ofitsiant' }));
          return b;
        }));
      }), err),

    type: () => {
      if (saboy) {
        return el('div', { className: 'ctl' },
          el('p', { className: 'muted small', textContent: 'Saboy → zal: mijoz o‘tirib qoldi. Bo‘sh stolni tanlang — hisob o‘sha stolga o‘tadi va xizmat foizi hisoblanadi.' }),
          lazy(async () => tableGrid(allTables(await tables()).filter((t) => !t.tab), (t, b) => {
            if (confirm(`Saboy ${t.name} stoliga o‘tkazilsinmi?`)) post(b, 'type', { type: 'table', tableId: t.id }, (r) => toast(`Zal · ${r.tab.tableLabel}`));
          })), err);
      }
      const go = el('button', { type: 'button', className: 'btn btn-wide', textContent: '🥡 Saboyga o‘tkazish' });
      go.addEventListener('click', () => {
        if (confirm(`${tab.tableLabel}: buyurtma saboy (olib ketish) bo‘lsinmi?\nStol bo‘shaydi, xizmat foizi olinmaydi.`)) post(go, 'type', { type: 'saboy' }, (r) => toast(`${r.tab.tableLabel} — saboy`));
      });
      return el('div', { className: 'ctl' },
        el('p', { className: 'ta-now', textContent: 'Hozir: 🍽 Zal' }),
        el('p', { className: 'muted small', textContent: 'Mijoz qolganini olib ketadi — hisob saboyga o‘tadi, stol yangi mijozga bo‘shaydi. Taomlar qayta pishirilmaydi.' }),
        go, err);
    },

    history: () => {
      const list = el('ol', { className: 'ta-hist' });
      const seg = el('div', { className: 'chips ta-seg', role: 'tablist' });
      let data = null;
      let mode = 'items';
      const paint = () => {
        for (const b of seg.children) b.ariaPressed = String(b.value === mode);
        const rows = data ? data[mode] : [];
        list.replaceChildren(...(rows.length ? rows.map((x) => el('li', { className: `ta-ev is-${x.kind}` },
          el('time', { textContent: fmtTime(x.at) }),
          el('span', {}, el('span', { textContent: x.text }), x.byName ? el('small', { textContent: x.byName }) : ''))) : [el('li', { className: 'muted', textContent: data ? 'Hali yozuv yo‘q.' : 'Yuklanmoqda…' })]));
      };
      seg.append(
        el('button', { type: 'button', value: 'items', textContent: 'Mahsulot tarixi', onclick: () => { mode = 'items'; paint(); } }),
        el('button', { type: 'button', value: 'check', textContent: 'Chek tarixi', onclick: () => { mode = 'check'; paint(); } }));
      paint();
      api(`/api/staff/tabs/${encodeURIComponent(tab.id)}/history`).then((r) => {
        data = r;
        paint();
      }, (e) => fail(e.message));
      return el('div', { className: 'ctl' }, seg, list, err);
    },

    split: () => {
      const go = el('button', { type: 'button', className: 'btn btn-wide split-go' });
      const sumEl = el('strong', { className: 'split-sum' });
      const paint = () => {
        sumEl.textContent = money(pick.sum());
        go.disabled = !pick.count();
        go.textContent = pick.count() ? `✂ Alohida chekka · ${money(pick.sum())}` : 'Taomlarni tanlang';
      };
      const pick = itemPicker(() => paint());
      go.addEventListener('click', () => post(go, 'split', { lines: pick.lines() }, (r) => toast(`${r.tab.tableLabel} ochildi · ${money(r.tab.total)}${r.misonOrders ? ' · Mison kassasida ham chekni bo‘ling' : ''}`)));
      paint();
      return el('div', { className: 'ctl split-box' },
        el('p', { className: 'muted small', textContent: 'Shu stolda alohida to‘lanadigan taomlarni tanlang (masalan, ikki do‘st alohida to‘laydi). Taomlar qayta pishirilmaydi.' }),
        pick.node, el('div', { className: 'split-foot' }, el('span', { textContent: 'Yangi chek:' }), sumEl), go, err);
    },

    'split-table': () => {
      let target = null;
      const go = el('button', { type: 'button', className: 'btn btn-wide split-go' });
      const paint = () => {
        go.disabled = !pick.count() || !target;
        go.textContent = !pick.count() ? 'Taomlarni tanlang' : !target ? 'Stolni tanlang' : `↗ ${target.name} stoliga · ${money(pick.sum())}`;
      };
      const pick = itemPicker(() => paint());
      go.addEventListener('click', () => {
        if (!confirm(`Tanlangan taomlar ${target.name} stoliga o‘tsinmi?${target.tab ? '\nU stol band — taomlar uning hisobiga qo‘shiladi.' : '\nU stolda yangi hisob ochiladi.'}`)) return;
        post(go, 'split-table', { lines: pick.lines(), tableId: target.id }, (r) => toast(`${money(pick.sum())} → ${r.label || r.tab.tableLabel}${r.joined ? ' (hisobiga qo‘shildi)' : ''}${r.misonOrders ? ' · Mison kassasida ham o‘zgartiring' : ''}`));
      });
      paint();
      return el('div', { className: 'ctl split-box' },
        el('p', { className: 'muted small', textContent: '1) Qaysi taomlar boshqa stolga o‘tadi:' }),
        pick.node,
        el('p', { className: 'muted small', textContent: '2) Qaysi stolga (bo‘sh — yangi hisob, band — o‘sha stol hisobiga):' }),
        lazy(async () => tableGrid(allTables(await tables()).filter((t) => (!t.tab || (t.tab.id !== tab.id && t.tab.kind !== 'saboy' && mineOrFree(t.tab))) && !(tab.tableIds || []).includes(`m${t.id}`)), (t) => {
          target = t;
          paint();
        }, { picked: true })),
        go, err);
    },

    merge: () => el('div', { className: 'ctl' },
      el('p', { className: 'muted small', textContent: 'Boshqa stol hisobi shu stol hisobiga qo‘shiladi — bitta chek bo‘ladi, u stol bo‘shaydi.' }),
      lazy(async () => {
        const d = await tables();
        const seen = new Set([tab.id]);
        const list = [];
        for (const t of allTables(d)) {
          if (!t.tab || seen.has(t.tab.id) || !mineOrFree(t.tab)) continue;
          seen.add(t.tab.id);
          list.push({ id: t.tab.id, label: t.name, hall: t.hall, total: t.tab.total, waiterName: t.tab.waiterName });
        }
        for (const t of d.loose || []) {
          if (seen.has(t.id) || !mineOrFree(t)) continue;
          seen.add(t.id);
          list.push({ id: t.id, label: t.tableLabel, hall: t.hall || '', total: t.total, waiterName: t.waiterName });
        }
        if (!list.length) return el('p', { className: 'notice', textContent: onlyOwn ? 'Sizda boshqa ochiq stol yo‘q.' : 'Boshqa ochiq stol yo‘q.' });
        return el('div', { className: 'ta-pick' }, list.map((o) => {
          const b = el('button', {
            type: 'button', className: 'ta-opt',
            onclick: () => {
              if (confirm(`${o.label} hisobi ${tab.tableLabel} hisobiga qo‘shilsinmi?\nBitta chek bo‘ladi, ${o.label} bo‘shaydi.`)) post(b, 'merge', { sourceId: o.id }, (r) => toast(`${o.label} → ${r.tab.tableLabel} · ${money(r.tab.total)}`));
            },
          }, el('strong', { textContent: o.label }), el('small', { textContent: [o.hall, money(o.total), o.waiterName].filter(Boolean).join(' · ') }));
          b.setAttribute('data-tab', o.id);
          return b;
        }));
      }), err),

    stop: () => {
      const q = el('input', { type: 'search', className: 'ta-search', placeholder: 'Taomni qidiring…', ariaLabel: 'Taom qidirish' });
      const list = el('ul', { className: 'ta-stop' });
      const status = el('p', { className: 'muted small', role: 'status' });
      let menu = null;
      const paint = () => {
        const text = q.value.trim().toLowerCase();
        const items = menu.items.filter((i) => !text || i.name.toLowerCase().includes(text))
          .sort((a, b) => Number(a.available !== false) - Number(b.available !== false) || a.name.localeCompare(b.name, 'ru'));
        const off = menu.items.filter((i) => i.available === false).length;
        status.textContent = off ? `Stopda: ${off} ta taom` : 'Stopda taom yo‘q';
        list.replaceChildren(...(items.length ? items.slice(0, 120).map((i) => {
          const stopped = i.available === false;
          const b = el('button', {
            type: 'button', className: `btn btn-small ${stopped ? 'ta-on' : 'btn-danger'}`, textContent: stopped ? '✓ Bor' : '⛔ Tugadi',
            onclick: async () => {
              b.disabled = true;
              err.hidden = true;
              try {
                await api('/api/staff/stop', { method: 'POST', body: JSON.stringify({ id: i.id, available: stopped }) });
                i.available = stopped;
                dropMenuCache();
                paint();
              } catch (e) {
                fail(e.message);
                b.disabled = false;
              }
            },
          });
          if (b) b.setAttribute('data-item', i.id);
          return el('li', { className: `ta-stop-row${stopped ? ' is-stop' : ''}` },
            el('span', { className: 'ta-stop-name' }, el('strong', { textContent: i.name }), el('small', { textContent: `${i.category || ''}${stopped ? ' · STOP' : ''}` })), b);
        }) : [el('li', { className: 'muted', textContent: 'Topilmadi.' })]));
      };
      q.addEventListener('input', () => menu && paint());
      const box = el('div', { className: 'ctl' }, loading());
      api('/api/staff/menu').then((m) => {
        menu = m;
        const own = m.source === 'own';
        box.replaceChildren(
          own ? el('p', { className: 'muted small', textContent: 'Taom tugasa — “⛔ Tugadi”ni bosing: menyuda hamma (ofitsiant, kassa, sayt) uchun yopiladi. Yana bo‘lsa — “✓ Bor”.' })
            : el('p', { className: 'notice', textContent: 'Kassa Mison bilan ishlayapti: “⛔ Tugadi” sayt, ofitsiant va kassada yopadi — Mison kassasida ham stop qo‘ying.' }),
          q, status, list, err);
        paint();
      }, (e) => box.replaceChildren(el('p', { className: 'form-error', role: 'alert', textContent: e.message })));
      return box;
    },

    customer: () => {
      const name = el('input', { id: 'ta-cust-name', type: 'text', maxLength: 60, autocomplete: 'off', value: tab.customerName || '', placeholder: 'Ismi' });
      const phone = el('input', { id: 'ta-cust-phone', type: 'tel', maxLength: 20, autocomplete: 'off', inputMode: 'tel', value: tab.customerPhone || '', placeholder: '+998 90 123 45 67' });
      const save = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Saqlash' });
      save.addEventListener('click', () => post(save, 'customer', { name: name.value.trim(), phone: phone.value.trim() }, (r) => toast(r.tab.customerName || r.tab.customerPhone ? `Mijoz: ${[r.tab.customerName, r.tab.customerPhone].filter(Boolean).join(' · ')}` : 'Mijoz olib tashlandi')));
      return el('div', { className: 'ctl' },
        el('p', { className: 'muted small', textContent: 'Mijozning ismi va telefoni hisob chekida chiqadi.' }),
        el('label', { htmlFor: 'ta-cust-name', textContent: 'Ismi' }), name,
        el('label', { htmlFor: 'ta-cust-phone', textContent: 'Telefon' }), phone,
        save,
        tab.customerName || tab.customerPhone ? el('button', { type: 'button', className: 'btn-link danger', textContent: 'Mijozni olib tashlash', onclick: (e) => post(e.currentTarget, 'customer', { name: '', phone: '' }, () => toast('Mijoz olib tashlandi')) }) : '',
        err);
    },

    discount: () => {
      const type = el('select', { id: 'ta-disc-type', ariaLabel: 'Chegirma turi' }, el('option', { value: 'pct', textContent: '%' }), el('option', { value: 'sum', textContent: 'so‘m' }));
      const val = el('input', { id: 'ta-disc-val', type: 'text', inputMode: 'decimal', placeholder: '10', value: tab.discount ? String(tab.discount.value) : '' });
      const why = el('input', { id: 'ta-disc-why', type: 'text', maxLength: 120, placeholder: 'Sabab: promo-kod, doimiy mijoz, tug‘ilgan kun…', value: tab.discount?.reason || '' });
      if (tab.discount) type.value = tab.discount.type;
      const go = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Qo‘llash' });
      go.addEventListener('click', () => post(go, 'discount', { type: type.value, value: val.value, reason: why.value }, (r) => toast(`Chegirma: −${money(r.tab.discountAmt)}`)));
      return el('div', { className: 'ctl' },
        el('div', { className: 'chips quick-chips' }, [5, 10, 15, 20].map((v) => el('button', { type: 'button', textContent: `${v}%`, onclick: () => { type.value = 'pct'; val.value = v; why.focus(); } }))),
        el('label', { htmlFor: 'ta-disc-val', textContent: 'Foiz yoki summa' }), el('div', { className: 'ctl-row' }, val, type),
        el('label', { htmlFor: 'ta-disc-why', textContent: 'Sabab (promo-kod bo‘lsa — shu yerga yozing)' }), why, go,
        tab.discount ? el('button', { type: 'button', className: 'btn-link danger', textContent: 'Chegirmani olib tashlash', onclick: (e) => post(e.currentTarget, 'discount', { type: 'pct', value: 0 }, () => toast('Chegirma olib tashlandi')) }) : '',
        err);
    },

    service: () => {
      const pct = el('input', { id: 'ta-svc-pct', type: 'number', min: 0, max: 50, step: 0.5, inputMode: 'decimal', value: tab.servicePct ?? 0 });
      const go = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Qo‘llash' });
      go.addEventListener('click', () => post(go, 'service', { pct: Number(pct.value) }, (r) => toast(`Xizmat foizi: ${pctText(r.tab.servicePct)}`)));
      return el('div', { className: 'ctl' },
        el('p', { className: 'ta-now', textContent: `Hozir: ${pctText(tab.servicePct || 0)} · ${money(tab.service)}` }),
        el('div', { className: 'chips quick-chips' }, [0, 10, 12, 15].map((v) => el('button', { type: 'button', textContent: `${v}%`, ariaPressed: String(v === tab.servicePct), onclick: (e) => { pct.value = v; post(e.currentTarget, 'service', { pct: v }, () => toast(`Xizmat foizi: ${v}%`)); } }))),
        el('label', { htmlFor: 'ta-svc-pct', textContent: 'Boshqa foiz' }), el('div', { className: 'ctl-row' }, pct), go, err);
    },

    'kitchen-note': () => {
      const text = el('textarea', { id: 'ta-knote', rows: 3, maxLength: 200, placeholder: 'Masalan: 5-stolga tezroq, mehmonlar shoshyapti' });
      const has = (w) => text.value.split(/,\s*/).map((x) => x.trim().toLowerCase()).includes(w.toLowerCase());
      const chips = el('div', { className: 'chips quick-chips' });
      const paintChips = () => chips.replaceChildren(...KITCHEN_QUICK.map((w) => el('button', {
        type: 'button', textContent: w, ariaPressed: String(has(w)),
        onclick: () => {
          const parts = text.value.split(/,\s*/).map((x) => x.trim()).filter(Boolean);
          text.value = (has(w) ? parts.filter((x) => x.toLowerCase() !== w.toLowerCase()) : [...parts, w]).join(', ').slice(0, 200);
          paintChips();
        },
      })));
      text.addEventListener('input', paintChips);
      paintChips();
      const go = el('button', { type: 'button', className: 'btn btn-wide', textContent: '📨 Oshxonaga yuborish' });
      go.addEventListener('click', () => post(go, 'kitchen-note', { text: text.value.trim() }, (r) => toast(`Oshxonaga chiqdi: ${(r.stations || []).join(', ')}`)));
      return el('div', { className: 'ctl' },
        el('p', { className: 'muted small', textContent: 'Shu stol taomlari tayyorlanayotgan joy(lar)ga katta yozuvli qisqa chek chiqadi.' }),
        chips, text, go, err);
    },

    note: () => {
      const text = el('textarea', { id: 'ta-note', rows: 3, maxLength: 200, value: tab.note || '', placeholder: 'Hisob chekida chiqadigan izoh' });
      const go = el('button', { type: 'button', className: 'btn btn-wide', textContent: 'Saqlash' });
      go.addEventListener('click', () => post(go, 'note', { text: text.value.trim() }, (r) => toast(r.tab.note ? 'Chekka izoh saqlandi' : 'Izoh olib tashlandi')));
      return el('div', { className: 'ctl' },
        el('p', { className: 'muted small', textContent: 'Izoh mijozga beriladigan hisob chekining pastida chiqadi.' }),
        el('div', { className: 'chips quick-chips' }, BILL_QUICK.map((w) => el('button', { type: 'button', textContent: w, onclick: () => { text.value = text.value ? `${text.value}, ${w}`.slice(0, 200) : w; } }))),
        text, go,
        tab.note ? el('button', { type: 'button', className: 'btn-link danger', textContent: 'Izohni olib tashlash', onclick: (e) => post(e.currentTarget, 'note', { text: '' }, () => toast('Izoh olib tashlandi')) }) : '',
        err);
    },
  };

  /* ───────── menyu (rasmdagidek uch guruh) ───────── */
  const hasItems = tab.rounds.some((o) => o.status === 'qabul' && o.items.length);
  const GROUPS = [
    ['Ma’lumotni o‘zgartirish', [
      { key: 'move', icon: '⇄', label: 'Stol № o‘zgartirish', perm: ['tab.move'], value: tab.tableLabel, off: saboy ? 'Saboy — stolga o‘tkazish “Buyurtma turi”da' : '' },
      { key: 'guests', icon: '👥', label: 'Mehmonlar soni', perm: ['order.create'], value: tab.guests ? `${tab.guests} kishi` : '—' },
      { key: 'waiter', icon: '👤', label: 'Ofitsiantni o‘zgartirish', perm: ['tab.waiter'], value: tab.waiterName || 'yo‘q' },
      { key: 'type', icon: '🥡', label: 'Buyurtma turi', perm: ['tab.move'], value: saboy ? 'Saboy' : 'Zal', off: splitKind ? 'Ajratilgan chekda tur o‘zgarmaydi' : '' },
      { key: 'history', icon: '🕘', label: 'Mahsulot va chek tarixi', perm: [], value: '' },
    ]],
    ['Buyurtmalarda ishlash', [
      { key: 'split', icon: '✂', label: 'Hisobni to‘lov uchun ajratish', perm: ['tab.split'], value: '', off: hasItems ? '' : 'Qabul qilingan taom yo‘q' },
      { key: 'split-table', icon: '↗', label: 'Boshqa stolga ajratish', perm: ['tab.split', 'tab.move'], value: '', off: hasItems ? '' : 'Qabul qilingan taom yo‘q' },
      { key: 'merge', icon: '⧉', label: 'Birlashtirish', perm: ['tab.merge'], value: '' },
    ]],
    ['Boshqa', [
      { key: 'stop', icon: '⛔', label: 'Stop-list', perm: ['menu.stop'], value: '', always: true },
      { key: 'customer', icon: '🙍', label: 'Mijoz', perm: ['order.create'], value: tab.customerName || tab.customerPhone || '' },
      { key: 'discount', icon: '%', label: 'Chegirma (promo-kod)', perm: ['tab.discount'], value: tab.discount ? `−${discountText(tab.discount)}` : '' },
      { key: 'service', icon: '½', label: 'Xizmat foizi', perm: ['tab.service'], value: saboy ? '' : pctText(tab.servicePct || 0), off: saboy ? 'Saboyda xizmat foizi olinmaydi' : '' },
      { key: 'kitchen-note', icon: '👨‍🍳', label: 'Oshxonaga izoh', perm: ['order.create'], value: '', off: hasItems ? '' : 'Hali oshxonaga taom chiqmagan' },
      { key: 'note', icon: '🧾', label: 'Chekka izoh', perm: ['bill.print'], value: tab.note || '' },
    ]],
  ];
  if (extra.length) GROUPS.push(['Chek', extra]);
  const ALL = GROUPS.flatMap(([, list]) => list);
  const tip = el('p', { className: 'ta-tip', role: 'status', hidden: true });
  const say = (t) => {
    tip.textContent = t;
    tip.hidden = false;
  };

  function row(a) {
    const allowed = a.perm.every(can);
    const off = !allowed ? '' : !isOpen && a.key !== 'history' && !a.always ? 'Hisob yopilgan' : a.off || '';
    const b = el('button', {
      type: 'button', className: `ta-row${!allowed ? ' is-locked' : ''}${off ? ' is-off' : ''}`, ariaDisabled: String(!allowed || Boolean(off)),
      onclick: () => {
        if (!allowed) return say(LOCK_HINT);
        if (off) return say(off);
        if (!a.run) return showPanel(a.key);
        dlg.close();
        a.run();
      },
    },
    el('b', { className: 'ta-ico', ariaHidden: 'true', textContent: a.icon }),
    el('span', { className: 'ta-label', textContent: a.label }),
    el('span', { className: 'ta-val', textContent: !allowed ? '🔒' : off ? '' : a.value }),
    el('span', { className: 'ta-chev', ariaHidden: 'true', textContent: '›' }));
    b.setAttribute('data-act', a.key);
    return b;
  }

  function showMenu() {
    title.replaceChildren('Amallar', el('small', { className: 'ta-sub', textContent: tab.tableLabel }));
    back.hidden = true;
    tip.hidden = true;
    err.hidden = true;
    body.replaceChildren(
      !isOpen ? el('p', { className: 'notice', textContent: 'Hisob yopilgan — tarixni ko‘rish mumkin.' }) : '',
      ...GROUPS.map(([name, list]) => el('section', { className: 'ta-group' },
        el('h3', { className: 'ta-group-h', textContent: name }),
        el('div', { className: 'ta-list' }, list.map(row)))),
      tip);
  }

  function showPanel(key) {
    const a = ALL.find((x) => x.key === key);
    title.replaceChildren(a.label, el('small', { className: 'ta-sub', textContent: tab.tableLabel }));
    back.hidden = false;
    err.hidden = true;
    body.replaceChildren(PANELS[key]());
    body.scrollTop = 0;
  }

  document.body.append(dlg);
  dlg.showModal();
  const first = start && ALL.find((x) => x.key === start);
  if (first && first.perm.every(can) && !first.off && (isOpen || first.always || first.key === 'history')) showPanel(start);
  else showMenu();
  return dlg;
}
