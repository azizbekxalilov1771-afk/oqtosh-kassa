import { el, api } from './common.js';

// AI yordamchi — bosh sahifada (pastdagi "Savol bering" tugmasi va bo'lim) va menyu sahifasida bitta suhbat.
// Suhbat sessionStorage'da saqlanadi: bosh sahifada boshlangan suhbat menyu sahifasida davom etadi.
// Telefon klaviaturasi bilan: oyna ko'rinib turgan maydonga (visualViewport) moslashadi — yozish qatori
// klaviatura ostida qolmaydi, orqadagi sahifa sakramaydi, "Yuborish" bosilganda klaviatura yopilib-ochilmaydi.

const KEY = 'oq-chat-v1';
export const GREETING = 'Assalomu alaykum! Menyu, narxlar, ish vaqti, manzil yoki yetkazib berish haqida so‘rang — darhol javob beraman.';
export const SUGGESTIONS = ['Bugun soat nechagacha ishlaysizlar?', 'Eng mashhur taomingiz qaysi?', 'Yetkazib berish bormi?', 'Manzilingiz qayerda?'];
const PHONE = '(max-width: 700px)';
const isPhone = () => matchMedia(PHONE).matches;

const valid = (m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
function restore() {
  try {
    const a = JSON.parse(sessionStorage.getItem(KEY) || '[]');
    return Array.isArray(a) ? a.filter(valid).slice(-40) : [];
  } catch {
    return [];
  }
}
function persist() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(store.msgs.slice(-40)));
  } catch { /* xususiy oyna — suhbat faqat shu sahifada qoladi */ }
}

const store = { msgs: restore(), busy: false, views: new Set(), onComplaint: null };
const emit = (type, m) => { for (const v of store.views) v.update(type, m); };
function push(m) {
  store.msgs.push(m);
  persist();
  emit('add', m);
}

export const lastQuestion = () => [...store.msgs].reverse().find((m) => m.role === 'user')?.content || '';
// "Shikoyat qoldirish" tugmasi (AI taklif qilganda): menyu sahifasida — shikoyat oynasi, boshqa joyda — o'sha sahifaga o'tish
export function setComplaintHandler(fn) {
  store.onComplaint = fn;
}

export async function ask(text) {
  text = String(text ?? '').trim().slice(0, 1000);
  if (!text || store.busy) return false;
  const q = { role: 'user', content: text };
  push(q);
  store.busy = true;
  emit('busy');
  try {
    const messages = store.msgs.filter((m) => !m.error && !m.failed).slice(-10).map(({ role, content }) => ({ role, content }));
    const { reply, suggestComplaint } = await api('/api/chat', { method: 'POST', body: JSON.stringify({ messages }) });
    push({ role: 'assistant', content: String(reply || '').trim() || 'Javob topilmadi — savolni boshqacha yozib ko‘ring.', complaint: Boolean(suggestComplaint) });
  } catch (e) {
    q.failed = true; // muvaffaqiyatsiz savol keyingi so'rovlarga qo'shilmaydi
    push({ role: 'assistant', content: e.message || 'Javob kelmadi. Qayta urinib ko‘ring.', error: true });
  } finally {
    store.busy = false;
    emit('busy');
  }
  return true;
}

// **qalin** belgilarini xavfsiz (innerHTML'siz) ko'rsatish
function richText(text) {
  const frag = document.createDocumentFragment();
  text.split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) frag.append(el('strong', { textContent: part.slice(2, -2) }));
    else if (part) frag.append(part.replace(/^#{1,4}\s+/gm, ''));
  });
  return frag;
}

// Bosilganda fokus yozish qatorida qoladi — telefonda klaviatura yopilib-ochilib sakramaydi
const keepFocus = (node) => node.addEventListener('mousedown', (e) => e.preventDefault());

/* ───────── Suhbat ko'rinishi (sahifa ichida yoki oynada) ───────── */
function createView({ inline = false } = {}) {
  const log = el('div', { className: 'chat-log', tabIndex: 0 });
  log.setAttribute('role', 'log');
  log.setAttribute('aria-live', 'polite');
  log.setAttribute('aria-label', 'Suhbat');
  const sugg = el('div', { className: 'suggestions' }, SUGGESTIONS.map((t) => el('button', { type: 'button', textContent: t })));
  const input = el('input', { name: 'q', maxLength: 1000, autocomplete: 'off', placeholder: 'Savolingizni yozing', enterKeyHint: 'send' });
  input.setAttribute('aria-label', 'Savol');
  input.setAttribute('autocapitalize', 'sentences');
  const send = el('button', { className: 'btn chat-send', type: 'submit' },
    el('span', { className: 'chat-send-t', textContent: 'Yuborish' }), el('span', { className: 'chat-send-i', textContent: '➤' }));
  send.setAttribute('aria-label', 'Yuborish');
  const form = el('form', { className: 'chat-form', noValidate: true }, input, send);
  // telefonda sahifa ichidagi suhbat: yozish — klaviaturaga moslashadigan oynada
  const launch = inline ? el('button', { type: 'button', className: 'chat-launch' },
    el('span', { textContent: 'Savolingizni yozing…' }), el('span', { className: 'chat-launch-go', textContent: '➤' })) : null;
  const root = el('div', { className: `chat-box${inline ? ' is-inline' : ''}` }, log, sugg, form, launch);
  let typing = null;
  let stick = true;

  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  const toEnd = () => { log.scrollTop = log.scrollHeight; };
  log.addEventListener('scroll', () => { stick = nearBottom(); }, { passive: true });
  // klaviatura ochilib/yopilib suhbat maydoni o'zgarsa — oxirgi xabar ko'rinib tursin
  if ('ResizeObserver' in window) new ResizeObserver(() => { if (stick) toEnd(); }).observe(log);

  function bubble(m) {
    const node = el('div', { className: `msg ${m.role === 'user' ? 'user' : 'bot'}${m.error ? ' error' : ''}` });
    node.append(m.role === 'user' ? m.content : richText(m.content));
    if (m.complaint) {
      const b = el('button', { type: 'button', className: 'btn msg-action', textContent: 'Shikoyat qoldirish' });
      b.addEventListener('click', () => {
        if (store.onComplaint) {
          if (sheet?.dialog.open) sheet.dialog.close();
          store.onComplaint(lastQuestion());
        } else location.href = '/menyu.html#shikoyat';
      });
      node.append(b);
    }
    return node;
  }
  function add(m) {
    const node = bubble(m);
    log.append(node);
    if (m.role === 'user' || node.offsetHeight < log.clientHeight - 24) toEnd();
    else log.scrollTop = Math.max(0, node.offsetTop - 8); // uzun javob — boshidan o'qiladi
    stick = nearBottom();
  }
  function setBusy() {
    send.disabled = store.busy;
    if (store.busy && !typing) {
      typing = el('div', { className: 'msg bot typing' }, el('i'), el('i'), el('i'));
      typing.setAttribute('aria-label', 'Yozmoqda');
      log.append(typing);
      if (stick) toEnd();
    } else if (!store.busy && typing) {
      typing.remove();
      typing = null;
    }
  }
  function render() {
    log.replaceChildren(bubble({ role: 'assistant', content: GREETING }), ...store.msgs.map(bubble));
    sugg.hidden = store.msgs.some((m) => m.role === 'user');
    setBusy();
    requestAnimationFrame(toEnd);
  }

  const askHere = (t) => (inline && isPhone() ? openChat({ ask: t, focus: false }) : ask(t));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (store.busy || !input.value.trim()) return;
    const t = input.value;
    input.value = '';
    ask(t);
  });
  keepFocus(send);
  sugg.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  sugg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) askHere(b.textContent);
  });
  launch?.addEventListener('click', () => openChat({ focus: true }));

  const view = {
    root, log, input, form, sugg, render,
    scrollEnd: () => { stick = true; toEnd(); },
    update(type, m) {
      if (type === 'add') {
        add(m);
        if (m.role === 'user') sugg.hidden = true;
      } else setBusy();
    },
  };
  store.views.add(view);
  render();
  return view;
}

// Sahifa ichidagi suhbat (menyu sahifasi). ids — eski id'lar (#chat-log, #chat-input ...) saqlanadi.
export function mountChat(container, { ids = false } = {}) {
  const v = createView({ inline: true });
  if (ids) {
    v.log.id = 'chat-log';
    v.sugg.id = 'suggestions';
    v.form.id = 'chat-form';
    v.input.id = 'chat-input';
  }
  container.replaceChildren(v.root);
  return v;
}

/* ───────── Oyna: telefonda butun ekran (klaviatura ustida), kompyuterda o'ng pastda ───────── */
let sheet = null;

function buildSheet() {
  const view = createView();
  const close = el('button', { type: 'button', className: 'chat-close', textContent: '×' });
  close.setAttribute('aria-label', 'Yopish');
  const dialog = el('dialog', { className: 'chat-sheet', tabIndex: -1 },
    el('div', { className: 'chat-head' },
      el('span', { className: 'chat-ava', textContent: 'AI' }),
      el('div', { className: 'chat-title' }, el('strong', { textContent: 'AI yordamchi' }), el('small', { textContent: 'Menyu, narx, ish vaqti, manzil' })),
      close),
    view.root);
  dialog.setAttribute('aria-label', 'AI yordamchi');
  close.addEventListener('click', () => dialog.close());
  // modal bo'lmagan (kompyuter) oynada ham Esc yopadi
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dialog.matches(':modal')) {
      e.preventDefault();
      dialog.close();
    }
  });

  let maxH = 0;
  let width = innerWidth;
  let scrollY = 0;
  const vv = window.visualViewport;
  // Oyna faqat ko'rinib turgan maydonni egallaydi: klaviatura ochilsa — undan yuqorida qisqaradi
  const fit = () => {
    const h = vv ? vv.height : innerHeight;
    if (innerWidth !== width) { width = innerWidth; maxH = 0; } // ekran burilganda
    maxH = Math.max(maxH, h);
    dialog.style.setProperty('--vvh', `${Math.round(h)}px`);
    dialog.style.setProperty('--vvt', `${Math.round(vv ? vv.offsetTop : 0)}px`);
    dialog.classList.toggle('kb-open', h < maxH - 120);
  };
  const on = (add) => {
    const m = add ? 'addEventListener' : 'removeEventListener';
    vv?.[m]('resize', fit);
    vv?.[m]('scroll', fit);
    window[m]('resize', fit);
  };
  dialog.addEventListener('close', () => {
    on(false);
    document.documentElement.classList.remove('chat-on', 'chat-lock');
    // iOS klaviatura uchun sahifani surgan bo'lsa — joyiga qaytadi
    if (Math.abs(window.scrollY - scrollY) > 2) window.scrollTo({ top: scrollY, behavior: 'instant' });
  });
  document.body.append(dialog);
  return {
    dialog, view,
    show() {
      scrollY = window.scrollY;
      fit();
      on(true);
      const modal = isPhone();
      document.documentElement.classList.add('chat-on');
      if (modal) {
        document.documentElement.classList.add('chat-lock');
        dialog.showModal();
      } else dialog.show();
    },
  };
}

export function openChat({ focus = true, ask: q = '' } = {}) {
  sheet ||= buildSheet();
  if (!sheet.dialog.open) sheet.show();
  // fokus shu bosishning o'zida beriladi — telefonda klaviatura darhol chiqadi
  if (focus) sheet.view.input.focus({ preventScroll: true });
  else sheet.dialog.focus({ preventScroll: true });
  sheet.view.scrollEnd();
  if (q) ask(q);
}

export function closeChat() {
  if (sheet?.dialog.open) sheet.dialog.close();
}

// Pastki o'ng burchakdagi doimiy tugma
export function chatFab() {
  const b = el('button', { type: 'button', className: 'chat-fab' },
    el('span', { className: 'chat-fab-i', textContent: '💬' }), el('span', { className: 'chat-fab-t', textContent: 'Savol bering' }));
  b.setAttribute('aria-label', 'AI yordamchiga savol berish');
  b.firstChild.setAttribute('aria-hidden', 'true');
  // telefonda avval tayyor savollar ko'rinsin — klaviatura o'zi bosilganda chiqadi
  b.addEventListener('click', () => openChat({ focus: !isPhone() }));
  document.body.append(b);
  document.body.classList.add('has-chat-fab');
  return b;
}
