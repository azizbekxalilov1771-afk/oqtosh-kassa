import { el, api, inApp } from './common.js';

// SMS orqali kirish: telefon raqami → SMS kod → kirildi. Buyurtma va "hisobni o'chirish" sahifalarida bir xil.
// Kod kutilayotganda sahifa qayta yuklansa (masalan SMS ilovasiga o'tib qaytganda) — raqam sessionStorage'da turadi.

const KEY = 'oq_sms';
const safe = (fn, fb) => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
const store = {
  get: () => safe(() => {
    const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return v && v.until > Date.now() ? v : null;
  }, null),
  set: (v) => safe(() => sessionStorage.setItem(KEY, JSON.stringify(v))),
  clear: () => safe(() => sessionStorage.removeItem(KEY)),
};
const pref = {
  get: (k) => safe(() => localStorage.getItem(k) || '', ''),
  set: (k, v) => safe(() => localStorage.setItem(k, v)),
};

// +998 90 123 45 67 ko'rinishida yozib boradi
function formatPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d.startsWith('998')) d = `998${d.replace(/^0+/, '')}`;
  d = d.slice(0, 12);
  const p = [d.slice(0, 3), d.slice(3, 5), d.slice(5, 8), d.slice(8, 10), d.slice(10, 12)].filter(Boolean);
  return `+${p.join(' ')}`;
}
const masked = (p) => {
  const d = String(p).replace(/\D/g, '');
  return d.length === 12 ? `+998 ${d.slice(3, 5)} ••• •• ${d.slice(10)}` : p;
};
const flowStep = (n, t, sub) => el('li', {}, el('span', { className: 'flow-n', textContent: n }), el('strong', { textContent: t }), el('small', { textContent: sub }));
const logo = (size) => el('span', { className: 'login-logo', ariaHidden: 'true' }, el('img', { src: '/logo.jpg', alt: '', width: size, height: size, onerror() { this.remove(); } }));

export function mountLogin(root, { title, text, onSuccess }) {
  let tick = null;
  const stop = () => {
    clearInterval(tick);
    tick = null;
  };

  function idle(errorText = '') {
    stop();
    const name = el('input', { id: 'sms-name', type: 'text', autocomplete: 'name', placeholder: 'Masalan: Aziz', maxLength: 60, value: pref.get('oq_name') });
    const phone = el('input', { id: 'sms-phone', type: 'tel', inputMode: 'tel', autocomplete: 'tel', placeholder: '+998 90 123 45 67', value: formatPhone(pref.get('oq_phone') || '') });
    phone.addEventListener('input', () => {
      const end = phone.selectionStart === phone.value.length;
      phone.value = formatPhone(phone.value);
      if (end) phone.setSelectionRange(phone.value.length, phone.value.length);
    });
    phone.addEventListener('focus', () => {
      if (!phone.value) phone.value = '+998 ';
    });
    const err = el('p', { className: 'form-error', role: 'alert', textContent: errorText, hidden: !errorText });
    const submit = el('button', { type: 'submit', className: 'btn btn-wide btn-sms', textContent: 'SMS kod olish' });
    const form = el('form', { className: 'code-form pw-form sms-form', noValidate: true },
      el('label', { htmlFor: 'sms-name', textContent: 'Ismingiz' }), name,
      el('label', { htmlFor: 'sms-phone', textContent: 'Telefon raqamingiz' }), phone,
      err, submit);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      const digits = phone.value.replace(/\D/g, '');
      if (name.value.trim().length < 2) {
        err.textContent = 'Ismingizni yozing.';
        err.hidden = false;
        return name.focus();
      }
      if (!/^998\d{9}$/.test(digits)) {
        err.textContent = 'Telefon raqamini to‘liq yozing: +998 90 123 45 67.';
        err.hidden = false;
        return phone.focus();
      }
      submit.disabled = true;
      submit.textContent = 'Yuborilmoqda…';
      try {
        const r = await api('/api/auth/sms/start', { method: 'POST', body: JSON.stringify({ phone: `+${digits}` }) });
        pref.set('oq_name', name.value.trim());
        pref.set('oq_phone', `+${digits}`);
        const cur = { phone: r.phone, name: name.value.trim(), length: r.length || 6, resendAt: Date.now() + (r.resendIn || 60) * 1000, until: Date.now() + (r.expiresIn || 300) * 1000 };
        store.set(cur);
        codeView(cur);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        submit.disabled = false;
        submit.textContent = 'SMS kod olish';
      }
    });
    root.replaceChildren(el('div', { className: 'login login-v2 login-sms' },
      el('div', { className: 'login-hero' }, logo(84), el('h1', { textContent: title }), el('p', { className: 'login-text', textContent: text })),
      el('ol', { className: 'login-flow', ariaLabel: 'Qanday ishlaydi' },
        flowStep('1', 'Raqam', 'telefoningiz'),
        flowStep('2', 'SMS', 'kod keladi'),
        flowStep('3', 'Kod', 'shu yerga yozing')),
      form,
      el('p', { className: 'login-note' }, el('span', { textContent: '🔒', ariaHidden: 'true' }), ' Raqamingiz faqat buyurtmani tasdiqlash uchun ishlatiladi. Parol kerak emas.')));
    if (inApp) reviewBox(root.firstChild);
    setTimeout(() => (name.value ? phone : name).focus({ preventScroll: true }), 50);
  }

  function codeView(cur, errorText = '') {
    stop();
    const len = Math.min(6, Math.max(4, Number(cur.length) || 6));
    const input = el('input', {
      id: 'login-code', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: len, pattern: '[0-9]*',
      className: 'code-input otp-input', ariaLabel: `${len} xonali kod`,
    });
    const submit = el('button', { type: 'submit', className: 'btn btn-wide', textContent: 'Kirish' });
    const err = el('p', { className: 'form-error', role: 'alert', textContent: errorText, hidden: !errorText });
    const cells = el('div', { className: 'otp-cells', ariaHidden: 'true', style: `grid-template-columns: repeat(${len}, 1fr)` }, Array.from({ length: len }, () => el('span')));
    const paintCells = () => [...cells.children].forEach((c, i) => {
      c.textContent = input.value[i] || '';
      c.classList.toggle('is-on', i === Math.min(input.value.length, len - 1) && document.activeElement === input);
      c.classList.toggle('is-full', Boolean(input.value[i]));
    });
    for (const ev of ['input', 'focus', 'blur']) input.addEventListener(ev, paintCells);
    const form = el('form', { className: 'code-form', noValidate: true },
      el('label', { htmlFor: 'login-code', textContent: 'SMS’dagi kod' }),
      el('div', { className: 'otp' }, cells, input), err, submit);

    async function verify() {
      const code = input.value.replace(/\D/g, '');
      if (code.length !== len) {
        err.textContent = `Kod ${len} ta raqamdan iborat.`;
        err.hidden = false;
        return input.focus();
      }
      submit.disabled = true;
      submit.textContent = 'Tekshirilmoqda…';
      err.hidden = true;
      try {
        const r = await api('/api/auth/sms/verify', { method: 'POST', body: JSON.stringify({ phone: cur.phone, code, name: cur.name }) });
        stop();
        store.clear();
        onSuccess(r.profile);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        submit.disabled = false;
        submit.textContent = 'Kirish';
        input.select();
      }
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      verify();
    });
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, len);
      if (input.value.length === len && !submit.disabled) verify();
    });

    const resend = el('button', { type: 'button', className: 'btn-link sms-resend' });
    const paintResend = () => {
      const left = Math.ceil((cur.resendAt - Date.now()) / 1000);
      resend.disabled = left > 0;
      resend.textContent = left > 0 ? `Qayta yuborish (${left})` : 'Kodni qayta yuborish';
      if (left <= 0) stop();
    };
    resend.addEventListener('click', async () => {
      resend.disabled = true;
      err.hidden = true;
      try {
        const r = await api('/api/auth/sms/start', { method: 'POST', body: JSON.stringify({ phone: cur.phone }) });
        Object.assign(cur, { length: r.length || len, resendAt: Date.now() + (r.resendIn || 60) * 1000, until: Date.now() + (r.expiresIn || 300) * 1000 });
        store.set(cur);
        if ((r.length || len) !== len) return codeView(cur);
        input.value = '';
        paintCells();
        status.textContent = `Yangi kod yuborildi: ${masked(cur.phone)}`;
        stop();
        tick = setInterval(paintResend, 1000);
        paintResend();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        paintResend();
      }
    });
    const change = el('button', { type: 'button', className: 'btn-link', textContent: 'Raqamni o‘zgartirish' });
    change.addEventListener('click', () => {
      store.clear();
      idle();
    });
    const status = el('p', { className: 'login-status', ariaLive: 'polite', textContent: `${masked(cur.phone)} raqamiga ${len} xonali kod yuborildi.` });
    status.dataset.state = 'code_sent';
    root.replaceChildren(el('div', { className: 'login login-v2 login-sms' },
      el('div', { className: 'login-hero is-compact' }, logo(56), el('h1', { textContent: title })),
      status, form,
      el('div', { className: 'login-actions' }, resend, change)));
    tick = setInterval(paintResend, 1000);
    paintResend();
    setTimeout(() => input.focus({ preventScroll: true }), 50);
  }

  // Faqat ilovada: Google Play tekshiruvchisi SMS'siz sinov hisobiga kiradi (server kod yoqilgan bo'lsa)
  async function reviewBox(box) {
    try {
      if (!(await api('/api/auth/review')).enabled || !box.isConnected) return;
    } catch {
      return;
    }
    const input = el('input', { type: 'text', inputMode: 'numeric', autocomplete: 'off', className: 'review-input', placeholder: 'Sinov kodi', ariaLabel: 'Sinov kodi' });
    const go = el('button', { type: 'submit', className: 'btn btn-small', textContent: 'Kirish' });
    const err = el('p', { className: 'form-error', role: 'alert', hidden: true });
    const form = el('form', { className: 'review-form', noValidate: true }, input, go);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      go.disabled = true;
      err.hidden = true;
      try {
        const r = await api('/api/auth/review', { method: 'POST', body: JSON.stringify({ code: input.value }) });
        store.clear();
        onSuccess(r.profile);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        go.disabled = false;
      }
    });
    box.append(el('details', { className: 'review-login' },
      el('summary', { textContent: 'Google Play sinovchisi uchun kirish' }), form, err));
  }

  const cur = store.get();
  if (cur) codeView(cur);
  else idle();
  return { destroy: stop };
}
