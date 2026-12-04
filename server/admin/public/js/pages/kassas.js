import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card, saveBar } from '../ui.js';

// 🧾 Kassalar: bir nechta kassa paneli (masalan, pastda asosiy kassa, 2-etajda ikkinchisi). Har kassaning o'z chek
// printeri va zallari bor: stol hisobi va to'lov cheki o'sha printerdan chiqadi. Qaysi kompyuter qaysi kassa —
// "Qurilmalar" bo'limida belgilanadi.

const kid = () => `k${Math.random().toString(36).slice(2, 8)}`;

export async function render(root) {
  let data = await api('/kitchen');
  let devices = await api('/devices').catch(() => ({ items: [] }));
  const withKassa = (list) => (list?.length ? list : [{ id: 'k1', name: 'Asosiy kassa', printerId: '', halls: [] }]).map((x) => ({ ...x, halls: [...(x.halls || [])] }));
  const st = { kassas: withKassa(data.kitchen.kassas) };
  const form = el('div', { className: 'kassa-form' });
  const bar = saveBar(form, save);
  const listBox = el('ul', { className: 'item-list kassa-list' });
  const halls = () => data.halls || [];
  const dirty = () => form.dispatchEvent(new Event('input', { bubbles: true }));
  const agentName = (id) => data.agents.find((a) => a.id === id)?.name || '';

  const printerSelect = (value) => el('select', { ariaLabel: 'Kassa printeri' },
    el('option', { value: '', textContent: data.printers.length ? '— printer tanlanmagan —' : '— printer yo‘q (Chek printerlar → qidirish) —' }),
    ...data.printers.map((p) => el('option', { value: p.id, textContent: `${p.type === 'win' ? '🔌' : '📶'} ${p.name}${agentName(p.agentPin || p.agentId) ? ` · ${agentName(p.agentPin || p.agentId)}` : ''}${p.found ? '' : ' (topilmadi)'}`, selected: p.id === value })));

  function paint() {
    listBox.replaceChildren(...st.kassas.map((x, i) => {
      const name = el('input', { type: 'text', className: 'kassa-name', value: x.name, maxLength: 30, ariaLabel: 'Kassa nomi', placeholder: `Kassa ${i + 1}` });
      name.addEventListener('input', () => (x.name = name.value));
      const sel = printerSelect(x.printerId);
      sel.addEventListener('change', () => (x.printerId = sel.value));
      const chips = el('div', { className: 'filter-chips', style: 'flex-wrap: wrap' }, ...halls().map((h) => {
        const on = x.halls.includes(h);
        const other = st.kassas.find((y) => y !== x && y.halls.includes(h));
        return el('button', {
          type: 'button', ariaPressed: String(on), textContent: `${on ? '✓ ' : ''}${h}${other ? ` (${other.name})` : ''}`,
          onclick: () => {
            for (const y of st.kassas) y.halls = y.halls.filter((n) => n !== h); // bir zal — bitta kassaga
            if (!on) x.halls.push(h);
            dirty();
            paint();
          },
        });
      }));
      const pcs = (devices.items || []).filter((d) => d.access === 'approved' && d.kassaId === x.id);
      return el('li', { className: 'kassa-row' },
        el('div', { className: 'row wrap align-center' },
          el('strong', { className: 'kassa-num', textContent: i === 0 ? '★' : `${i + 1}.`, title: i === 0 ? 'Asosiy kassa — zali tanlanmagan stollar va yetkazish cheklari shu yerdan' : '' }),
          name, sel,
          st.kassas.length > 1 ? btn('O‘chirish', () => {
            if (!confirm(`“${x.name}” kassasi o‘chirilsinmi?`)) return;
            st.kassas.splice(i, 1);
            dirty();
            paint();
          }, 'btn-text btn-small danger') : ''),
        halls().length ? el('div', { className: 'stack-sm' },
          el('p', { className: 'muted small', textContent: st.kassas.length > 1 ? 'Qaysi zallar stollarining hisobi shu kassa printeridan chiqsin:' : 'Zallar (bitta kassa — hammasi shu kassadan):' }), chips) : '',
        el('p', { className: 'small muted', textContent: pcs.length ? `Kassa kompyuterlari: ${pcs.map((d) => d.name).join(', ')}` : i === 0 ? 'Biriktirilgan kompyuter yo‘q — kassa sahifasi ochilgan har qanday kompyuter shu kassadan chiqaradi.' : 'Biriktirilgan kompyuter yo‘q — “Qurilmalar” bo‘limida kompyuterni shu kassaga biriktiring.' }));
    }));
  }

  async function save() {
    const kassas = st.kassas.map((x, i) => ({ id: x.id, name: x.name.trim() || `Kassa ${i + 1}`, printerId: x.printerId, halls: x.halls }));
    const r = await api('/kitchen', { method: 'PUT', body: { kassas } });
    st.kassas = withKassa(r.kitchen.kassas);
    paint();
  }

  paint();
  form.append(
    card('🧾 Kassa panellari', 'Har bir kassa — alohida panel: o‘z nomi, chek printeri va zallari. Hozircha bitta yetsa — bittasini qoldiring; keyin “+ Kassa qo‘shish” bilan ko‘paytirasiz (10 tagacha).',
      listBox,
      el('div', { className: 'row wrap' }, btn('+ Kassa qo‘shish', () => {
        st.kassas.push({ id: kid(), name: `${st.kassas.length + 1}-kassa`, printerId: '', halls: [] });
        dirty();
        paint();
        listBox.querySelector('.kassa-row:last-child .kassa-name')?.select();
      }, 'btn-ghost btn-small'))),
    bar.node);
  root.append(
    pageHead('Kassalar', 'Stol hisobi va to‘lov cheki qaysi printerdan chiqishi. Ofitsiant stol hisobini chiqarsa — stol zali biriktirilgan kassa printeridan; kassa kompyuteri — o‘z kassasidan.',
      btn('Yangilash', (e) => busy(e.currentTarget, '…', async () => {
        data = await api('/kitchen');
        devices = await api('/devices').catch(() => devices);
        st.kassas = withKassa(data.kitchen.kassas);
        paint();
      }), 'btn-ghost')),
    form,
    card('Qaysi kompyuter qaysi kassa', '', el('ol', { className: 'steps' },
      el('li', {}, '“', el('a', { href: '#/qurilmalar', textContent: 'Qurilmalar' }), '” bo‘limida har bir kassa kompyuteriga kassani tanlang.'),
      el('li', {}, 'Zaldagi monoblok yoki ofitsiant telefoniga o‘z ', el('b', { textContent: 'hisob printeri' }), 'ni ham o‘sha yerda berasiz — hisob kassaga bormasdan, yonidagi printerdan chiqadi.'),
      el('li', {}, 'Printer ro‘yxatda yo‘qmi? “', el('a', { href: '#/printerlar', textContent: 'Chek printerlar' }), '” bo‘limida qidiring.'))));
  if (!data.printers.length) toast('Hali printer topilmagan — avval “Chek printerlar” bo‘limida qidiring.', 'error');
}
