import { el, api } from './common.js';

// Qurilmani ulash ekrani: admin "faqat ruxsat berilgan qurilmalar" ni yoqqan bo'lsa, yangi kompyuter yoki telefon
// shu ekranni ko'radi. Qurilma ruxsat so'raydi → ekranda 4 xonali raqam → admin cabinet → Qurilmalar'da shu raqamni
// topib "Ruxsat berish"ni bosadi → sahifa o'zi PIN ekraniga o'tadi. Brauzerda (sayt orqali) — faqat tushuntirish.

const POLL_MS = 3000;

export async function showDeviceGate() {
  const box = el('section', { className: 'pin-panel device-gate', ariaLabel: 'Qurilmani ulash' });
  const root = el('main', { className: 'container' },
    el('div', { className: 'pin-login' },
      el('aside', { className: 'pin-brand' },
        el('img', { className: 'pin-logo', src: 'logo.jpg', alt: '', width: 160, height: 160, onerror() { this.src = '/logo.jpg'; this.onerror = null; } }),
        el('h1', { textContent: document.title.split('—')[0].trim() || 'Oqtosh' }),
        el('p', { className: 'pin-title', textContent: 'Qurilmani ulash' })),
      box));
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  document.body.replaceChildren(root);

  const say = (...nodes) => box.replaceChildren(...nodes);
  let st;
  try {
    st = await api('/api/device');
  } catch (e) {
    return say(el('h2', { textContent: 'Server bilan aloqa yo‘q' }), el('p', { className: 'muted', textContent: e.message }),
      el('button', { type: 'button', className: 'btn btn-primary btn-wide', textContent: 'Qayta urinish', onclick: () => location.reload() }));
  }
  if (!st.enforced || st.status === 'approved') return location.reload();
  if (!st.appOk) {
    return say(
      el('h2', { textContent: 'Faqat Oqtosh dasturida' }),
      el('p', { textContent: 'Kassa, ofitsiant, oshxona va ombor sahifalari sayt orqali ochilmaydi.' }),
      el('ul', { className: 'device-gate-list' },
        el('li', { textContent: '💻 Kompyuterda — “Oqtosh Kassa” dasturi' }),
        el('li', { textContent: '📱 Telefonda — Oqtosh Ofitsiant / Kassa / Kuryer ilovasi (Android)' })),
      el('p', { className: 'muted small', textContent: 'Dastur yoki ilovani admin beradi. O‘rnatilgach, admin bu qurilmaga ruxsat beradi.' }));
  }
  if (st.status === 'revoked') {
    return say(el('h2', { textContent: 'Ruxsat bekor qilingan' }),
      el('p', { textContent: 'Admin bu qurilmaning ruxsatini bekor qilgan. Qayta ishlatish uchun admin bilan bog‘laning.' }));
  }
  let code = st.code;
  if (st.status !== 'pending') {
    try {
      const r = await api('/api/device', { method: 'POST', body: JSON.stringify({}) });
      if (r.status === 'approved') return location.reload();
      code = r.code;
    } catch (e) {
      return say(el('h2', { textContent: 'Ruxsat so‘rab bo‘lmadi' }), el('p', { className: 'form-error', textContent: e.message }),
        el('button', { type: 'button', className: 'btn btn-primary btn-wide', textContent: 'Qayta urinish', onclick: () => location.reload() }));
    }
  }
  const wait = el('p', { className: 'muted small device-gate-wait', role: 'status', textContent: 'Ruxsat kutilmoqda…' });
  say(
    el('h2', { textContent: 'Bu qurilma hali ulanmagan' }),
    el('p', { textContent: 'Adminga shu raqamni ayting:' }),
    el('p', { className: 'device-gate-code', ariaLabel: `Raqam ${String(code).split('').join(' ')}`, textContent: String(code).split('').join(' ') }),
    el('ol', { className: 'device-gate-list' },
      el('li', { textContent: 'Admin cabinet’ni ochadi → Qurilmalar' }),
      el('li', { textContent: 'Shu raqamli so‘rovda “Ruxsat berish”ni bosadi' }),
      el('li', { textContent: 'Bu ekran o‘zi PIN kiritishga o‘tadi' })),
    wait);
  // ruxsat berilishini kutamiz (raqam 12 soat amal qiladi — eskirsa yangisi so'raladi)
  const started = Date.now();
  const poll = async () => {
    try {
      const s = await api('/api/device');
      if (!s.enforced || s.status === 'approved') {
        wait.textContent = '✓ Ruxsat berildi';
        return setTimeout(() => location.reload(), 600);
      }
      if (s.status === 'revoked') return location.reload();
      if (s.status !== 'pending' || Date.now() - started > 6 * 3_600_000) return location.reload();
    } catch {}
    setTimeout(poll, POLL_MS);
  };
  setTimeout(poll, POLL_MS);
}
