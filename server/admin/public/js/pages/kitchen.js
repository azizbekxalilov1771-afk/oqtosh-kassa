import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card, saveBar } from '../ui.js';

// Tayyorlash joylari: Salat, Issiq ovqat, Somsa, Shashlik... — har bo'lim cheki o'z printeridan.
// Printerlar — "Chek printerlar" bo'limida (kompyuterlar o'zi topadi), kassa printerlari — "Kassalar" bo'limida.

const SKIP = '__skip';

const rid = () => `st${Math.random().toString(16).slice(2, 8)}`;

export async function render(root) {
  let data = await api('/kitchen');
  const k = data.kitchen;
  const cats = data.kitchen.menu.categories;
  const menuItems = data.kitchen.menu.items;
  const knownCats = new Set(cats);
  const knownItems = new Set(menuItems.map((i) => i.id));

  // ── tahrir holati ──
  const st = {
    enabled: Boolean(k.enabled),
    stations: k.stations.map((s) => ({ ...s })),
    otherStationId: k.otherStationId || '',
    sources: { qr: k.sources?.qr !== false, staff: k.sources?.staff !== false, delivery: k.sources?.delivery !== false },
    catMap: {},
    itemMap: {},
  };
  for (const c of cats) st.catMap[c] = '';
  for (const c of k.skip?.categories || []) if (knownCats.has(c)) st.catMap[c] = SKIP;
  for (const s of st.stations) for (const c of s.categories || []) if (knownCats.has(c) && !st.catMap[c]) st.catMap[c] = s.id;
  for (const i of k.skip?.items || []) if (knownItems.has(i)) st.itemMap[i] = SKIP;
  for (const s of st.stations) for (const i of s.items || []) if (knownItems.has(i)) st.itemMap[i] = s.id;

  const form = el('div', { className: 'kitchen-form' });
  const bar = saveBar(form, save);

  async function reload() {
    data = await api('/kitchen');
    paintStations();
  }
  const agentName = (id) => (data.agents || []).find((a) => a.id === id)?.name || '';

  /* ───────── Tayyorlash joylari ───────── */
  const enabled = el('input', { type: 'checkbox', className: 'switch', checked: st.enabled });
  enabled.addEventListener('change', () => (st.enabled = enabled.checked));
  const stationList = el('div', { className: 'station-list' });
  const mapBox = el('div', { className: 'cat-map' });
  const itemBox = el('div', { className: 'item-map' });
  const otherSel = el('select', { ariaLabel: 'Boshqa taomlar' });
  otherSel.addEventListener('change', () => (st.otherStationId = otherSel.value));

  const printerOptions = (value) => {
    const s = el('select', { ariaLabel: 'Printer' }, el('option', { value: '', textContent: '— printer tanlanmagan —' }),
      ...data.printers.map((p) => el('option', { value: p.id, textContent: `${p.type === 'win' ? '🔌' : '📶'} ${p.name}${(data.agents || []).length > 1 && agentName(p.agentPin || p.agentId) ? ` · ${agentName(p.agentPin || p.agentId)}` : ''}${p.found ? '' : ' (topilmadi)'}` })));
    s.value = data.printers.some((p) => p.id === value) ? value : '';
    return s;
  };
  const stationOptions = (sel, value, { other = true } = {}) => {
    const otherName = st.stations.find((s) => s.id === st.otherStationId)?.name;
    sel.replaceChildren(
      ...(other ? [el('option', { value: '', textContent: otherName ? `↳ boshqa taomlar bilan (${otherName})` : '— chiqmaydi (joy tanlanmagan)' })] : []),
      ...st.stations.map((s) => el('option', { value: s.id, textContent: `${s.on === false ? '⏸ ' : ''}${s.name}` })),
      el('option', { value: SKIP, textContent: '✕ oshxonaga chiqmasin' }));
    sel.value = [...sel.options].some((o) => o.value === value) ? value : '';
  };

  function paintStations() {
    stationList.replaceChildren(...st.stations.map((s, i) => {
      const name = el('input', { value: s.name, maxLength: 30, ariaLabel: 'Joy nomi', className: 'station-name' });
      name.addEventListener('change', () => {
        s.name = name.value.trim() || `Bo‘lim ${i + 1}`;
        paintMap();
      });
      const printer = printerOptions(s.printerId);
      printer.classList.add('st-printer');
      printer.addEventListener('change', () => {
        s.printerId = printer.value;
      });
      const copies = el('select', { ariaLabel: 'Nusxa', className: 'st-copies' }, ...[1, 2, 3].map((n) => el('option', { value: String(n), textContent: `${n} nusxa` })));
      copies.value = String(s.copies || 1);
      copies.addEventListener('change', () => (s.copies = Number(copies.value)));
      const beep = el('input', { type: 'checkbox', checked: Boolean(s.beep) });
      beep.addEventListener('change', () => (s.beep = beep.checked));
      const on = el('input', { type: 'checkbox', className: 'switch', checked: s.on !== false, ariaLabel: 'Yoqilgan' });
      on.addEventListener('change', () => {
        s.on = on.checked;
        paintMap();
      });
      const count = cats.filter((c) => st.catMap[c] === s.id).length + Object.values(st.itemMap).filter((v) => v === s.id).length;
      const del = el('button', { type: 'button', className: 'icon-btn danger st-del', textContent: '×', ariaLabel: `${s.name} — o‘chirish`, onclick: () => {
        if (!confirm(`“${s.name}” o‘chirilsinmi? Unga bog‘langan taomlar “boshqa taomlar” joyiga o‘tadi.`)) return;
        st.stations.splice(i, 1);
        for (const c of cats) if (st.catMap[c] === s.id) st.catMap[c] = '';
        for (const id of Object.keys(st.itemMap)) if (st.itemMap[id] === s.id) delete st.itemMap[id];
        if (st.otherStationId === s.id) st.otherStationId = '';
        form.dispatchEvent(new Event('input', { bubbles: true }));
        paintStations();
      } });
      return el('div', { className: `station-row${s.on === false ? ' is-off' : ''}` },
        el('label', { className: 'toggle station-on', title: 'Yoqilgan' }, on),
        name, printer, copies,
        el('label', { className: 'check small st-beep', title: 'Chek chiqqanda printer ovoz chiqaradi (qo‘llasa)' }, beep, ' 🔔'),
        el('span', { className: 'muted small station-count', textContent: count ? `${count} ta bog‘langan` : 'bo‘sh' }),
        del);
    }));
    paintMap();
  }

  function paintMap() {
    stationOptions(otherSel, st.otherStationId, { other: false });
    otherSel.prepend(el('option', { value: '', textContent: '— chiqmasin —' }));
    otherSel.querySelector(`option[value="${SKIP}"]`)?.remove();
    otherSel.value = st.stations.some((s) => s.id === st.otherStationId) ? st.otherStationId : '';
    const counts = Object.fromEntries(cats.map((c) => [c, menuItems.filter((i) => i.category === c).length]));
    mapBox.replaceChildren(...(cats.length ? cats.map((c) => {
      const sel = el('select', { ariaLabel: `${c} — qayerda tayyorlanadi` });
      stationOptions(sel, st.catMap[c]);
      sel.addEventListener('change', () => {
        st.catMap[c] = sel.value;
        paintStationCounts();
      });
      return el('div', { className: 'cat-row' }, el('span', { className: 'cat-name' }, c, el('small', { className: 'muted', textContent: ` · ${counts[c]} ta` })), sel);
    }) : [el('p', { className: 'notice warn', textContent: 'Menyu yuklanmadi — kategoriyalar ko‘rinmayapti. Saqlasangiz ham avvalgi bog‘lashlar o‘chmaydi.' })]));
    paintItems();
  }

  function paintStationCounts() {
    const rows = stationList.querySelectorAll('.station-count');
    st.stations.forEach((s, i) => {
      const n = cats.filter((c) => st.catMap[c] === s.id).length + Object.values(st.itemMap).filter((v) => v === s.id).length;
      if (rows[i]) rows[i].textContent = n ? `${n} ta bog‘langan` : 'bo‘sh';
    });
  }

  // Alohida taom: kategoriyasidan boshqa joyga (masalan, "Lag‘mon" kategoriyasi oshxonada, lekin "Qovurma lag‘mon" — boshqa)
  const search = el('input', { type: 'search', placeholder: 'Taom nomini yozing…', ariaLabel: 'Taom qidirish', className: 'item-search' });
  const found = el('ul', { className: 'item-found' });
  search.addEventListener('input', (e) => {
    e.stopPropagation();
    const q = search.value.trim().toLowerCase();
    found.replaceChildren(...(q.length < 2 ? [] : menuItems.filter((i) => i.name.toLowerCase().includes(q) && !(i.id in st.itemMap)).slice(0, 8).map((i) => el('li', {},
      el('button', { type: 'button', className: 'btn-link', onclick: () => {
        st.itemMap[i.id] = st.catMap[i.category] && st.catMap[i.category] !== SKIP ? st.catMap[i.category] : st.stations[0]?.id || SKIP;
        search.value = '';
        found.replaceChildren();
        form.dispatchEvent(new Event('input', { bubbles: true }));
        paintItems();
        paintStationCounts();
      } }, i.name, el('small', { className: 'muted', textContent: ` · ${i.category}` }))))));
  });
  function paintItems() {
    const ids = Object.keys(st.itemMap).filter((id) => knownItems.has(id));
    itemBox.replaceChildren(...ids.map((id) => {
      const it = menuItems.find((i) => i.id === id);
      const sel = el('select', { ariaLabel: `${it.name} — qayerda tayyorlanadi` });
      stationOptions(sel, st.itemMap[id], { other: false });
      sel.addEventListener('change', () => {
        st.itemMap[id] = sel.value;
        paintStationCounts();
      });
      return el('div', { className: 'cat-row' }, el('span', { className: 'cat-name' }, it.name, el('small', { className: 'muted', textContent: ` · ${it.category}` })), sel,
        el('button', { type: 'button', className: 'icon-btn danger', textContent: '×', ariaLabel: 'Olib tashlash', onclick: () => {
          delete st.itemMap[id];
          form.dispatchEvent(new Event('input', { bubbles: true }));
          paintItems();
          paintStationCounts();
        } }));
    }));
  }

  const addStation = btn('+ Tayyorlash joyi qo‘shish', () => {
    if (st.stations.length >= 12) return toast('Ko‘pi bilan 12 ta.', 'error');
    st.stations.push({ id: rid(), name: `Bo‘lim ${st.stations.length + 1}`, printerId: '', categories: [], items: [], copies: 1, beep: false, on: true });
    form.dispatchEvent(new Event('input', { bubbles: true }));
    paintStations();
    stationList.querySelector('.station-row:last-child .station-name')?.select();
  }, 'btn-ghost btn-small');

  const src = (key, label) => {
    const i = el('input', { type: 'checkbox', checked: st.sources[key] });
    i.addEventListener('change', () => (st.sources[key] = i.checked));
    return el('label', { className: 'check' }, i, ` ${label}`);
  };

  /* ───────── saqlash ───────── */
  async function save() {
    const stations = st.stations.map((s) => ({
      id: s.id, name: s.name, printerId: s.printerId, copies: s.copies || 1, beep: Boolean(s.beep), on: s.on !== false,
      // menyuda hozir ko'rinmayotgan bog'lashlar saqlanib qoladi
      categories: [...(s.categories || []).filter((c) => !knownCats.has(c)), ...cats.filter((c) => st.catMap[c] === s.id)],
      items: [...(s.items || []).filter((i) => !knownItems.has(i)), ...Object.keys(st.itemMap).filter((i) => st.itemMap[i] === s.id)],
    }));
    const skip = {
      categories: [...(k.skip?.categories || []).filter((c) => !knownCats.has(c)), ...cats.filter((c) => st.catMap[c] === SKIP)],
      items: [...(k.skip?.items || []).filter((i) => !knownItems.has(i)), ...Object.keys(st.itemMap).filter((i) => st.itemMap[i] === SKIP)],
    };
    if (st.enabled && !stations.some((s) => s.on && s.printerId)) throw new Error('Kamida bitta tayyorlash joyiga printer tanlang (yoki oshxona cheklarini o‘chiring).');
    const r = await api('/kitchen', { method: 'PUT', body: { enabled: st.enabled, stations, otherStationId: st.otherStationId, sources: st.sources, skip } });
    st.stations = r.kitchen.stations.map((s) => ({ ...s }));
    k.skip = r.kitchen.skip;
  }

  const testAll = btn('🧾 Sinov: har bir joyga chek', (e) => {
    if (window.__adminDirty) return toast('Avval o‘zgarishlarni saqlang.', 'error');
    busy(e.currentTarget, 'Yuborilmoqda…', async () => {
      try {
        const r = await api('/kitchen/test', { method: 'POST', body: {} });
        toast(`Yuborildi: ${r.stations.join(', ')}${r.missing?.length ? ` · printer yo‘q: ${r.missing.join(', ')}` : ''}`);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }, 'btn-ghost');

  paintStations();

  const misonWarn = data.misonOn && data.posMode !== 'own'
    ? el('p', { className: 'notice warn', textContent: 'Mison kassasi ham oshxonaga chek chiqarayotgan bo‘lsa, yoqsangiz cheklar ikki marta chiqadi. Bittasini qoldiring: yoki Mison’dagi oshxona printerlarini, yoki shu yerdagisini.' })
    : '';

  form.append(
    card('Tayyorlash joylari', 'Har bir joy (bo‘lim) o‘z printeriga ega. Buyurtma qabul qilinganda taomlar bo‘limlarga bo‘linib, har biri o‘z printeridan chiqadi.',
      el('label', { className: 'toggle big-toggle' }, enabled, el('span', {}, el('b', { textContent: 'Oshxona cheklari yoqilgan' }), ' — qabul qilingan buyurtma darhol tayyorlash joylariga chiqadi')),
      misonWarn,
      el('div', { className: 'station-head muted small' }, el('span', { textContent: 'Yoq.' }), el('span', { textContent: 'Nomi' }), el('span', { textContent: 'Printer' }), el('span', { textContent: 'Nusxa' }), el('span', { textContent: 'Signal' })),
      stationList, el('div', { className: 'row' }, addStation)),
    card('Qaysi taom qayerda tayyorlanadi', 'Menyu kategoriyasini tayyorlash joyiga bog‘lang. Menyuga yangi kategoriya qo‘shilsa — “boshqa taomlar” joyiga boradi.',
      el('div', { className: 'cat-row is-other' }, el('span', { className: 'cat-name' }, el('b', { textContent: 'Boshqa taomlar' }), el('small', { className: 'muted', textContent: ' · bog‘lanmagan va yangi kategoriyalar' })), otherSel),
      mapBox,
      el('h3', { className: 'sub-title', textContent: 'Alohida taomlar' }),
      el('p', { className: 'muted small', textContent: 'Taom o‘z kategoriyasidan boshqa joyda tayyorlansa (masalan, “Shashlik” kategoriyasida, lekin tandirda pishadi) — shu yerda alohida bog‘lang.' }),
      itemBox, el('div', { className: 'item-pick' }, search, found)),
    card('Qaysi buyurtmalar chiqsin', '',
      el('div', { className: 'checks' },
        src('qr', 'Mijoz QR orqali bergan buyurtma (ofitsiant qabul qilganda)'),
        src('staff', 'Ofitsiant yoki kassa o‘zi yozgan buyurtma'),
        src('delivery', 'Yetkazib berish (kassa qabul qilganda)'))),
    bar.node);

  const noPrinter = data.printers.length ? '' : el('div', { className: 'notice warn' },
    el('p', { textContent: 'Hali printer topilmagan. Printerlarni kompyuter topadi: avval kompyuterni ulang, keyin “Chek printerlar” bo‘limida qidiring.' }),
    el('div', { className: 'row wrap' }, el('a', { href: '#/kompyuterlar', className: 'btn btn-small', textContent: '🖥 Kompyuterlar' }), el('a', { href: '#/printerlar', className: 'btn btn-ghost btn-small', textContent: '🖨 Chek printerlar' })));
  root.append(
    pageHead('Tayyorlash joylari', 'Salat, issiq ovqat, somsa, shashlik, bar — har bir joyning cheki o‘z printeridan chiqadi.',
      testAll, btn('Yangilash', (e) => busy(e.currentTarget, '…', reload), 'btn-ghost')),
    noPrinter,
    form,
    el('p', { className: 'muted small', textContent: 'Kassa (hisob va to‘lov) printerlari — “Kassalar” bo‘limida. Printerlarni qidirish va sozlash — “Chek printerlar”. Yangi kompyuter ulash — “Kompyuterlar”.' }));
}
