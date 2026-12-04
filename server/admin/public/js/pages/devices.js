import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card, selectField, textField, fmtDateTime } from '../ui.js';

// Qurilmalar: xodimlar kirgan telefon va kompyuterlar. Ulardan biri — asosiy kassa kompyuteri
// (chek printeri): telefondan bosilgan cheklar shu kompyuterga ulangan printerdan chiqadi.
const KIND = { phone: '📱', tablet: '📟', computer: '💻' };
const ROLE = { waiter: 'Ofitsiant', cashier: 'Kassir', courier: 'Kuryer' };
const JOB = { new: 'navbatda', done: '✓ chiqdi', error: 'xato', expired: 'chiqmadi (vaqti o‘tdi)' };

const ago = (iso) => {
  if (!iso) return '—';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'hozirgina';
  if (m < 60) return `${m} daq oldin`;
  if (m < 24 * 60) return `${Math.round(m / 60)} soat oldin`;
  return fmtDateTime(iso);
};

export async function render(root) {
  let data = await api('/devices');
  const me = await api('/me').catch(() => ({}));
  const site = (me.publicSiteUrl || '').replace(/\/+$/, '') || 'https://oqtoshrestoran.uz';

  const statusBox = el('div', { className: 'printer-status' });
  const list = el('ul', { className: 'item-list device-list' });
  const jobsList = el('ul', { className: 'job-list' });
  const paper = selectField({ label: 'Qog‘oz eni', value: String(data.printing.paper || 80), options: [['80', '80 mm (keng)'], ['58', '58 mm (tor)']] });
  const footer = textField({ label: 'Chek oxiridagi yozuv', value: data.printing.footer, maxlength: 160, placeholder: 'Rahmat! Yana kutib qolamiz.' });

  async function reload() {
    data = await api('/devices');
    paint();
  }

  const setStation = (id) => async (e) => busy(e.currentTarget, '…', async () => {
    try {
      await api('/printing', { method: 'PUT', body: { stationId: id } });
      toast(id ? 'Chek printeri tanlandi. Shu kompyuterda kassa sahifasini ochiq qoldiring.' : 'Chek printeri o‘chirildi.');
      await reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  function paintStatus() {
    const s = data.station;
    if (!s) {
      statusBox.replaceChildren(el('p', { className: 'notice warn', textContent: 'Chek printeri tanlanmagan. Pastdagi ro‘yxatdan printer ulangan kassa kompyuterini topib, “Chek printeri qilish”ni bosing. Kompyuter ro‘yxatda bo‘lishi uchun unda kassa sahifasini oching va kassir bo‘lib kiring.' }));
      return;
    }
    statusBox.replaceChildren(
      el('div', { className: `printer-card ${s.online ? 'is-on' : 'is-off'}` },
        el('span', { className: 'printer-icon', textContent: '🖨' }),
        el('div', {},
          el('strong', { textContent: s.name }),
          el('p', { className: 'muted' }, el('span', { className: `dot ${s.online ? 'is-on' : ''}`, style: 'margin:0 6px 0 0' }), `${s.online ? 'Onlayn' : 'Oflayn'} · oxirgi aloqa: ${ago(s.lastSeenAt)}${s.lastPrintAt ? ` · oxirgi chek: ${ago(s.lastPrintAt)}` : ''}${data.queue ? ` · navbatda: ${data.queue}` : ''}`),
          !s.online ? el('p', { className: 'small warn-text', textContent: 'Kompyuter yoqilmagan yoki kassa sahifasi yopiq. Cheklar navbatda turadi va 30 daqiqa ichida yoqilsa chiqadi.' }) : '')),
      el('div', { className: 'row wrap align-center' },
        btn('Sinov cheki', (e) => busy(e.currentTarget, 'Yuborilmoqda…', async () => {
          try {
            const r = await api('/printing/test', { method: 'POST', body: {} });
            toast(r.station.online ? 'Sinov cheki yuborildi — printerdan chiqishi kerak.' : 'Yuborildi, lekin kompyuter oflayn.');
            setTimeout(reload, 5000);
          } catch (err) {
            toast(err.message, 'error');
          }
        })),
        btn('Printerni o‘chirish', setStation(''), 'btn-text btn-small danger')));
  }

  /* ── Ruxsat: kassa/ofitsiant faqat admin ruxsat bergan qurilmada ishlaydi ── */
  const accessBox = el('div', { className: 'stack-sm device-access' });
  const pendingList = el('ul', { className: 'item-list device-list' });
  const kassaName = (id) => (data.kassas || []).find((x) => x.id === id)?.name || '';
  // select o'zgarganda: so'rov tugaguncha o'chirib turiladi (busy() matnni almashtiradi — select uchun emas)
  const lock = async (node, fn) => {
    node.disabled = true;
    try {
      await fn();
    } finally {
      node.disabled = false;
    }
  };
  const printerName = (id) => (data.printers || []).find((p) => p.id === id)?.name || 'printer';
  const kassaSelect = (value) => el('select', { ariaLabel: 'Kassa' },
    el('option', { value: '', textContent: (data.kassas || []).length ? '— kassaga biriktirilmagan —' : '— kassa yo‘q —' }),
    ...(data.kassas || []).map((x) => el('option', { value: x.id, textContent: `🧾 ${x.name}`, selected: x.id === value })));
  const approve = (d) => {
    const name = el('input', { type: 'text', maxLength: 60, value: d.custom ? d.name : '', placeholder: d.kind === 'computer' ? 'masalan: 1-etaj kassa kompyuteri' : 'masalan: Dilshod telefoni', ariaLabel: 'Qurilma nomi' });
    const kassa = kassaSelect(d.kassaId);
    const dlg = el('dialog', { className: 'modal' },
      el('form', { method: 'dialog', className: 'stack' },
        el('h3', { textContent: `Ruxsat berish · ${d.reqCode || ''}` }),
        el('p', { className: 'muted', textContent: `${d.auto || d.name} · ${d.appLabel}. Qurilma ekranidagi raqam shu bilan bir xilligini tekshiring.` }),
        el('label', { className: 'field' }, el('span', { textContent: 'Qurilma nomi' }), name),
        (data.kassas || []).length ? el('label', { className: 'field' }, el('span', { textContent: 'Kassa (kassa kompyuteri bo‘lsa — cheklar shu kassa printeridan chiqadi)' }), kassa) : '',
        el('div', { className: 'row wrap' },
          btn('✓ Ruxsat berish', (e) => busy(e.currentTarget, '…', async () => {
            try {
              await api(`/devices/${encodeURIComponent(d.id)}/approve`, { method: 'POST', body: { name: name.value.trim(), kassaId: kassa.value, ...(d.access === 'pending' ? { code: d.reqCode } : {}) } });
              dlg.close();
              toast(`Ruxsat berildi: ${name.value.trim() || d.auto || d.name}. Qurilma ekrani o‘zi PIN kiritishga o‘tadi.`);
              await reload();
            } catch (err) {
              toast(err.message, 'error');
            }
          })),
          btn('Bekor', () => dlg.close(), 'btn-ghost'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    name.focus();
  };
  const revoke = (d) => (e) => {
    if (!confirm(`${d.name} — ruxsat bekor qilinsinmi? Bu qurilmada xodimlar darhol chiqib ketadi va qayta kira olmaydi.`)) return;
    busy(e.currentTarget, '…', async () => {
      try {
        await api(`/devices/${encodeURIComponent(d.id)}/revoke`, { method: 'POST', body: {} });
        toast('Ruxsat bekor qilindi.');
        await reload();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  };
  function paintAccess() {
    const on = Boolean(data.lock?.enabled);
    const approved = data.items.filter((d) => d.access === 'approved').length;
    const pending = data.items.filter((d) => d.access === 'pending');
    const toggle = el('input', { type: 'checkbox', className: 'switch', checked: on, ariaLabel: 'Faqat ruxsat berilgan qurilmalar' });
    toggle.addEventListener('change', () => busy(toggle, '…', async () => {
      if (toggle.checked && !confirm(`Yoqilsinmi?\n\nShundan keyin kassa, ofitsiant, oshxona, ombor va kuryer faqat ruxsat berilgan ${approved} ta qurilmada ishlaydi. Boshqa telefon va kompyuterlar (sayt orqali ham) kira olmaydi — ular ekranda raqam ko‘rsatadi, siz shu yerda ruxsat berasiz.`)) {
        toggle.checked = false;
        return;
      }
      try {
        await api('/device-lock', { method: 'PUT', body: { enabled: toggle.checked } });
        toast(toggle.checked ? 'Yoqildi: endi faqat ruxsat berilgan qurilmalar ishlaydi.' : 'O‘chirildi: hamma qurilmada PIN bilan kirish mumkin.');
        await reload();
      } catch (err) {
        toggle.checked = !toggle.checked;
        toast(err.message, 'error');
      }
    }));
    accessBox.replaceChildren(
      el('label', { className: 'toggle' }, toggle, el('span', {}, el('strong', { textContent: 'Faqat ruxsat berilgan qurilmalar' }),
        el('span', { className: 'muted small', textContent: ` — ${on ? 'yoqilgan' : 'o‘chiq'} · ruxsatli: ${approved} ta` }))),
      el('p', { className: on ? 'notice' : 'notice warn', textContent: on
        ? 'Kassa, ofitsiant, oshxona, ombor va kuryer sahifalari faqat Oqtosh dasturi (kompyuter) va Android ilovalarda, faqat ruxsat berilgan qurilmada ishlaydi. Sayt orqali kirib bo‘lmaydi; begona qurilmada to‘g‘ri PIN ham ishlamaydi.'
        : 'Hozir PIN’ni bilgan har kim istalgan qurilmadan kira oladi. Yoqish tartibi: 1) har bir kassa kompyuteri va xodim telefonida Oqtosh dasturi/ilovasini oching — qurilma shu yerda so‘rov bo‘lib chiqadi; 2) hammasiga “Ruxsat berish”ni bosing; 3) shu tugmani yoqing.' }));
    pendingList.replaceChildren(...pending.map((d) => el('li', { className: 'item device-item is-pending' },
      el('span', { className: 'device-kind', textContent: KIND[d.kind] || '💻', ariaHidden: 'true' }),
      el('div', { className: 'item-main' },
        el('h3', {}, el('span', { className: 'device-code', textContent: d.reqCode }), ` ${d.auto || d.name}`),
        el('p', { className: 'muted', textContent: [d.appLabel, d.staffName && `${d.staffName}${ROLE[d.role] ? ` (${ROLE[d.role]})` : ''}`, d.pageLabel && `${d.pageLabel} sahifasi`, `so‘radi: ${ago(d.requestedAt)}`].filter(Boolean).join(' · ') })),
      el('div', { className: 'item-actions' },
        btn('✓ Ruxsat berish', () => approve(d), 'btn-small'),
        btn('Rad etish', revoke(d), 'btn-text btn-small danger')))));
    pendingList.hidden = !pending.length;
  }

  function paintDevices() {
    list.replaceChildren(...(data.items.length ? data.items.map((d) => {
      const actions = [];
      if (d.access === 'approved') {
        if ((data.kassas || []).length && d.kind === 'computer') {
          const sel = kassaSelect(d.kassaId);
          sel.className = 'device-kassa';
          sel.addEventListener('change', () => lock(sel, async () => {
            try {
              await api(`/devices/${encodeURIComponent(d.id)}/kassa`, { method: 'PUT', body: { kassaId: sel.value } });
              toast(sel.value ? `${d.name} → ${kassaName(sel.value)}: hisob va to‘lov cheklari shu kassa printeridan chiqadi.` : 'Kassadan ajratildi.');
              await reload();
            } catch (err) {
              toast(err.message, 'error');
            }
          }));
          actions.push(el('label', { className: 'device-pick' }, el('span', { textContent: 'Kassa' }), sel));
        }
        // zaldagi qurilma: stol hisobi yonidagi printerdan (faqat hisob — to'lov cheki kassada)
        if ((data.printers || []).length) {
          const bp = el('select', { className: 'device-kassa', ariaLabel: 'Hisob printeri' },
            el('option', { value: '', textContent: 'kassa printeri (odatdagi)' }),
            ...data.printers.map((p) => el('option', { value: p.id, textContent: `🖨 ${p.name}${p.found ? '' : ' (topilmadi)'}`, selected: p.id === d.billPrinterId })));
          bp.addEventListener('change', () => lock(bp, async () => {
            try {
              await api(`/devices/${encodeURIComponent(d.id)}/bill-printer`, { method: 'PUT', body: { printerId: bp.value } });
              toast(bp.value ? `${d.name}: stol hisobi endi “${printerName(bp.value)}” printeridan chiqadi (to‘lov cheki — kassada).` : `${d.name}: hisob odatdagidek kassa printeridan.`);
              await reload();
            } catch (err) {
              toast(err.message, 'error');
            }
          }));
          actions.push(el('label', { className: 'device-pick' }, el('span', { textContent: 'Hisob printeri' }), bp));
        }
        actions.push(btn('Ruxsatni bekor qilish', revoke(d), 'btn-text btn-small danger'));
      } else if (d.access === 'revoked' || d.access === 'none') {
        if (d.app !== 'browser' && d.access === 'revoked') actions.push(btn('Qayta ruxsat', () => approve(d), 'btn-ghost btn-small'));
      }
      if (!d.station && !(data.printers || []).length && d.kind === 'computer') actions.push(btn('Chek printeri qilish', setStation(d.id), 'btn-ghost btn-small'));
      actions.push(btn('Nomi', async (e) => {
        const name = prompt('Qurilma nomi (masalan: Kassa kompyuteri, Sardorning telefoni):', d.custom ? d.name : '');
        if (name === null) return;
        busy(e.currentTarget, '…', async () => {
          try {
            await api(`/devices/${encodeURIComponent(d.id)}`, { method: 'PUT', body: { name } });
            await reload();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      }, 'btn-ghost btn-small'));
      actions.push(btn('O‘chirish', (e) => {
        if (!confirm(`${d.name} ro‘yxatdan o‘chirilsinmi? Shu qurilmada xodim yana kirsa, qaytadan paydo bo‘ladi.`)) return;
        busy(e.currentTarget, '…', async () => {
          try {
            await api(`/devices/${encodeURIComponent(d.id)}`, { method: 'DELETE' });
            await reload();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      }, 'btn-text btn-small danger'));
      return el('li', { className: `item device-item${d.station ? ' is-station' : ''}` },
        el('span', { className: 'device-kind', textContent: KIND[d.kind] || '💻', ariaHidden: 'true' }),
        el('div', { className: 'item-main' },
          el('h3', {}, d.name,
            d.access === 'approved' ? el('span', { className: 'role-badge is-ok', textContent: `✓ ruxsat${d.kassaId && kassaName(d.kassaId) ? ` · ${kassaName(d.kassaId)}` : ''}${d.billPrinterId ? ' · 🖨 o‘z hisob printeri' : ''}` })
              : d.access === 'pending' ? el('span', { className: 'role-badge is-warn', textContent: `⏳ ruxsat kutmoqda · ${d.reqCode}` })
                : d.access === 'revoked' ? el('span', { className: 'role-badge is-off', textContent: '✕ ruxsat bekor qilingan' })
                  : data.lock?.enabled ? el('span', { className: 'role-badge is-off', textContent: 'ruxsatsiz' }) : '',
            d.station ? el('span', { className: 'role-badge is-cashier', textContent: '🖨 Chek printeri' }) : '',
            el('span', { className: `dot ${d.online ? 'is-on' : ''}`, title: d.online ? 'Onlayn' : 'Oflayn' })),
          el('p', { className: 'muted', textContent: [d.custom ? d.auto : '', d.appLabel, d.staffName && `${d.staffName}${ROLE[d.role] ? ` (${ROLE[d.role]})` : ''}`, d.pageLabel && `${d.pageLabel} sahifasi`].filter(Boolean).join(' · ') }),
          el('p', { className: 'small muted', textContent: d.online ? '● hozir onlayn' : `oxirgi marta: ${ago(d.lastSeenAt)}` })),
        el('div', { className: 'item-actions' }, ...actions));
    }) : [el('li', { className: 'empty', textContent: 'Hali hech bir qurilma yo‘q. Xodim telefonida yoki kassa kompyuterida ofitsiant/kassa sahifasiga kirsa, shu yerda paydo bo‘ladi.' })]));
  }

  function paintJobs() {
    jobsList.replaceChildren(...(data.jobs.length ? data.jobs.map((j) => el('li', { className: `job is-${j.status}` },
      el('span', { textContent: fmtDateTime(j.createdAt) }),
      el('span', { textContent: `${j.kind}${j.title ? ` · ${j.title}` : ''}` }),
      el('span', { className: 'muted', textContent: j.byName }),
      el('strong', { textContent: JOB[j.status] || j.status, title: j.error || '' }))) : [el('li', { className: 'empty', textContent: 'Hali chek chiqarilmagan.' })]));
  }

  function paint() {
    paintAccess();
    paintStatus();
    paintDevices();
    paintJobs();
  }

  const save = btn('Saqlash', (e) => busy(e.currentTarget, 'Saqlanmoqda…', async () => {
    try {
      await api('/printing', { method: 'PUT', body: { paper: Number(paper.get()), footer: footer.get() } });
      toast('Saqlandi.');
    } catch (err) {
      toast(err.message, 'error');
    }
  }));

  const shortcut = `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --kiosk-printing --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding ${site}/kassa.html`;
  const copy = btn('Nusxa olish', async () => {
    try {
      await navigator.clipboard.writeText(shortcut);
      toast('Nusxa olindi.');
    } catch {
      toast('Nusxa olib bo‘lmadi — qo‘lda belgilab oling.', 'error');
    }
  }, 'btn-ghost btn-small');

  // yangi ruxsat so'rovlari o'zi ko'rinsin (oyna ochiq bo'lsa — kutadi)
  const sig = (x) => x.items.map((d) => `${d.id}:${d.access}:${d.reqCode}:${d.kassaId}`).join('|') + String(x.lock?.enabled);
  const devTimer = setInterval(async () => {
    if (!root.isConnected) return clearInterval(devTimer);
    if (document.querySelector('dialog[open]')) return;
    const fresh = await api('/devices').catch(() => null);
    if (fresh && sig(fresh) !== sig(data)) {
      data = fresh;
      paint();
    }
  }, 8000);

  paint();
  root.append(
    pageHead('Qurilmalar', 'Kassa kompyuterlari, zal monobloklari va xodim telefonlari. Har biri kassa/ofitsiant sahifasiga 4 xonali kod bilan ulanadi. Shu yerda: ruxsat, qaysi kassaga tegishli va stol hisobi qaysi printerdan chiqishi.',
      btn('Yangilash', (e) => busy(e.currentTarget, '…', reload), 'btn-ghost')),
    card('🔒 Qurilmalarga ruxsat', 'Oqtosh dasturi yoki ilovasi ochilgan qurilma shu yerda so‘rov bo‘lib chiqadi — xodim nomi va qurilma turiga qarab ruxsat bering. Hammasiga ruxsat berib bo‘lgach, pastdagi tugmani yoqing. Yoqilgandan keyin yangi qurilma ekranida 4 xonali raqam chiqadi — shu raqamli so‘rovga ruxsat berasiz.', accessBox, pendingList),
    card('📱 Qurilmalar', 'Ruxsat berilgan qurilmada: “Kassa” — kassa kompyuteri qaysi kassaning printeridan chiqaradi; “Hisob printeri” — zaldagi monoblok yoki ofitsiant telefoni stol hisobini kassaga bormasdan yonidagi printerdan chiqaradi (to‘lov cheki — kassada).', list),
    el('details', { className: 'card legacy-station' },
      el('summary', { textContent: 'Eski usul: dasturisiz, brauzer orqali chek (kompyuter ulanmagan bo‘lsa)' }),
      el('div', { className: 'stack' },
        statusBox, el('div', { className: 'grid-2' }, paper.node, footer.node), el('div', { className: 'row' }, save),
        el('ol', { className: 'steps' },
          el('li', { textContent: 'Chek printerini kompyuterga ulang va Windows’da “Asosiy printer” (по умолчанию) qilib qo‘ying.' }),
          el('li', { textContent: 'Ish stolida Chrome yorlig‘ini yarating → o‘ng tugma → Свойства → “Объект” maydoniga quyidagini yozing:' }),
          el('li', { className: 'no-num' }, el('code', { className: 'shortcut', textContent: shortcut }), copy),
          el('li', { textContent: 'Shu yorliq orqali oching, kassir bo‘lib kiring, keyin ro‘yxatda shu kompyuterga “Chek printeri qilish”ni bosing.' })),
        el('h3', { className: 'sub-title', textContent: 'Oxirgi cheklar (brauzer orqali)' }), jobsList)));
}
