import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card, fmtDateTime } from '../ui.js';

// 🖨 Chek printerlar: kompyuterlar Wi‑Fi/LAN va USB'dan topgan printerlar — kompyuter bo'yicha guruhlangan.
// Qidirish, sinov, nomi, qog'oz eni, qaysi kompyuter chiqarishi, IP bilan qo'shish. Telefondan ham ishlaydi.

const JOB = { new: 'navbatda', retry: 'qayta urinilmoqda', done: '✓ chiqdi', error: 'chiqmadi', expired: 'chiqmadi (vaqti o‘tdi)' };
const KIND = { kitchen: 'Oshxona', tab: 'Hisob', paid: 'To‘lov', order: 'Buyurtma', test: 'Sinov', paidorder: 'To‘lov', shift: 'Smena', qr: 'QR' };
const ago = (iso) => {
  if (!iso) return '—';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'hozirgina';
  if (m < 60) return `${m} daq oldin`;
  if (m < 24 * 60) return `${Math.round(m / 60)} soat oldin`;
  return fmtDateTime(iso);
};

export async function render(root) {
  let data = await api('/kitchen');
  const box = el('div', { className: 'printer-groups' });
  const jobsList = el('ul', { className: 'job-list' });
  const ringBox = el('div', { className: 'printer-status' });

  async function reload() {
    data = await api('/kitchen');
    paint();
    paintJobs();
    paintRing();
  }
  const usage = (id) => [
    ...(data.kitchen.stations || []).filter((s) => s.printerId === id).map((s) => `🔥 ${s.name}`),
    ...(data.kitchen.kassas || []).filter((x) => x.printerId === id).map((x) => `🧾 ${x.name}`),
  ];
  const agentName = (id) => data.agents.find((a) => a.id === id)?.name || '';

  async function waitScan(ids) {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, i < 3 ? 4000 : 3000));
      data = await api('/kitchen').catch(() => data);
      paint();
      if (!data.agents.some((a) => ids.includes(a.id) && a.scanning)) break;
    }
    const left = data.agents.filter((a) => ids.includes(a.id) && a.scanning);
    if (left.length) toast(`${left.map((a) => a.name).join(', ')} hali javob bermadi — kompyuter yoqilgan va dastur ochiqligini tekshiring.`, 'error');
    else toast(`Topildi: ${data.printers.filter((p) => p.found).length} ta printer.`);
  }
  const scan = (agentId) => async (e) => busy(e.currentTarget, 'Qidirilmoqda…', async () => {
    try {
      await api('/print-agent/scan', { method: 'POST', body: { agentId } });
      toast('Qidirilmoqda — kompyuter o‘z Wi‑Fi tarmog‘ini tekshiryapti (10–30 soniya).');
      const ids = agentId === 'all' ? data.agents.filter((a) => a.online).map((a) => a.id) : [agentId];
      await waitScan(ids);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  function printerRow(p) {
    const used = usage(p.id);
    const paper = el('select', { className: 'mini-select', ariaLabel: 'Qog‘oz eni' },
      el('option', { value: '80', textContent: '80 mm' }), el('option', { value: '58', textContent: '58 mm' }));
    paper.value = String(p.paper);
    paper.addEventListener('change', async () => {
      try {
        await api(`/printers/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { paper: Number(paper.value) } });
        p.paper = Number(paper.value);
        toast('Qog‘oz eni saqlandi.');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    // qaysi kompyuter chiqarsin: avtomatik (topgan kompyuter) yoki tanlangani
    const who = el('select', { className: 'mini-select', ariaLabel: 'Qaysi kompyuter chiqaradi' },
      el('option', { value: '', textContent: `Avto${p.agentId ? `: ${agentName(p.agentId)}` : ''}` }),
      ...data.agents.map((a) => el('option', { value: a.id, textContent: `${a.main ? '★ ' : ''}${a.name}`, selected: p.agentPin === a.id })));
    who.addEventListener('change', async () => {
      try {
        await api(`/printers/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { agentPin: who.value } });
        toast(who.value ? `Endi ${agentName(who.value)} chiqaradi.` : 'Avtomatik: printerni topgan kompyuter chiqaradi.');
        await reload();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    const details = p.type === 'win'
      ? [`USB / Windows printer${p.winHost ? ` · ${p.winHost}` : ''}`, p.driver]
      : [`${p.ip}${p.port !== 9100 ? `:${p.port}` : ''}`, p.mac && `MAC ${p.mac.replace(/(..)(?!$)/g, '$1:')}`, p.model, p.manual && 'qo‘lda qo‘shilgan'];
    const seenOthers = (p.seenBy || []).filter((id) => id !== (p.agentPin || p.agentId)).map(agentName).filter(Boolean);
    return el('li', { className: `item device-item${used.length ? ' is-station' : ''}` },
      el('span', { className: 'device-kind', textContent: p.type === 'win' ? '🔌' : '📶', ariaHidden: 'true' }),
      el('div', { className: 'item-main' },
        el('h3', {}, p.name, ...used.map((u) => el('span', { className: 'role-badge is-cashier', textContent: u })),
          el('span', { className: `dot ${p.found ? 'is-on' : ''}`, title: p.found ? 'Tarmoqda topildi' : 'Oxirgi qidiruvda topilmadi' })),
        el('p', { className: 'muted', textContent: details.filter(Boolean).join(' · ') }),
        el('p', { className: 'small muted', textContent: [p.found ? 'tarmoqda bor' : `oxirgi qidiruvda topilmadi${p.lastSeenAt ? ` (ko‘rilgan: ${ago(p.lastSeenAt)})` : ''}`, p.lastPrintAt && `oxirgi chek: ${ago(p.lastPrintAt)}`, seenOthers.length && `buni ${seenOthers.join(', ')} ham ko‘radi`].filter(Boolean).join(' · ') }),
        p.lastError ? el('p', { className: 'small warn-text', textContent: `Xato: ${p.lastError} (${ago(p.lastErrorAt)})` }) : '',
        used.length ? '' : el('p', { className: 'small muted', textContent: 'Hali hech qayerga biriktirilmagan — “Tayyorlash joylari” yoki “Kassalar”da tanlang.' })),
      el('div', { className: 'item-actions' },
        btn('🖨 Sinov', (e) => busy(e.currentTarget, '…', async () => {
          try {
            const r = await api(`/printers/${encodeURIComponent(p.id)}/test`, { method: 'POST', body: {} });
            toast(r.online ? 'Sinov cheki yuborildi — printerdan uning nomi chiqadi.' : 'Yuborildi, lekin kompyuter o‘chiq — yoqilganda chiqadi.');
            setTimeout(() => reload().catch(() => {}), 6000);
          } catch (err) {
            toast(err.message, 'error');
          }
        }), 'btn-small'),
        paper,
        data.agents.length > 1 ? who : '',
        btn('Nomi', async (e) => {
          const name = prompt('Printer nomi (masalan: Salat printeri, 2-etaj kassa):', p.label || '');
          if (name === null) return;
          busy(e.currentTarget, '…', async () => {
            try {
              await api(`/printers/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { label: name } });
              await reload();
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        }, 'btn-ghost btn-small'),
        btn('O‘chirish', (e) => {
          if (!confirm(`${p.name} ro‘yxatdan o‘chirilsinmi?${used.length ? ` U ${used.join(', ')} uchun tanlangan.` : ''} Keyingi qidiruvda tarmoqda bo‘lsa, qaytadan paydo bo‘ladi.`)) return;
          busy(e.currentTarget, '…', async () => {
            try {
              await api(`/printers/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
              await reload();
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        }, 'btn-text btn-small danger')));
  }

  function paint() {
    const groups = data.agents.map((a) => ({ a, ps: data.printers.filter((p) => (p.agentPin || p.agentId) === a.id) }));
    const orphan = data.printers.filter((p) => !data.agents.some((a) => a.id === (p.agentPin || p.agentId)));
    if (!data.agents.length) {
      box.replaceChildren(el('div', { className: 'notice warn' },
        el('p', { textContent: 'Hali hech bir kompyuter ulanmagan. Printerlarni kompyuter topadi — avval “Kompyuterlar” bo‘limida kassa kompyuterini ulang.' }),
        el('a', { href: '#/kompyuterlar', className: 'btn btn-small', textContent: '🖥 Kompyuterlar →' })));
      return;
    }
    box.replaceChildren(...groups.map(({ a, ps }) => el('section', { className: 'printer-group' },
      el('div', { className: 'printer-group-head' },
        el('h3', {}, `🖥 ${a.name}`, a.main ? el('span', { className: 'role-badge is-cashier', textContent: '★ asosiy' }) : '',
          el('span', { className: `role-badge ${a.online ? 'is-ok' : 'is-off'}`, textContent: a.online ? '● onlayn' : 'o‘chiq' })),
        el('p', { className: 'muted small grow', textContent: [a.subnets?.length && `Wi‑Fi tarmog‘i: ${a.subnets.map((s) => `${s}.x`).join(', ')}`, a.scanning ? '🔎 qidirilmoqda…' : a.scanAt && `oxirgi qidiruv: ${ago(a.scanAt)}`].filter(Boolean).join(' · ') }),
        a.online ? btn(a.scanning ? 'Qidirilmoqda…' : '🔎 Shu tarmoqda qidirish', scan(a.id), 'btn-small') : el('span', { className: 'muted small', textContent: 'Kompyuter yoqilsa qidirish mumkin' })),
      el('ul', { className: 'item-list printer-list' }, ...(ps.length ? ps.map(printerRow) : [el('li', { className: 'empty', textContent: a.online ? 'Printer topilmadi. Printer yoqilganini va shu kompyuter bilan bitta Wi‑Fi’da ekanini tekshiring, keyin “Qidirish”ni bosing.' : 'Kompyuter yoqilganda printerlar shu yerda paydo bo‘ladi.' })])))),
    orphan.length ? el('section', { className: 'printer-group' }, el('div', { className: 'printer-group-head' }, el('h3', { textContent: 'Kompyuteri uzilgan printerlar' })),
      el('ul', { className: 'item-list printer-list' }, ...orphan.map(printerRow))) : '');
    scanAll.hidden = data.agents.filter((a) => a.online).length < 2;
    agentSel.replaceChildren(...data.agents.map((a) => el('option', { value: a.id, textContent: `${a.main ? '★ ' : ''}${a.name}` })));
    agentSel.hidden = data.agents.length < 2;
  }
  const scanAll = btn('🔎 Hammasida qidirish', (e) => scan('all')(e), 'btn-ghost');

  /* ── IP bilan qo'shish ── */
  const ipInput = el('input', { placeholder: '192.168.1.100', inputMode: 'decimal', maxLength: 15, ariaLabel: 'Printer IP manzili' });
  const portInput = el('input', { value: '9100', inputMode: 'numeric', maxLength: 5, className: 'port-input', ariaLabel: 'Port' });
  const agentSel = el('select', { ariaLabel: 'Qaysi kompyuter tarmog‘ida' });
  const addIp = btn('Qo‘shish', (e) => busy(e.currentTarget, '…', async () => {
    try {
      await api('/printers', { method: 'POST', body: { ip: ipInput.value.trim(), port: Number(portInput.value) || 9100, agentId: agentSel.value } });
      ipInput.value = '';
      toast('Qo‘shildi. Kompyuter keyingi tekshiruvda ulanib ko‘radi.');
      await reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }), 'btn-ghost btn-small');

  function paintJobs() {
    const name = (id) => data.printers.find((p) => p.id === id)?.name || 'printer';
    jobsList.replaceChildren(...(data.jobs.length ? data.jobs.map((j) => el('li', { className: `job is-${j.status === 'retry' ? 'new' : j.status}` },
      el('span', { textContent: fmtDateTime(j.createdAt) }),
      el('span', { textContent: `${KIND[j.kind] || j.kind}${j.station ? ` · ${j.station}` : ''} · ${j.title}` }),
      el('span', { className: 'muted', textContent: name(j.printerId) }),
      el('strong', { textContent: JOB[j.status] || j.status, title: j.error || '' }))) : [el('li', { className: 'empty', textContent: 'Hali chek chiqarilmagan.' })]));
  }

  /* ── tezkor qo'ng'iroq ── */
  function paintRing() {
    const r = data.ring;
    const consoleUrl = data.projectId ? `https://console.firebase.google.com/project/${encodeURIComponent(data.projectId)}/database` : 'https://console.firebase.google.com/';
    const setup = btn(r.on ? 'Qayta tekshirish' : '⚡ Qo‘ng‘iroqni yoqish', (e) => busy(e.currentTarget, 'Tekshirilmoqda…', async () => {
      try {
        const x = await api('/ring/setup', { method: 'POST', body: { url: '' } });
        toast(`Yoqildi: ${x.url.replace(/^https:\/\//, '')}.`);
      } catch (err) {
        toast(err.message, 'error');
      }
      data.ring = await api('/ring').catch(() => data.ring);
      paintRing();
    }), r.on ? 'btn-ghost btn-small' : 'btn-small');
    ringBox.replaceChildren(
      el('div', { className: `printer-card ${r.on ? 'is-on' : 'is-off'}` }, el('span', { className: 'printer-icon', textContent: '⚡' }),
        el('div', {},
          el('strong', { textContent: r.on ? 'Yoqilgan — cheklar darhol chiqadi' : 'Yoqilmagan — kompyuter saytni har 15 soniyada tekshiradi' }),
          el('p', { className: 'muted', textContent: r.on ? `${r.url.replace(/^https:\/\//, '')}${r.okAt ? ` · ${ago(r.okAt)} tekshirilgan` : ''}` : 'Chek 15 soniyagacha kechikishi mumkin.' }))),
      r.on ? '' : el('p', { className: 'muted small' }, el('a', { href: consoleUrl, target: '_blank', rel: 'noopener', textContent: 'Firebase Realtime Database' }), ' yarating (bepul), keyin “Qo‘ng‘iroqni yoqish”.'),
      el('div', { className: 'row' }, setup));
  }

  paint();
  paintJobs();
  paintRing();
  const timer = setInterval(async () => {
    if (!root.isConnected) return clearInterval(timer);
    if (document.querySelector('dialog[open]') || document.activeElement?.tagName === 'SELECT' || document.activeElement === ipInput) return;
    data = await api('/kitchen').catch(() => data);
    paint();
    paintJobs();
  }, 20_000);

  root.append(
    pageHead('Chek printerlar', 'Har bir kompyuter o‘z Wi‑Fi tarmog‘idagi va o‘ziga USB bilan ulangan printerlarni topadi. Qaysi printer qaysiligini bilish uchun “🖨 Sinov”ni bosing — printerdan uning nomi chiqadi.',
      scanAll, btn('Yangilash', (e) => busy(e.currentTarget, '…', reload), 'btn-ghost')),
    box,
    card('Printer topilmadimi?', 'IP manzil bilan qo‘shing. IP’ni bilish: printerni o‘chiring, FEED tugmasini bosib turib yoqing — sinov varag‘ida IP yozilgan bo‘ladi.',
      el('div', { className: 'row wrap ip-row' }, ipInput, portInput, agentSel, addIp)),
    card('Oxirgi cheklar', '', jobsList),
    card('Tezkor “qo‘ng‘iroq”', 'Yangi chek paydo bo‘lishi bilan kompyuterlarga darhol xabar beradi.', ringBox));
}
