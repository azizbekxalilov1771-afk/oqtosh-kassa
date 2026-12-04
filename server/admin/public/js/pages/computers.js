import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card, fmtDateTime } from '../ui.js';

// 🖥 Kompyuterlar: printer dasturi (Oqtosh Kassa) o'rnatilgan kompyuterlar. Har biri kod bilan ulanadi va o'z Wi‑Fi
// tarmog'idagi chek printerlarini topadi. Bittasi — asosiy: uning tarmog'i asosiy tarmoq, boshqa kompyuter ko'rmagan
// printerlarga u chiqaradi. Hammasini telefondan, istalgan internetdan boshqarish mumkin.

const ago = (iso) => {
  if (!iso) return '—';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'hozirgina';
  if (m < 60) return `${m} daq oldin`;
  if (m < 24 * 60) return `${Math.round(m / 60)} soat oldin`;
  return fmtDateTime(iso);
};
const net = (a) => (a.subnets?.length ? a.subnets.map((s) => `${s}.x`).join(', ') : a.ips?.join(', ') || '');
const CMD = { shutdown: 'o‘chirish', restart: 'qayta yoqish', cancel: 'bekor qilish' };
const RES = { started: 'boshlandi', cancelled: 'bekor qilindi', refused: 'rad etdi', error: 'xato' };

export async function render(root) {
  let data = await api('/agents');
  let pcs = [];
  const list = el('ul', { className: 'item-list agent-list' });
  const pairBox = el('div', { className: 'pair-box', hidden: true });

  async function reload() {
    data = await api('/agents');
    paint();
  }
  const act = (fn, ok) => async (e) => busy(e.currentTarget, '…', async () => {
    try {
      const r = await fn();
      if (ok) toast(typeof ok === 'function' ? ok(r) : ok);
      await reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  const printersOf = (a) => data.printers.filter((p) => (p.agentPin || p.agentId) === a.id);

  async function waitScan(ids) {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, i < 3 ? 4000 : 3000));
      data = await api('/agents').catch(() => data);
      paint();
      if (!data.agents.some((a) => ids.includes(a.id) && a.scanning)) break;
    }
    const left = data.agents.filter((a) => ids.includes(a.id) && a.scanning);
    if (left.length) toast(`${left.map((a) => a.name).join(', ')} hali javob bermadi — kompyuter yoqilgan va dastur ochiqligini tekshiring.`, 'error');
    else toast(`Topildi: ${data.printers.filter((p) => p.found).length} ta printer.`);
  }
  const scan = (ids) => async (e) => busy(e.currentTarget, 'Qidirilmoqda…', async () => {
    try {
      await api('/print-agent/scan', { method: 'POST', body: { agentId: ids.length > 1 ? 'all' : ids[0] } });
      toast('Kompyuter o‘z Wi‑Fi tarmog‘ini tekshiryapti — 10–30 soniya.');
      await reload();
      await waitScan(ids);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  function paint() {
    const online = data.agents.filter((a) => a.online);
    list.replaceChildren(...(data.agents.length ? data.agents.map((a) => {
      const ps = printersOf(a);
      return el('li', { className: `item device-item agent-item${a.main ? ' is-station' : ''}` },
        el('span', { className: 'device-kind', textContent: '🖥', ariaHidden: 'true' }),
        el('div', { className: 'item-main' },
          el('h3', {}, a.name,
            a.main ? el('span', { className: 'role-badge is-cashier', textContent: '★ asosiy' }) : '',
            el('span', { className: `role-badge ${a.online ? 'is-ok' : 'is-off'}`, textContent: a.online ? '● onlayn' : 'o‘chiq' })),
          el('p', { className: 'muted', textContent: [a.label && a.host && a.host !== a.name ? a.host : '', net(a) && `tarmoq: ${net(a)}`, a.version && `v${a.version}`].filter(Boolean).join(' · ') || 'hali ulanmagan — dasturni ishga tushiring' }),
          el('p', { className: 'small muted', textContent: [a.online ? 'hozir ishlayapti' : `oxirgi aloqa: ${ago(a.lastSeenAt)}`, a.scanning ? '🔎 qidirilmoqda…' : a.scanAt && `oxirgi qidiruv: ${ago(a.scanAt)}`, `${ps.length} ta printer`].filter(Boolean).join(' · ') }),
          a.main ? el('p', { className: 'small', textContent: 'Asosiy tarmoq: printerlarni avtomatik topadi, boshqa kompyuter ko‘rmagan printerlarga shu kompyuter chiqaradi.' }) : '',
          a.online && !a.winRaw ? el('p', { className: 'small warn-text', textContent: 'USB printerlar moduli ishlamadi — faqat Wi‑Fi/LAN printerlar.' }) : ''),
        el('div', { className: 'item-actions' },
          a.online ? btn(a.scanning ? 'Qidirilmoqda…' : '🔎 Printer qidirish', scan([a.id]), 'btn-small') : '',
          a.main ? '' : btn('★ Asosiy qilish', (e) => {
            if (!confirm(`${a.name} asosiy kompyuter qilinsinmi?\n\nUning Wi‑Fi tarmog‘i asosiy tarmoq bo‘ladi: boshqa kompyuterlar ko‘rmagan printerlarga shu kompyuter chiqaradi.`)) return;
            act(() => api(`/agents/${encodeURIComponent(a.id)}`, { method: 'PUT', body: { main: true } }), `${a.name} — asosiy kompyuter`)(e);
          }, 'btn-ghost btn-small'),
          btn('Nomi', (e) => {
            const name = prompt('Kompyuter nomi (masalan: Kassa — 1-qavat, 2-etaj monobloki):', a.label || a.host || '');
            if (name === null) return;
            act(() => api(`/agents/${encodeURIComponent(a.id)}`, { method: 'PUT', body: { name } }), 'Saqlandi.')(e);
          }, 'btn-ghost btn-small'),
          btn('Uzish', (e) => {
            if (!confirm(`${a.name} uzilsinmi?\n\nShu kompyuter printerlarga chek chiqarmay qo‘yadi. Qayta ulash uchun yangi kod kerak bo‘ladi.${a.main && data.agents.length > 1 ? '\nAsosiy kompyuter keyingisiga o‘tadi.' : ''}`)) return;
            act(() => api(`/agents/${encodeURIComponent(a.id)}`, { method: 'DELETE' }), `${a.name} uzildi.`)(e);
          }, 'btn-text btn-small danger')));
    }) : [el('li', { className: 'empty', textContent: 'Hali hech bir kompyuter ulanmagan. Pastdagi “Yangi kompyuter ulash” orqali kassa kompyuterini ulang — u asosiy bo‘ladi.' })]));
    scanAll.hidden = online.length < 2;
  }
  const scanAll = btn('🔎 Hammasida qidirish', (e) => scan(data.agents.filter((a) => a.online).map((a) => a.id))(e), 'btn-ghost');

  /* ── yangi kompyuter ulash ── */
  // ulangach ro'yxatda o'zi paydo bo'ladi (tugma band bo'lib qolmasin — kutish alohida)
  async function waitPaired(before) {
    for (let i = 0; i < 60 && root.isConnected && !pairBox.hidden; i++) {
      await new Promise((res) => setTimeout(res, 5000));
      const d = await api('/agents').catch(() => null);
      if (d && d.agents.length > before) {
        const fresh = d.agents.filter((a) => !data.agents.some((x) => x.id === a.id));
        data = d;
        paint();
        pairBox.replaceChildren(el('p', { className: 'notice ok', textContent: `✓ Ulandi: ${fresh[0]?.name || 'yangi kompyuter'}. Endi “🔎 Printer qidirish”ni bosing.` }));
        return;
      }
    }
  }
  const pair = btn('🔑 Ulash kodini olish', (e) => busy(e.currentTarget, '…', async () => {
    try {
      const r = await api('/print-agent/pair', { method: 'POST', body: {} });
      pairBox.replaceChildren(
        el('p', { className: 'muted small', textContent: 'Kompyuterdagi “Oqtosh Kassa” dasturida: bosh oyna → Printer dasturi → kodni yozing → Ulash. Kod 10 daqiqa amal qiladi:' }),
        el('strong', { className: 'pair-code', textContent: r.code }));
      pairBox.hidden = false;
      waitPaired(data.agents.length);
    } catch (err) {
      toast(err.message, 'error');
    }
  }));
  const download = btn('⬇ Printer faylini yuklab olish', (e) => busy(e.currentTarget, 'Tayyorlanmoqda…', async () => {
    try {
      const r = await api('/print-agent/download', { method: 'POST', body: { newComputer: true } });
      const url = URL.createObjectURL(new Blob([r.content], { type: 'application/octet-stream' }));
      const link = el('a', { href: url, download: r.filename });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      toast('Fayl yuklandi. Uni o‘sha kompyuterda ikki marta bosib ishga tushiring.');
      await reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }), 'btn-ghost');

  /* ── masofadan o'chirish / qayta yoqish (Oqtosh Kassa dasturi o'rnatilgan kompyuterlar) ── */
  const pcList = el('ul', { className: 'item-list pc-list' });
  const pcHead = el('div', { className: 'row wrap align-center pc-head' });
  const selfId = window.OqDesktop?.deviceId || '';
  let delay = 10;
  try {
    delay = [5, 10, 30, 60].includes(Number(localStorage.getItem('oq-pc-delay'))) ? Number(localStorage.getItem('oq-pc-delay')) : 10;
  } catch {}
  const delaySel = el('select', { className: 'pc-delay', ariaLabel: 'Ogohlantirish vaqti' },
    ...[[5, '5 soniya'], [10, '10 soniya'], [30, '30 soniya'], [60, '1 daqiqa']].map(([v, t]) => el('option', { value: String(v), textContent: t, selected: v === delay })));
  delaySel.addEventListener('change', () => {
    delay = Number(delaySel.value);
    try {
      localStorage.setItem('oq-pc-delay', String(delay));
    } catch {}
  });
  async function pcReload() {
    try {
      pcs = (await api('/desktops')).items || [];
    } catch (err) {
      pcList.replaceChildren(el('li', { className: 'empty', textContent: err.message }));
      return;
    }
    pcPaint();
  }
  const pcSend = async (ids, action, label) => {
    try {
      const r = await api('/desktops/command', { method: 'POST', body: { ids, action, delaySec: delay } });
      const skip = r.skipped.length ? ` O‘tkazib yuborildi: ${r.skipped.map((x) => `${x.name} (${x.reason})`).join(', ')}.` : '';
      toast(r.sent.length ? `${label}: ${r.sent.map((x) => x.name).join(', ')} — buyruq yuborildi, ekranda ${delay} soniya ogohlantirishdan keyin bajariladi.${skip}` : `Hech biriga yuborilmadi.${skip}`, r.sent.length ? '' : 'error');
    } catch (err) {
      toast(err.message, 'error');
    }
    await pcReload();
  };
  function pcPaint() {
    const targets = pcs.filter((p) => p.online && !p.server && p.id !== selfId);
    pcHead.replaceChildren(
      el('p', { className: 'muted small grow', textContent: targets.length ? `${targets.length} ta kompyuter yoqilgan.` : 'Hozir boshqa yoqilgan kompyuter yo‘q.' }),
      el('label', { className: 'pc-delay-label' }, el('span', { className: 'muted small', textContent: 'Ogohlantirish:' }), delaySel),
      targets.length ? btn(`⏻ Hammasini o‘chirish (${targets.length})`, (e) => {
        if (!confirm(`${targets.map((p) => p.name).join(', ')} — hammasi o‘chirilsinmi?\n\nHar birining ekranida ${delay} soniya ogohlantirish chiqadi, xodim “Bekor qilish”ni bosishi mumkin.`)) return;
        busy(e.currentTarget, '…', () => pcSend(targets.map((p) => p.id), 'shutdown', 'O‘chirish'));
      }, 'btn-ghost btn-small danger') : '');
    pcList.replaceChildren(...(pcs.length ? pcs.map((p) => {
      const c = p.command;
      const status = c ? (c.pending ? `⏳ ${CMD[c.action]} buyrug‘i yuborildi (${c.byName})` : c.expired ? `${CMD[c.action]} — kompyuter olmadi (vaqti o‘tdi)` : `${CMD[c.action]}: ${RES[c.result] || c.result}${c.error ? ` (${c.error})` : ''} · ${ago(c.at)}`) : '';
      const actions = [];
      if (p.online && !p.server) {
        const started = c && (c.pending || c.result === 'started') && c.action !== 'cancel' && Date.now() - new Date(c.at) < 5 * 60_000;
        if (started) actions.push(btn('Bekor qilish', (e) => busy(e.currentTarget, '…', () => pcSend([p.id], 'cancel', 'Bekor qilish')), 'btn-small'));
        actions.push(btn('⏻ O‘chirish', (e) => {
          if (!confirm(`${p.name} o‘chirilsinmi?${p.id === selfId ? '\n\nDiqqat: bu — siz hozir ishlayotgan kompyuter.' : ''}\n\nEkranda ${delay} soniya ogohlantirish chiqadi.`)) return;
          busy(e.currentTarget, '…', () => pcSend([p.id], 'shutdown', 'O‘chirish'));
        }, 'btn-ghost btn-small'));
        actions.push(btn('↻ Qayta yoqish', (e) => {
          if (!confirm(`${p.name} qayta yoqilsinmi (restart)?`)) return;
          busy(e.currentTarget, '…', () => pcSend([p.id], 'restart', 'Qayta yoqish'));
        }, 'btn-ghost btn-small'));
      }
      if (!p.online) {
        actions.push(btn('Ro‘yxatdan o‘chirish', (e) => {
          if (!confirm(`${p.name} ro‘yxatdan olib tashlansinmi? Dastur yana yoqilsa, qaytadan paydo bo‘ladi.`)) return;
          busy(e.currentTarget, '…', async () => {
            try {
              await api(`/desktops/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
            } catch (err) {
              toast(err.message, 'error');
            }
            await pcReload();
          });
        }, 'btn-text btn-small danger'));
      }
      return el('li', { className: 'item device-item' },
        el('span', { className: 'device-kind', textContent: '💻', ariaHidden: 'true' }),
        el('div', { className: 'item-main' },
          el('h3', {}, p.name,
            p.server ? el('span', { className: 'role-badge', textContent: 'server' }) : '',
            p.id === selfId ? el('span', { className: 'role-badge', textContent: 'shu kompyuter' }) : '',
            el('span', { className: `dot ${p.online ? 'is-on' : ''}`, title: p.online ? 'Yoqilgan' : 'O‘chiq' })),
          el('p', { className: 'muted', textContent: [p.version && `Oqtosh Kassa ${p.version}`, p.os].filter(Boolean).join(' · ') }),
          el('p', { className: 'small muted', textContent: p.online ? '● yoqilgan' : `o‘chiq · oxirgi marta: ${ago(p.lastSeenAt)}` }),
          status ? el('p', { className: 'small', textContent: status }) : ''),
        el('div', { className: 'item-actions' }, ...actions));
    }) : [el('li', { className: 'empty', textContent: 'Oqtosh Kassa dasturi o‘rnatilgan kompyuter yoqilganda shu yerda paydo bo‘ladi.' })]));
  }
  pcReload();

  // ochiq turganda holat yangilanib turadi
  const timer = setInterval(async () => {
    if (!root.isConnected) return clearInterval(timer);
    if (document.querySelector('dialog[open]')) return;
    data = await api('/agents').catch(() => data);
    paint();
    pcReload();
  }, 15_000);

  paint();
  root.append(
    pageHead('Kompyuterlar', 'Kassa va zal kompyuterlari. Har biri kod bilan ulanadi va o‘z Wi‑Fi tarmog‘idagi chek printerlarini topadi. Bittasi — asosiy. Hammasini telefondan, istalgan internetdan boshqarasiz.',
      scanAll, btn('Yangilash', (e) => busy(e.currentTarget, '…', reload), 'btn-ghost')),
    card('🖥 Ulangan kompyuterlar', 'Printer qidirish — kompyuter o‘zi turgan Wi‑Fi tarmoqni tekshiradi (siz qayerda bo‘lsangiz ham). Topilgan printerlar “Chek printerlar” bo‘limida.', list),
    card('➕ Yangi kompyuter ulash', 'Kassa kompyuteri, 2-etaj kassasi yoki zaldagi monoblok — har biri alohida ulanadi, avvalgilari ishlashda davom etadi. Birinchi ulangan kompyuter asosiy bo‘ladi.',
      el('ol', { className: 'steps' },
        el('li', { textContent: 'Kompyuterga “Oqtosh Kassa” dasturini o‘rnating (Setup.exe).' }),
        el('li', {}, 'Shu yerda ', el('b', { textContent: '“Ulash kodini olish”' }), 'ni bosing — 8 belgili kod chiqadi.'),
        el('li', { textContent: 'Dasturning bosh oynasida “Printer dasturi” bo‘limiga kodni yozib, “Ulash”ni bosing.' }),
        el('li', { textContent: 'Kompyuter shu ro‘yxatda paydo bo‘ladi va printerlarni o‘zi qidiradi.' })),
      el('div', { className: 'row wrap align-center' }, pair),
      pairBox,
      el('details', { className: 'small' }, el('summary', { textContent: 'Dastur o‘rnatib bo‘lmaydimi? Faqat printer uchun fayl (Windows)' }),
        el('p', { className: 'muted small', textContent: 'Yuklangan oqtosh-printer.cmd faylini o‘sha kompyuterda ikki marta bosing. “Windows защитил компьютер” chiqsa: “Подробнее” → “Выполнить в любом случае”. Qora oynani yopmang.' }),
        el('div', { className: 'row' }, download)),
      el('p', { className: 'muted small', textContent: 'Ofitsiant telefonlari va zal monobloklari kassa/ofitsiant sahifasiga “Qurilmalar” bo‘limida 4 xonali kod bilan ulanadi.' })),
    card('💻 Masofadan o‘chirish va qayta yoqish', 'Dastur o‘rnatilgan kompyuterlar. Kompyuter ekranida tanlangan vaqt ogohlantirish chiqadi — xodim bekor qila oladi.', pcHead, pcList));
}
