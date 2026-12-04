import { el } from './common.js';

// Og'irlik yozish (ofitsiant va kassa): uch xil — Gramm (350), Kg (0,35) yoki So'm ("100 000 so'mlik" → og'irligi
// o'zi hisoblanadi, mijozdan aynan shu summa olinadi). Oxirgi tanlangan usul shu qurilmada eslab qolinadi.
// Sensorli ekran uchun ekrandagi klaviatura bor (birinchi bosish eski qiymat o'rniga yozadi).
// weightBox(...).get() → { qty (kg, 3 xona), amount (so'm bilan yozilganda, aks holda 0) } yoki { error }.

// whole — asli dona taom ("hamma mahsulot" rejimi): "Butun" (1, 2, 12 ta) ham bor va u birinchi
const MODES = [['dona', 'Butun'], ['g', 'Gramm'], ['kg', 'Kg'], ['som', 'So‘m']];
const QUICK = {
  dona: [1, 2, 3, 4, 5, 6, 8, 10],
  g: [250, 300, 400, 500, 750, 1000, 1500, 2000],
  kg: [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3],
  som: [30000, 50000, 100000, 150000, 200000, 300000],
};
const money = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const kgStr = (q) => String(Math.round(q * 1000) / 1000).replace('.', ',');
const num = (v) => Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
const pref = {
  get: () => {
    try {
      return localStorage.getItem('oq_wmode') || '';
    } catch {
      return '';
    }
  },
  set: (v) => {
    try {
      localStorage.setItem('oq_wmode', v);
    } catch {}
  },
};
const COARSE = () => window.matchMedia?.('(pointer: coarse)').matches;
const chipText = (mode, v) => (mode === 'dona' ? `${v}` : mode === 'g' ? `${v} g` : mode === 'kg' ? `${kgStr(v)} kg` : `${money(v)} so‘mlik`);

export function weightBox({ value = 1, amount = 0, price = 0, priceOf = null, onQuick = null, onEnter = null, onChange = null, id = '', whole = false, max = 50 } = {}) {
  const unit = () => Number((priceOf ? priceOf() : price) || 0);
  const modes = MODES.filter(([m]) => m !== 'dona' || whole);
  const saved = pref.get();
  let mode = amount && unit() ? 'som'
    : whole ? (Number.isInteger(Number(value)) ? 'dona' : 'kg') // dona taom — odatda butun soni
      : QUICK[saved] && saved !== 'dona' ? saved : 'g';
  if (mode === 'som' && !unit()) mode = 'g';
  let kg = Number(value) || 0; // oxirgi to'g'ri natija
  let amt = amount || 0;
  const input = el('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', className: 'pos-kg pos-kg-input w-input' });
  if (id) input.id = id;
  const suffix = el('span', { className: 'w-suffix' });
  const hint = el('p', { className: 'muted small pos-kg-hint w-hint', role: 'status' });
  const seg = el('div', { className: 'w-seg', role: 'group', ariaLabel: 'Qanday yoziladi' });
  const chips = el('div', { className: 'pos-chips w-chips' });
  const pad = el('div', { className: 'w-pad', role: 'group', ariaLabel: 'Raqamlar' });
  let fresh = true; // klaviaturada birinchi bosish — eski qiymat o'rniga

  const read = () => {
    const raw = input.value.trim();
    if (mode === 'som') {
      const a = Math.round(Number(raw.replace(/\D/g, '')));
      if (!a) return { error: 'Summani yozing (masalan: 100 000).' };
      if (a < 1000) return { error: 'Summa eng kami 1 000 so‘m.' };
      if (!unit()) return { error: 'Taom narxi noma’lum — og‘irligini yozing.' };
      const q = Math.round((a / unit()) * 1000) / 1000;
      return q > max ? { error: 'Juda katta summa.' } : { qty: q, amount: a };
    }
    const v = num(raw);
    if (mode === 'dona') {
      const n = Math.round(v);
      return !(n >= 1 && n <= max) || n !== v ? { error: `Butun son yozing: 1 dan ${max} gacha.` } : { qty: n, amount: 0 };
    }
    const q = mode === 'g' ? Math.round(v) / 1000 : Math.round(v * 1000) / 1000;
    if (!Number.isFinite(q) || q < 0.01 || q > max) {
      return { error: mode === 'g' ? `Grammni 10 dan ${money(max * 1000)} gacha yozing (masalan: 350).` : `0,01 dan ${max} gacha yozing (masalan: 0,35).` };
    }
    return { qty: q, amount: 0 };
  };
  const paintHint = (silent = false) => {
    const r = read();
    if (r.error) {
      hint.textContent = input.value.trim() ? '' : unit() ? `${whole ? '1 ta' : '1 kg'} — ${money(unit())} so‘m` : '';
      return;
    }
    kg = r.qty;
    amt = r.amount;
    const g = money(Math.round(kg * 1000));
    const sum = unit() ? ` · ${money(amt || Math.round(kg * unit()))} so‘m` : '';
    // dona taomda "kg" so'zi yo'q — miqdor: 0,5 / 2
    hint.textContent = whole
      ? (mode === 'som' ? `= ${kgStr(kg)} (1 — ${money(unit())} so‘m)` : `= ${kgStr(kg)}${sum}`)
      : mode === 'g' ? `= ${kgStr(kg)} kg${sum}` : mode === 'kg' ? `= ${g} g${sum}` : `= ${g} g (${kgStr(kg)} kg) · 1 kg — ${money(unit())} so‘m`;
    if (!silent) onChange?.(r);
  };
  const fill = () => {
    if (mode === 'dona') input.value = kg && Number.isInteger(kg) ? String(kg) : '';
    else if (mode === 'g') input.value = kg ? String(Math.round(kg * 1000)) : '';
    else if (mode === 'kg') input.value = kg ? kgStr(kg) : '';
    else input.value = amt ? money(amt) : '';
    input.placeholder = mode === 'dona' ? 'masalan 2' : mode === 'g' ? 'masalan 350' : mode === 'kg' ? 'masalan 0,35' : unit() && kg ? money(Math.round(kg * unit())) : 'masalan 100 000';
    // sensorli ekranda telefon klaviaturasi chiqmaydi — ekrandagi klaviatura bor
    input.inputMode = COARSE() ? 'none' : mode === 'kg' ? 'decimal' : 'numeric';
    input.ariaLabel = mode === 'dona' ? 'Soni' : mode === 'g' ? 'Og‘irligi, gramm' : mode === 'kg' ? 'Og‘irligi, kg' : 'Summa, so‘m';
    suffix.textContent = mode === 'dona' ? 'ta' : mode === 'g' ? 'g' : mode === 'kg' ? (whole ? '' : 'kg') : 'so‘m';
  };
  const paintSeg = () => seg.replaceChildren(...modes.filter(([m]) => m !== 'som' || unit()).map(([m, label]) => el('button', {
    type: 'button', className: `w-mode${m === mode ? ' is-on' : ''}`, ariaPressed: String(m === mode), textContent: label,
    onclick: () => setMode(m),
  })));
  const paintChips = () => (chips.className = `pos-chips w-chips is-${mode}`) && chips.replaceChildren(...QUICK[mode].map((v) => el('button', {
    type: 'button', className: 'pos-chip', textContent: chipText(mode, v),
    onclick: () => {
      input.value = mode === 'g' || mode === 'dona' ? String(v) : mode === 'kg' ? kgStr(v) : money(v);
      paintHint();
      const r = read();
      if (!r.error && onQuick) onQuick(r);
    },
  })));
  function setMode(m) {
    if (m === mode) return;
    if (m !== 'som') amt = 0; // og'irlikka o'tilsa — summa bekor (narx 1 kg hisobidan)
    mode = m;
    pref.set(m);
    fresh = true;
    fill();
    paintSeg();
    paintChips();
    paintPad();
    paintHint();
    input.focus({ preventScroll: true });
    input.select();
  }
  // ekrandagi klaviatura: Kg rejimida — vergul, Gramm va So'm — "00"
  const press = (k) => {
    let v = fresh ? '' : input.value.replace(/\s/g, '');
    fresh = false;
    if (k === '⌫') v = v.slice(0, -1);
    else if (k === 'C') v = '';
    else if (k === ',') v = v.includes(',') ? v : `${v || '0'},`;
    else {
      v = `${v}${k}`.replace(/^0+(?=\d)/, '');
      const [a, b] = v.split(',');
      if (b !== undefined) v = `${a},${b.slice(0, 3)}`; // kg — 3 xonagacha (gramm aniqligi)
      v = v.slice(0, 9);
    }
    input.value = v;
    input.dispatchEvent(new Event('input'));
  };
  const paintPad = () => pad.replaceChildren(...['7', '8', '9', '4', '5', '6', '1', '2', '3', mode === 'kg' ? ',' : '00', '0', '⌫'].map((k) => el('button', {
    type: 'button', className: `w-key${k === '⌫' ? ' is-fn' : ''}`, textContent: k, ariaLabel: k === '⌫' ? 'O‘chirish' : k,
    onmousedown: (e) => e.preventDefault(), onclick: () => press(k),
  })));
  input.addEventListener('focus', () => { fresh = true; });
  input.addEventListener('keydown', () => { fresh = false; });
  input.addEventListener('input', () => {
    if (mode === 'som') {
      const d = input.value.replace(/\D/g, '').slice(0, 9);
      input.value = d ? money(Number(d)) : '';
    }
    paintHint();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onEnter?.();
    }
  });
  fill();
  paintSeg();
  paintChips();
  paintPad();
  paintHint(true);
  return {
    node: el('div', { className: 'w-box' }, seg, el('label', { className: 'w-field' }, input, suffix), hint, el('div', { className: 'w-input-area' }, pad, chips)),
    get: read,
    focus: () => {
      input.focus({ preventScroll: true });
      input.select();
    },
    refresh: () => paintHint(), // narx o'zgarsa (qo'shimcha tanlansa)
  };
}
