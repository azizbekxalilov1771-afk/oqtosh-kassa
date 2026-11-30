import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card, textField, fmtDateTime } from '../ui.js';

// Direktor (egasi) — faqat hisobotlarni ko'radi: kunlik savdo, ofitsiantlar, ombor qoldig'i, xarajatlar.
// Yordamchi admin — super adminning yordamchisi: super admin ochib bergan bo'limlar (kalitlar va adminlar — hech qachon).
export async function render(root) {
  let items = (await api('/owners')).items;
  const url = `${location.origin}/`;
  const list = el('ul', { className: 'item-list' });
  const paint = () => list.replaceChildren(...(items.length ? items.map((o) => el('li', { className: 'item' },
    el('span', { className: 'device-kind', textContent: '📊', ariaHidden: 'true' }),
    el('div', { className: 'item-main' }, el('h3', { textContent: o.name || o.email }), el('p', { className: 'muted', textContent: [o.name ? o.email : '', o.addedAt && `qo‘shilgan: ${fmtDateTime(o.addedAt)}`].filter(Boolean).join(' · ') })),
    el('div', { className: 'item-actions' },
      btn('Parol', (e) => {
        const pw = prompt(`${o.email} uchun yangi parol (kamida 8 belgi):`, '');
        if (!pw) return;
        busy(e.currentTarget, '…', async () => {
          try {
            await api(`/owners/${encodeURIComponent(o.email)}`, { method: 'PUT', body: { password: pw } });
            toast('Parol yangilandi.');
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      }, 'btn-ghost btn-small'),
      btn('O‘chirish', (e) => {
        if (!confirm(`${o.email} — hisobotlarga kirish huquqi olinsinmi?`)) return;
        busy(e.currentTarget, '…', async () => {
          try {
            await api(`/owners/${encodeURIComponent(o.email)}`, { method: 'DELETE' });
            items = (await api('/owners')).items;
            paint();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      }, 'btn-text btn-small danger')))) : [el('li', { className: 'empty', textContent: 'Hali direktor qo‘shilmagan. Super admin hisobotlarni o‘zi ko‘ra oladi.' })]));
  paint();

  const devList = el('ul', { className: 'item-list' });
  const UA = (ua) => (/iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android telefon' : /Windows/.test(ua) ? 'Windows kompyuter' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Qurilma');
  async function loadDevices() {
    let devs = [];
    try {
      devs = (await api('/pin-devices')).items;
    } catch (err) {
      return devList.replaceChildren(el('li', { className: 'empty', textContent: err.message }));
    }
    devList.replaceChildren(...(devs.length ? devs.map((d) => el('li', { className: 'item' },
      el('span', { className: 'device-kind', textContent: '🔢', ariaHidden: 'true' }),
      el('div', { className: 'item-main' }, el('h3', { textContent: `${d.email} · ${UA(d.ua)}` }),
        el('p', { className: 'muted', textContent: [`o‘rnatilgan: ${fmtDateTime(d.createdAt)}`, d.lastUsedAt && `oxirgi kirish: ${fmtDateTime(d.lastUsedAt)}`].filter(Boolean).join(' · ') })),
      el('div', { className: 'item-actions' }, btn('O‘chirish', (e) => {
        if (!confirm(`${d.email} — bu qurilmada PIN bilan kirish o‘chirilsinmi?`)) return;
        busy(e.currentTarget, '…', async () => {
          try {
            await api(`/pin-devices/${d.id}`, { method: 'DELETE' });
            loadDevices();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      }, 'btn-text btn-small danger')))) : [el('li', { className: 'empty', textContent: 'Hali hech kim PIN o‘rnatmagan.' })]));
  }

  const email = textField({ label: 'Email', type: 'email', placeholder: 'egasi@gmail.com', maxlength: 120 });
  const name = textField({ label: 'Ismi', placeholder: 'Masalan: Aziz aka', maxlength: 60 });
  const pw = textField({ label: 'Parol (kamida 8 belgi)', type: 'password', maxlength: 64, hint: 'Bu email bilan Firebase hisobi allaqachon bo‘lsa, parol o‘zgarmaydi — o‘z paroli bilan kiradi.' });
  pw.input.autocomplete = 'new-password';
  const add = btn('Qo‘shish', (e) => busy(e.currentTarget, 'Qo‘shilmoqda…', async () => {
    try {
      const r = await api('/owners', { method: 'POST', body: { email: email.get(), name: name.get(), password: pw.input.value } });
      items = r.items;
      paint();
      email.set('');
      name.set('');
      pw.set('');
      toast(r.existed ? 'Qo‘shildi — mavjud hisob, o‘z paroli bilan kiradi.' : 'Qo‘shildi. Email va parolni egasiga yuboring.');
    } catch (err) {
      toast(err.message, 'error');
    }
  }));

  root.append(
    pageHead('Direktor va adminlar', 'Boshqaruv: super admin (siz) — hamma narsa. Yordamchi admin — siz ochib bergan bo‘limlar. Direktor — faqat hisobotlar: kunlik savdo, ofitsiantlar hisoboti, ombor qoldig‘i (astatka), xarajatlar. Kassir, ofitsiant, kuryer, oshpaz va omborchi — “Xodimlar” bo‘limida.'),
    adminsCard(),
    card('Manzil', 'Direktor va adminlar shu manzilda email va parol bilan kiradi; keyin o‘z telefonida PIN o‘rnatib, faqat PIN bilan kiradi.',
      el('div', { className: 'row wrap align-center' }, el('code', { className: 'owner-url', textContent: url }),
        btn('Nusxa olish', async () => {
          try {
            await navigator.clipboard.writeText(url);
            toast('Nusxa olindi.');
          } catch {
            toast(url);
          }
        }, 'btn-ghost btn-small'))),
    card('Direktorlar', 'Faqat hisobotlarni ko‘radi, sozlamalarni o‘zgartira olmaydi.', list),
    card('Yangi direktor', '', el('div', { className: 'grid-2' }, email.node, name.node), pw.node, el('div', { className: 'row' }, add)),
    card('PIN bilan kiradigan qurilmalar', 'Admin va direktor email bilan bir marta kirgach, shu qurilmada PIN o‘rnatadi. Telefon yo‘qolsa yoki xodim ketsa — shu yerda o‘chiring, o‘sha qurilmada PIN darhol ishlamay qoladi.', devList));
  loadDevices();
}

// Yordamchi adminlar: email + parol + ochiladigan bo'limlar (belgilash)
function adminsCard() {
  const box = el('div', { className: 'stack' });
  const list = el('ul', { className: 'item-list' });
  let data = { items: [], pages: [] };
  const pagesPicker = (chosen = []) => {
    const boxes = data.pages.map(([k, label]) => {
      const cb = el('input', { type: 'checkbox', value: k, checked: chosen.includes(k) });
      return el('label', { className: 'adm-page' }, cb, el('span', { textContent: label }));
    });
    return { node: el('div', { className: 'adm-pages' }, boxes), get: () => boxes.map((l) => l.querySelector('input')).filter((c) => c.checked).map((c) => c.value) };
  };
  function editPages(a) {
    const dlg = el('dialog', { className: 'tc-dialog' });
    dlg.addEventListener('close', () => dlg.remove());
    const pick = pagesPicker(a.pages);
    dlg.append(el('div', { className: 'tc-body' },
      el('h2', { textContent: `${a.name || a.email} — bo‘limlar` }),
      el('p', { className: 'muted small', textContent: 'Belgilangan bo‘limlar shu adminga ochiq. Kalitlar, adminlar va xodim PIN’lari — faqat sizda.' }),
      pick.node,
      el('div', { className: 'card-actions' },
        btn('Saqlash', (e) => busy(e.currentTarget, '…', async () => {
          try {
            await api(`/admins/${encodeURIComponent(a.email)}`, { method: 'PUT', body: { pages: pick.get() } });
            toast('Saqlandi.');
            dlg.close();
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        })),
        btn('Bekor', () => dlg.close(), 'btn-ghost'))));
    document.body.append(dlg);
    dlg.showModal();
  }
  const paint = () => list.replaceChildren(...(data.items.length ? data.items.map((a) => el('li', { className: 'item' },
    el('span', { className: 'device-kind', textContent: '🛡', ariaHidden: 'true' }),
    el('div', { className: 'item-main' }, el('h3', { textContent: a.name || a.email }),
      el('p', { className: 'muted', textContent: `${a.name ? `${a.email} · ` : ''}${a.pages.length ? data.pages.filter(([k]) => a.pages.includes(k)).map(([, l]) => l).join(', ') : 'faqat Bosh panel'}` })),
    el('div', { className: 'item-actions' },
      btn('Bo‘limlar', () => editPages(a), 'btn-ghost btn-small'),
      btn('Parol', (e) => {
        const pw = prompt(`${a.email} uchun yangi parol (kamida 8 belgi):`, '');
        if (!pw) return;
        busy(e.currentTarget, '…', async () => {
          try {
            await api(`/admins/${encodeURIComponent(a.email)}`, { method: 'PUT', body: { password: pw } });
            toast('Parol yangilandi.');
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      }, 'btn-ghost btn-small'),
      btn('O‘chirish', (e) => {
        if (!confirm(`${a.email} — admin panelga kirish huquqi olinsinmi?`)) return;
        busy(e.currentTarget, '…', async () => {
          await api(`/admins/${encodeURIComponent(a.email)}`, { method: 'DELETE' }).catch((err) => toast(err.message, 'error'));
          load();
        });
      }, 'btn-text btn-small danger')))) : [el('li', { className: 'empty', textContent: 'Hali yordamchi admin yo‘q.' })]));
  const email = textField({ label: 'Email', type: 'email', placeholder: 'admin@gmail.com', maxlength: 120 });
  const name = textField({ label: 'Ismi', placeholder: 'Masalan: Dilshod', maxlength: 60 });
  const pw = textField({ label: 'Parol (kamida 8 belgi)', type: 'password', maxlength: 64, hint: 'Bu email bilan hisob allaqachon bo‘lsa — o‘z paroli bilan kiradi.' });
  pw.input.autocomplete = 'new-password';
  let pick = null;
  const pickBox = el('div');
  const add = btn('Admin qo‘shish', (e) => busy(e.currentTarget, 'Qo‘shilmoqda…', async () => {
    try {
      const r = await api('/admins', { method: 'POST', body: { email: email.get(), name: name.get(), password: pw.input.value, pages: pick.get() } });
      data.items = r.items;
      paint();
      email.set('');
      name.set('');
      pw.set('');
      toast(r.existed ? 'Qo‘shildi — mavjud hisob, o‘z paroli bilan kiradi.' : 'Qo‘shildi. Email va parolni adminga bering.');
    } catch (err) {
      toast(err.message, 'error');
    }
  }));
  async function load() {
    try {
      data = await api('/admins');
    } catch (err) {
      return box.replaceChildren(el('p', { className: 'form-error', textContent: err.message }));
    }
    paint();
    if (!pick) {
      pick = pagesPicker(['', 'buyurtmalar', 'shikoyatlar', 'menyu-tahrir', 'texkarta', 'stollar']);
      pickBox.replaceChildren(el('p', { className: 'field-label', textContent: 'Ochiladigan bo‘limlar' }), pick.node);
    }
  }
  box.append(list, el('details', { className: 'advanced' }, el('summary', { textContent: '+ Yangi yordamchi admin' }),
    el('div', { className: 'grid-2' }, email.node, name.node), pw.node, pickBox, el('div', { className: 'row' }, add)));
  load();
  return card('Yordamchi adminlar', 'Super adminning yordamchisi: siz belgilagan bo‘limlarda ishlaydi. Kalitlar, adminlar va xodim PIN’lari unga hech qachon ko‘rinmaydi.', box);
}
