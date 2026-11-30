import { api } from '../auth.js';
import { el, btn, busy, toast, pageHead, card, selectField, toggleField, textField, imageField } from '../ui.js';
import { qrSvg } from '../vendor/qrcode.js';

// "Menyu dizayni" — stolga qo'yiladigan bosma menyu (alohida bo'lim). Taom va narxlar menyudan o'zi olinadi.
//   • Tayyor dizaynlar (12 ta), internetdagi namuna rasmidan ranglarni olish, AI bilan tavsifdan dizayn
//   • Istalgan joyini o'zgartirish: ranglar, shriftlar, fon rasmi, ramka, matnlar; ko'rinishdagi bo'lim yoki taomni
//     bosib — nomi, narxi (faqat bosma menyuda), rangi, rasmi; bo'limlar tartibi
//   • Istagancha qo'shimcha blok: ro'yxat (nom — narx), matn, rasm (banket, Wi-Fi, aksiya…)
// Hammasi serverda saqlanadi (boshqa kompyuterdan ham o'sha dizayn).

const PAPERS = {
  a4l: { w: 297, h: 210, cols: 4, label: 'A4 yotiq' },
  a4p: { w: 210, h: 297, cols: 3, label: 'A4 tik' },
  a3l: { w: 420, h: 297, cols: 5, label: 'A3 yotiq (katta)' },
};
const SIZES = [['150', 'Avtomatik (varaqni to‘ldiradi)'], ['115', 'Katta'], ['100', 'O‘rtacha'], ['85', 'Kichik']];
const FONTS = ['Oswald', 'Playfair Display', 'Montserrat', 'Lobster', 'Cormorant Garamond', 'Russo One', 'Comfortaa', 'PT Serif', 'Golos Text', 'Rubik', 'Pacifico', 'Merriweather', 'Marck Script', 'Unbounded'];
const ONE_WEIGHT = new Set(['Lobster', 'Russo One', 'Pacifico', 'Marck Script']);
const FRAMES = [['none', 'Ramkasiz'], ['line', 'Oddiy ramka'], ['double', 'Qo‘sh ramka'], ['corners', 'Burchak bezaklari']];
const C = (bg, ink, muted, bar, barInk, bar2, bar2Ink, line, line2, dots, title) => ({ bg, ink, muted, bar, barInk, bar2, bar2Ink, line, line2, dots, title });
// Tayyor dizaynlar: ranglar + shriftlar + ramka + sarlavha joylashuvi
const TEMPLATES = [
  { key: 'yorqin', name: 'Yorqin (sariq-binafsha)', colors: C('#ffffff', '#1b1712', '#6b6257', '#ffd21f', '#1b1712', '#5a45c6', '#ffffff', '#ffd21f', '#eee7d8', '#c9bfae', '#1b1712'), fonts: ['Oswald', 'Golos Text'], frame: 'none', align: 'left', radius: 2.2 },
  { key: 'oqtosh', name: 'Oqtosh: krem va oltin', colors: C('#fbf5e9', '#2a1d10', '#7c6a55', '#1d1610', '#f0c15c', '#7a4f1c', '#fff1d6', '#c9973f', '#e9dcc5', '#cdb894', '#1d1610'), fonts: ['Oswald', 'Golos Text'], frame: 'none', align: 'left', radius: 2.2 },
  { key: 'qora-oltin', name: 'Qora va oltin (premium)', colors: C('#141210', '#f3eadb', '#b9a88a', '#c9a24b', '#141210', '#3a2f1d', '#f0d79a', '#c9a24b', '#2c2824', '#6b5d45', '#e6c477'), fonts: ['Playfair Display', 'Montserrat'], frame: 'double', align: 'center', radius: 0 },
  { key: 'milliy', name: 'Milliy (ko‘k naqsh)', colors: C('#f7f4ec', '#10243f', '#5a6a80', '#1d4e89', '#ffffff', '#b8862b', '#ffffff', '#1d4e89', '#dfe5ee', '#9fb0c8', '#1d4e89'), fonts: ['Cormorant Garamond', 'Golos Text'], frame: 'corners', align: 'center', radius: 1.2 },
  { key: 'grill', name: 'Grill / shashlik (qizil-qora)', colors: C('#1a1412', '#f5efe9', '#c4b4a6', '#d6451b', '#ffffff', '#f2a516', '#1a1412', '#d6451b', '#3a2d28', '#6d5a51', '#ffb36b'), fonts: ['Russo One', 'Montserrat'], frame: 'line', align: 'left', radius: 0.6 },
  { key: 'zaytun', name: 'Eko (zaytun-yashil)', colors: C('#f4f1e6', '#2f3b24', '#6c7560', '#5b7a3a', '#ffffff', '#a8743a', '#ffffff', '#5b7a3a', '#e3dfcf', '#b7b29a', '#3f5a26'), fonts: ['Comfortaa', 'Golos Text'], frame: 'none', align: 'left', radius: 3 },
  { key: 'pastel', name: 'Kafe (pastel)', colors: C('#fff7f3', '#3d2c36', '#8a7480', '#f3b6c2', '#3d2c36', '#b9d8ea', '#23384a', '#f3b6c2', '#f1e4e4', '#d8c2c8', '#c25b7a'), fonts: ['Lobster', 'Montserrat'], frame: 'none', align: 'center', radius: 4 },
  { key: 'dengiz', name: 'Dengiz (ko‘k-feruza)', colors: C('#f2f8fb', '#0d2b3e', '#557086', '#0e6ba8', '#ffffff', '#00a6a6', '#ffffff', '#0e6ba8', '#dbe9f1', '#9dbbcc', '#0e6ba8'), fonts: ['Oswald', 'Golos Text'], frame: 'line', align: 'left', radius: 2 },
  { key: 'gazeta', name: 'Retro gazeta', colors: C('#f2ead8', '#1d1a16', '#5d5446', '#1d1a16', '#f2ead8', '#8c2f1b', '#f2ead8', '#1d1a16', '#d9cfb8', '#8e836d', '#1d1a16'), fonts: ['Playfair Display', 'PT Serif'], frame: 'double', align: 'center', radius: 0 },
  { key: 'minimal', name: 'Minimal (oq)', colors: C('#ffffff', '#222222', '#888888', '#f1f1f1', '#111111', '#f1f1f1', '#111111', '#222222', '#eeeeee', '#cccccc', '#111111'), fonts: ['Montserrat', 'Montserrat'], frame: 'none', align: 'center', radius: 0 },
  { key: 'bordo', name: 'Bordo (vino)', colors: C('#fbf6f1', '#2b1418', '#7d5e63', '#6d1a2a', '#f7e3c4', '#b8893a', '#2b1418', '#6d1a2a', '#ecdfd6', '#c6aea6', '#6d1a2a'), fonts: ['Cormorant Garamond', 'Golos Text'], frame: 'double', align: 'center', radius: 1 },
  { key: 'oddiy', name: 'Oq-qora (arzon chop)', colors: C('#ffffff', '#000000', '#555555', '#000000', '#ffffff', '#444444', '#ffffff', '#000000', '#dddddd', '#999999', '#000000'), fonts: ['Oswald', 'Golos Text'], frame: 'none', align: 'left', radius: 2.2 },
];
const COLOR_LABELS = [
  ['bg', 'Varaq foni'], ['ink', 'Asosiy matn'], ['muted', 'Ikkinchi matn'], ['title', 'Restoran nomi'],
  ['bar', 'Bo‘lim sarlavhasi foni'], ['barInk', 'Bo‘lim sarlavhasi matni'], ['bar2', 'Ichimlik/shirinlik foni'], ['bar2Ink', 'Ichimlik/shirinlik matni'],
  ['line', 'Asosiy chiziq'], ['line2', 'Taomlar orasidagi chiziq'], ['dots', 'Nuqtali chiziq'],
];
const DEF_TEXTS = { note: 'Narxlar so‘mda', cta: 'Telefondan buyurtma bering', ctaSub: 'QR kodni kamera bilan skanerlang → taom tanlang → ofitsiant tasdiqlaydi', ctaNoQr: 'Yoqimli ishtaha!', footer: '' };
// Ichimlik va shirinlik bo'limlari boshqa rangda
const ALT = /ichimlik|choy|qahva|kofe|coffee|sharbat|limonad|kokteyl|smuzi|desert|shirinlik|muzqaymoq|salqin|napit|чай|кофе|напит|десерт|морожен/i;
const OLD_KEY = 'oq_printmenu';
const num = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const uid = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// Google shriftlari (admin CSP ruxsat beradi) — bir marta ulanadi
function loadFonts() {
  if (document.getElementById('pm-fonts')) return;
  const fam = FONTS.map((f) => `family=${f.replace(/ /g, '+')}${ONE_WEIGHT.has(f) ? '' : ':wght@400;600;700'}`).join('&');
  document.head.append(el('link', { id: 'pm-fonts', rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?${fam}&display=swap` }));
}

/* ───────── rang yordamchilari (rasmdan palitra olish uchun) ───────── */
const hex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h) => {
  const [r, g, b] = rgb(h).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const mix = (a, b, t) => {
  const [p, q] = [rgb(a), rgb(b)];
  return hex(...p.map((v, i) => v + (q[i] - v) * t));
};
const sat = (h) => {
  const [r, g, b] = rgb(h);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx ? (mx - mn) / mx : 0;
};
const inkOn = (bg) => (contrast(bg, '#ffffff') >= contrast(bg, '#141210') ? '#ffffff' : '#141210');

async function paletteFromImage(file) {
  const bmp = await createImageBitmap(file);
  const W = 72;
  const H = Math.max(1, Math.round((bmp.height / bmp.width) * W));
  const cv = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bmp, 0, 0, W, H);
  const px = cx.getImageData(0, 0, W, H).data;
  const buckets = new Map();
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 200) continue;
    const k = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
    const b = buckets.get(k) || { n: 0, r: 0, g: 0, b: 0 };
    b.n += 1;
    b.r += px[i];
    b.g += px[i + 1];
    b.b += px[i + 2];
    buckets.set(k, b);
  }
  const cols = [...buckets.values()].sort((a, b) => b.n - a.n).map((b) => ({ c: hex(b.r / b.n, b.g / b.n, b.b / b.n), n: b.n }));
  const picked = [];
  for (const x of cols) {
    if (picked.every((p) => contrast(p.c, x.c) > 1.25 || Math.abs(sat(p.c) - sat(x.c)) > 0.3)) picked.push(x);
    if (picked.length >= 8) break;
  }
  if (!picked.length) throw new Error('Rasmdan rang olib bo‘lmadi.');
  const bg = picked[0].c;
  const ink = contrast(bg, '#141210') >= 4.5 ? mix('#141210', bg, 0.05) : mix('#f7f2ea', bg, 0.04);
  const accents = picked.slice(1).filter((x) => contrast(x.c, bg) >= 1.6).sort((a, b) => sat(b.c) * Math.log(b.n + 2) - sat(a.c) * Math.log(a.n + 2));
  const bar = accents[0]?.c || mix(ink, bg, 0.15);
  const bar2 = accents.find((x) => contrast(x.c, bar) > 1.4)?.c || mix(bar, ink, 0.35);
  return C(bg, ink, mix(ink, bg, 0.42), bar, inkOn(bar), bar2, inkOn(bar2), bar, mix(bg, ink, 0.12), mix(bg, ink, 0.35), contrast(bar, bg) >= 3 ? bar : ink);
}

/* ───────── sahifa ───────── */
export async function render(root) {
  loadFonts();
  let data = await api('/menu/print');
  const server = await api('/menu/design').catch(() => ({ design: null }));
  let old = {};
  try {
    old = JSON.parse(localStorage.getItem(OLD_KEY) || '{}');
  } catch {}
  const d0 = server.design || {
    paper: old.paper, size: old.size, photos: old.photos, stopped: old.stopped, desc: old.desc, qr: old.qr, off: old.off || [],
    template: old.theme || 'yorqin', texts: { ...(old.title ? { title: old.title } : {}), ...(old.subtitle ? { subtitle: old.subtitle } : {}) },
  };
  const st = {
    paper: PAPERS[d0.paper] ? d0.paper : 'a4l',
    size: SIZES.some(([k]) => k === String(d0.size)) ? String(d0.size) : '150',
    photos: d0.photos ?? true,
    stopped: d0.stopped ?? true,
    desc: d0.desc ?? false,
    qr: d0.qr || 'common',
    template: TEMPLATES.some((t) => t.key === d0.template) ? d0.template : 'yorqin',
    colors: { ...(d0.colors || {}) },
    fonts: { title: d0.fonts?.title || '', body: d0.fonts?.body || '' },
    bgImage: d0.bgImage || '',
    bgOpacity: d0.bgOpacity ?? 0.18,
    frame: d0.frame || '',
    align: d0.align || '',
    radius: d0.radius ?? null,
    cols: d0.cols ?? null,
    texts: { ...(d0.texts || {}) },
    off: new Set(d0.off || []),
    order: [...(d0.order || [])],
    cats: { ...(d0.cats || {}) },
    items: { ...(d0.items || {}) },
    blocks: [...(d0.blocks || [])],
  };

  /* — saqlash: o'zgarishdan 0,8 s keyin serverga — */
  const saveState = el('span', { className: 'pm-save muted small', role: 'status' });
  let saveTimer = 0;
  const payload = () => ({ ...st, off: [...st.off] });
  async function saveNow() {
    clearTimeout(saveTimer);
    try {
      await api('/menu/design', { method: 'PUT', body: payload() });
      saveState.textContent = 'Saqlandi ✓';
      saveState.classList.remove('is-err');
    } catch (e) {
      saveState.textContent = `Saqlanmadi: ${e.message}`;
      saveState.classList.add('is-err');
    }
  }
  const save = () => {
    saveState.textContent = 'Saqlanmoqda…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 800);
  };
  if (!server.design && (old.theme || old.title || old.paper)) save(); // eski (brauzerdagi) sozlama serverga ko'chadi

  const tpl = () => TEMPLATES.find((t) => t.key === st.template) || TEMPLATES[0];
  const colors = () => ({ ...tpl().colors, ...st.colors });
  const look = () => {
    const t = tpl();
    return { titleFont: st.fonts.title || t.fonts[0], bodyFont: st.fonts.body || t.fonts[1], frame: st.frame || t.frame, align: st.align || t.align, radius: st.radius ?? t.radius };
  };
  const T = (k) => (st.texts[k] !== undefined && st.texts[k] !== '' ? st.texts[k] : k === 'title' ? data.restaurant.name : k === 'subtitle' ? data.restaurant.tagline : DEF_TEXTS[k] ?? '');

  const preview = el('div', { className: 'pm-preview' });
  const info = el('p', { className: 'pm-info muted', role: 'status' });
  const printArea = el('div', { className: 'pm-print-extra' });

  /* ───────── ma'lumot ───────── */
  const allCats = () => {
    const base = data.categories.length ? [...data.categories] : [...new Set(data.items.map((i) => i.category))];
    const known = base.filter((c) => data.items.some((i) => i.category === c));
    return [...st.order.filter((c) => known.includes(c)), ...known.filter((c) => !st.order.includes(c))];
  };
  const tables = () => data.halls.flatMap((h) => h.tables.map((t) => ({ ...t, hall: h.name })));
  const itemView = (i) => {
    const o = st.items[i.id] || {};
    return { ...i, name: o.name || i.name, price: o.price ?? i.price, description: o.desc || i.description, hidden: o.hidden, edited: Boolean(o.name || o.price !== undefined && o.price !== null || o.desc) };
  };
  // bo'limlar + qo'shimcha bloklar (har biri "after" bo'limidan keyin, bo'sh bo'lsa oxirida)
  const sections = () => {
    const cats = allCats().filter((c) => !st.off.has(c))
      .map((c) => ({ kind: 'cat', name: c, items: data.items.filter((i) => i.category === c && (st.stopped || i.available)).map(itemView).filter((i) => !i.hidden) }))
      .filter((c) => c.items.length);
    const blocks = st.blocks.filter((b) => !b.hidden && (b.title || b.text || b.rows?.length || b.image));
    const out = [];
    for (const c of cats) {
      out.push(c);
      for (const b of blocks.filter((x) => x.after === c.name)) out.push({ kind: 'block', block: b });
    }
    for (const b of blocks.filter((x) => !x.after || !cats.some((c) => c.name === x.after))) out.push({ kind: 'block', block: b });
    return out;
  };
  const site = () => data.siteUrl || '';
  const qrFor = (table) => (table ? `${site()}/buyurtma.html?stol_id=${encodeURIComponent(table.id)}` : `${site()}/buyurtma.html?restoranda`);

  /* ───────── varaq ───────── */
  function itemNode(i) {
    const v = i.variants || [];
    const name = el('span', { className: 'n' }, i.name, i.weight && !i.kg ? el('small', { textContent: ` ${i.weight}` }) : '');
    let node;
    if (v.length > 2 && !st.items[i.id]?.price) {
      node = el('li', { className: 'pm-item' }, el('div', { className: 'pm-row' }, name),
        el('ul', { className: 'pm-sub' }, v.map((x) => el('li', { className: 'pm-row' },
          el('span', { className: 'n', textContent: x.name }), el('span', { className: 'd' }), el('span', { className: 'p', textContent: num(x.price) })))));
    } else {
      const two = v.length === 2 && !st.items[i.id]?.price;
      const price = two ? `${num(v[0].price)} / ${num(v[1].price)}` : num(i.price);
      node = el('li', { className: 'pm-item' },
        el('div', { className: 'pm-row' }, name, el('span', { className: 'd' }), el('span', { className: 'p' }, price, i.kg ? el('small', { textContent: ' /kg' }) : '')),
        two ? el('div', { className: 'pm-vn', textContent: `${v[0].name} / ${v[1].name}` }) : '',
        (st.desc || st.items[i.id]?.desc) && i.description ? el('div', { className: 'pm-desc', textContent: i.description }) : '');
    }
    node.dataset.edit = `item:${i.id}`;
    return node;
  }

  function catNode(c) {
    const o = st.cats[c.name] || {};
    let photos = st.photos && !o.noPhoto ? [...new Set(c.items.map((i) => i.image).filter(Boolean))].slice(0, 3) : [];
    if (o.image && st.photos && !o.noPhoto) photos = [o.image];
    else if (st.photos && !o.noPhoto && !photos.length && data.categoryImages[c.name]) photos = [data.categoryImages[c.name]];
    const h2 = el('h2', { textContent: o.title || c.name });
    if (o.bar) h2.style.background = o.bar;
    if (o.barInk) h2.style.color = o.barInk;
    const s = el('section', { className: `pm-cat${ALT.test(c.name) ? ' is-alt' : ''}` },
      h2,
      photos.length ? el('div', { className: `pm-photos n${photos.length}` }, photos.map((src) => el('img', { src, alt: '', decoding: 'async', onerror() { this.style.visibility = 'hidden'; } }))) : '',
      el('ul', { className: 'pm-items' }, c.items.map(itemNode)));
    h2.dataset.edit = `cat:${c.name}`;
    return s;
  }

  function blockNode(b) {
    const s = el('section', { className: `pm-cat pm-block${b.alt ? ' is-alt' : ''}` },
      b.title ? el('h2', { textContent: b.title }) : '',
      b.image ? el('div', { className: 'pm-photos n1' }, el('img', { src: b.image, alt: '', decoding: 'async', onerror() { this.style.visibility = 'hidden'; } })) : '',
      b.kind === 'text' || b.text ? el('p', { className: 'pm-text', textContent: b.text }) : '',
      b.rows?.length ? el('ul', { className: 'pm-items' }, b.rows.map((r) => el('li', { className: 'pm-item' },
        el('div', { className: 'pm-row' }, el('span', { className: 'n', textContent: r.name }), el('span', { className: 'd' }), el('span', { className: 'p', textContent: /^\d[\d\s]*$/.test(r.price) ? num(Number(r.price.replace(/\s/g, ''))) : r.price }))))) : '');
    s.dataset.edit = `block:${b.id}`;
    return s;
  }

  function sheet(group, { page, pages, table, scale }) {
    const P = PAPERS[st.paper];
    const r = data.restaurant;
    const showQr = st.qr !== 'none';
    const c = colors();
    const L = look();
    const vars = [
      `--w:${P.w}mm`, `--h:${P.h}mm`, `--cols:${st.cols || P.cols}`, `--fs:${scale / 100}`,
      `--pm-bg:${c.bg}`, `--pm-ink:${c.ink}`, `--pm-muted:${c.muted}`, `--pm-bar:${c.bar}`, `--pm-bar-ink:${c.barInk}`, `--pm-bar2:${c.bar2}`, `--pm-bar2-ink:${c.bar2Ink}`,
      `--pm-line:${c.line}`, `--pm-line2:${c.line2}`, `--pm-dots:${c.dots}`, `--pm-title:${c.title}`,
      `--pm-tf:'${L.titleFont}'`, `--pm-bf:'${L.bodyFont}'`, `--pm-r:${L.radius}mm`, `--pm-bgop:${st.bgOpacity}`,
    ].join(';');
    const head = el('header', { className: 'pm-head' },
      el('img', { className: 'pm-logo', src: r.logo || '/logo.jpg', alt: '', onerror() { this.remove(); } }),
      el('div', { className: 'pm-title' }, el('h1', { textContent: T('title') }), T('subtitle') ? el('p', { textContent: T('subtitle') }) : ''),
      el('div', { className: 'pm-note' },
        T('note') ? el('span', { textContent: T('note') }) : '',
        data.servicePct ? el('span', { textContent: `Xizmat haqi ${String(data.servicePct).replace('.', ',')}%` }) : '',
        pages > 1 ? el('span', { textContent: `${page}/${pages}` }) : ''));
    head.dataset.edit = 'texts';
    const foot = el('footer', { className: 'pm-foot' },
      showQr ? el('div', { className: 'pm-qr' }, qrSvg(qrFor(table), { label: 'Buyurtma QR kodi', margin: 1 })) : '',
      el('div', { className: 'pm-cta' }, showQr ? [
        el('b', { textContent: table ? `${table.label} · ${T('cta').toLowerCase()}` : T('cta') }),
        T('ctaSub') ? el('span', { textContent: T('ctaSub') }) : '',
      ] : [el('b', { textContent: T('ctaNoQr') })], T('footer') ? el('span', { className: 'pm-extra', textContent: T('footer') }) : ''),
      el('div', { className: 'pm-contact' },
        r.phone ? el('b', { textContent: r.phone }) : '',
        r.address ? el('span', { textContent: r.address }) : '',
        r.instagram ? el('span', { textContent: `Instagram: ${r.instagram.replace(/^https?:\/\/(www\.)?instagram\.com\//, '@').replace(/\/$/, '')}` }) : ''));
    foot.dataset.edit = 'texts';
    return el('article', { className: `pm-sheet fr-${L.frame} al-${L.align}`, style: vars },
      st.bgImage ? el('img', { className: 'pm-bgimg', src: st.bgImage, alt: '', onerror() { this.remove(); } }) : '',
      head,
      el('div', { className: 'pm-cols' }, group.map((x) => (x.kind === 'cat' ? catNode(x) : blockNode(x.block)))),
      foot);
  }

  // Bo'limlarni k varaqqa teng bo'lish (tartib saqlanadi)
  const weight = (x) => (x.kind === 'cat' ? x.items.length + 3 + (st.photos ? 2 : 0) : (x.block.rows?.length || 0) + Math.ceil((x.block.text?.length || 0) / 60) + 2 + (x.block.image ? 3 : 0));
  function split(list, k) {
    if (k === 1) return [list];
    const total = list.reduce((s, c) => s + weight(c), 0);
    const out = [];
    let cur = [];
    let acc = 0;
    for (const c of list) {
      const target = (total / k) * (out.length + 1);
      if (cur.length && out.length < k - 1 && acc + weight(c) / 2 > target) {
        out.push(cur);
        cur = [];
      }
      cur.push(c);
      acc += weight(c);
    }
    out.push(cur);
    return out;
  }

  const overflow = (sh) => {
    const c = sh.querySelector('.pm-cols');
    return c.scrollWidth > c.clientWidth + 2 || c.scrollHeight > c.clientHeight + 2;
  };
  const setScale = (sheets, v) => sheets.forEach((s) => s.style.setProperty('--fs', v / 100));

  // Eng katta sig'adigan shrift: 1 varaqdan boshlab, sig'masa 2, 3… varaq
  let plan = null;
  function layout() {
    const list = sections();
    if (!list.length) return { groups: [], scale: 100, ok: true };
    const max = Number(st.size);
    const MIN = 60;
    for (let k = 1; k <= 4; k++) {
      const groups = split(list, k);
      const sheets = groups.map((g, i) => sheet(g, { page: i + 1, pages: k, scale: max }));
      preview.replaceChildren(...sheets.map(frame));
      const fits = (v) => {
        setScale(sheets, v);
        return sheets.every((s) => !overflow(s));
      };
      if (fits(max)) return { groups, scale: max, ok: true };
      if (!fits(MIN)) continue;
      let lo = MIN;
      let hi = max;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      return { groups, scale: lo, ok: true };
    }
    return { groups: split(list, 4), scale: MIN, ok: false };
  }

  const frame = (s) => el('div', { className: 'pm-frame' }, s);

  function zoom() {
    const P = PAPERS[st.paper];
    const avail = Math.max(280, preview.clientWidth || root.clientWidth || 900);
    const z = Math.min(1, avail / (P.w * 3.7795));
    preview.style.setProperty('--z', z.toFixed(4));
    preview.style.setProperty('--fw', `${P.w}mm`);
    preview.style.setProperty('--fh', `${P.h - 1}mm`);
  }

  let paintTimer = 0;
  function paint({ persist = true } = {}) {
    if (persist) save();
    plan = layout();
    const firstTable = st.qr.startsWith('t:') ? tables().find((t) => `t:${t.id}` === st.qr) : st.qr === 'all' ? tables()[0] : null;
    const pages = plan.groups.length;
    preview.replaceChildren(...plan.groups.map((g, i) => frame(sheet(g, { page: i + 1, pages, table: firstTable, scale: plan.scale }))));
    zoom();
    const nItems = plan.groups.flat().reduce((s, c) => s + (c.items?.length || 0), 0);
    const copies = st.qr === 'all' ? tables().length : 1;
    info.textContent = !pages
      ? 'Menyu bo‘sh — bo‘limlarni yoqing yoki menyuni yangilang.'
      : `${nItems} ta taom · ${pages} varaq${copies > 1 ? ` × ${copies} stol = ${pages * copies} sahifa` : ''} · shrift ${plan.scale}%${plan.ok ? '' : ' — sig‘madi, bo‘limlarni kamaytiring yoki A3 tanlang'} · o‘zgartirish uchun varaqdagi bo‘lim yoki taomni bosing`;
    info.classList.toggle('is-warn', !plan.ok);
  }
  // tez-tez o'zgaradigan maydonlar (matn, rang) — ko'rinish biroz kutib yangilanadi
  const repaint = () => {
    clearTimeout(paintTimer);
    paintTimer = setTimeout(() => paint(), 160);
  };

  /* ───────── chop etish ───────── */
  const pageStyle = el('style', { id: 'pm-page-style' });
  const setPageSize = () => {
    const P = PAPERS[st.paper];
    pageStyle.textContent = `@page { size: ${P.w}mm ${P.h}mm; margin: 0; }`;
    if (!pageStyle.isConnected) document.head.append(pageStyle);
  };
  const onBefore = () => root.isConnected && setPageSize();
  const onAfter = () => {
    pageStyle.remove();
    printArea.replaceChildren();
    document.body.classList.remove('pm-printing');
  };
  window.addEventListener('beforeprint', onBefore);
  window.addEventListener('afterprint', onAfter);

  async function doPrint() {
    if (!plan?.groups.length) return toast('Chop etadigan narsa yo‘q.', 'error');
    await saveNow();
    if (st.qr === 'all' && tables().length > 1) {
      const pages = plan.groups.length;
      printArea.replaceChildren(...tables().slice(1).flatMap((t) => plan.groups.map((g, i) => sheet(g, { page: i + 1, pages, table: t, scale: plan.scale }))));
    }
    document.body.classList.add('pm-printing');
    const imgs = [...root.querySelectorAll('.pm-sheet img')];
    await Promise.race([
      Promise.all([document.fonts?.ready, ...imgs.map((i) => (i.complete ? null : new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); })))]),
      new Promise((r) => setTimeout(r, 8000)),
    ]);
    setPageSize();
    window.print();
  }

  /* ───────── tahrirlash oynasi (bo'lim / taom / blok) ───────── */
  function editDialog(title, fields, onSave, extra = []) {
    const dlg = el('dialog', { className: 'edit-dialog pm-edit' });
    const ok = btn('Saqlash', () => {
      onSave();
      dlg.close();
      paint();
    });
    dlg.append(el('h2', { textContent: title }), ...fields.map((f) => f.node || f),
      el('div', { className: 'row dialog-actions' }, ok, ...extra.map(([label, fn, kind]) => btn(label, () => {
        if (fn() !== false) {
          dlg.close();
          paint();
        }
      }, kind)), btn('Bekor', () => dlg.close(), 'btn-ghost')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    return dlg;
  }
  const colorField = (label, value, fallback) => {
    const input = el('input', { type: 'color', value: value || fallback });
    let touched = Boolean(value);
    input.addEventListener('input', () => { touched = true; });
    const reset = btn('Asl rangi', () => {
      touched = false;
      input.value = fallback;
    }, 'btn-text btn-small');
    return { node: el('div', { className: 'field pm-colorfield' }, el('label', { textContent: label }), el('div', { className: 'row' }, input, reset)), get: () => (touched ? input.value : '') };
  };

  function editCat(name) {
    const o = st.cats[name] || {};
    const c = colors();
    const alt = ALT.test(name);
    const t = textField({ label: 'Bo‘lim nomi (menyuda)', value: o.title || '', placeholder: name, maxlength: 60 });
    const bar = colorField('Sarlavha foni', o.bar, alt ? c.bar2 : c.bar);
    const ink = colorField('Sarlavha matni', o.barInk, alt ? c.bar2Ink : c.barInk);
    const img = imageField({ label: 'Bo‘lim rasmi (ixtiyoriy — taom rasmlari o‘rniga)', value: o.image || '' });
    const noPhoto = toggleField({ label: 'Bu bo‘limda rasm ko‘rsatilmasin', checked: Boolean(o.noPhoto) });
    editDialog(`Bo‘lim: ${name}`, [t, el('div', { className: 'grid-2' }, bar.node, ink.node), img, noPhoto], () => {
      st.cats[name] = { title: t.get(), bar: bar.get(), barInk: ink.get(), image: img.get(), noPhoto: noPhoto.get() };
    }, [['Menyudan yashirish', () => {
      st.off.add(name);
      paintCats();
    }, 'btn-ghost']]);
  }

  function editItem(id) {
    const i = data.items.find((x) => x.id === id);
    if (!i) return;
    const o = st.items[id] || {};
    const n = textField({ label: 'Nomi (faqat bosma menyuda)', value: o.name || '', placeholder: i.name, maxlength: 80 });
    const p = textField({ label: 'Narxi (bo‘sh — menyudagi narx)', value: o.price ?? '', placeholder: num(i.price), maxlength: 12, inputmode: 'numeric' });
    const ds = textField({ label: 'Tarkibi / izoh (shu taom uchun chiqadi)', value: o.desc || '', placeholder: i.description || 'masalan: mol go‘shti, sabzi, guruch', maxlength: 200, rows: 2 });
    editDialog(`Taom: ${i.name}`, [n, p, ds, el('p', { className: 'muted small', textContent: 'Bu o‘zgarish faqat chop etiladigan menyuga tegishli. Kassadagi narx “Menyu tahriri”da o‘zgaradi.' })], () => {
      const price = p.get().replace(/\s/g, '');
      st.items[id] = { name: n.get(), price: /^\d+$/.test(price) ? Number(price) : null, desc: ds.get(), hidden: false };
    }, [['Yashirish', () => {
      st.items[id] = { ...(st.items[id] || {}), hidden: true };
      paintHidden();
    }, 'btn-ghost'], ...(st.items[id] ? [['Asliga qaytarish', () => {
      delete st.items[id];
      paintHidden();
    }, 'btn-text']] : [])]);
  }

  function editBlock(id) {
    const b = st.blocks.find((x) => x.id === id);
    if (!b) return;
    const t = textField({ label: 'Sarlavha', value: b.title, maxlength: 60, placeholder: 'masalan: Banket xizmati' });
    const tx = textField({ label: 'Matn', value: b.text, maxlength: 600, rows: 3, placeholder: 'masalan: To‘y va banketlarga 200 kishigacha zal. Oldindan band qiling.' });
    const rowsBox = el('div', { className: 'pm-rows' });
    let rows = (b.rows || []).map((r) => ({ ...r }));
    const paintRows = () => rowsBox.replaceChildren(...rows.map((r, i) => {
      const nm = el('input', { value: r.name, placeholder: 'Nomi', maxLength: 80, oninput() { r.name = this.value; } });
      const pr = el('input', { value: r.price, placeholder: 'Narxi yoki matn', maxLength: 30, oninput() { r.price = this.value; } });
      return el('div', { className: 'row pm-row-edit' }, nm, pr, btn('✕', () => {
        rows.splice(i, 1);
        paintRows();
      }, 'btn-text btn-small'));
    }), btn('+ Qator qo‘shish', () => {
      rows.push({ name: '', price: '' });
      paintRows();
      rowsBox.querySelectorAll('input')[rows.length * 2 - 2]?.focus();
    }, 'btn-ghost btn-small'));
    paintRows();
    const img = imageField({ label: 'Rasm (ixtiyoriy)', value: b.image || '' });
    const after = selectField({ label: 'Qayerda', value: b.after || '', options: [['', 'Menyu oxirida'], ...allCats().map((c) => [c, `“${c}” bo‘limidan keyin`])] });
    const alt = toggleField({ label: 'Ikkinchi rang (ichimliklar rangida)', checked: Boolean(b.alt) });
    editDialog('Qo‘shimcha blok', [t, tx, el('div', { className: 'field' }, el('span', { className: 'field-label', textContent: 'Ro‘yxat (nom — narx)' }), rowsBox), img, after, alt], () => {
      Object.assign(b, { title: t.get(), text: tx.get(), rows: rows.filter((r) => r.name.trim() || r.price.trim()), image: img.get(), after: after.get(), alt: alt.get() });
      paintBlocks();
    }, [['O‘chirish', () => {
      if (!confirm('Bu blok o‘chirilsinmi?')) return false;
      st.blocks = st.blocks.filter((x) => x.id !== id);
      paintBlocks();
      return true;
    }, 'btn-ghost']]);
  }

  preview.addEventListener('click', (e) => {
    const target = e.target.closest('[data-edit]');
    if (!target) return;
    const [kind, ...rest] = target.dataset.edit.split(':');
    const key = rest.join(':');
    if (kind === 'cat') editCat(key);
    else if (kind === 'item') editItem(key);
    else if (kind === 'block') editBlock(key);
    else if (kind === 'texts') {
      showTab('texts');
      panels.texts.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });

  /* ───────── boshqaruv: bo'limlar (seg tugmalar) ───────── */
  const panels = {};
  const segBtns = {};
  const TABS = [['tpl', '🎨 Tayyor dizaynlar'], ['style', 'Ranglar va shrift'], ['texts', 'Matnlar'], ['cats', 'Bo‘limlar va taomlar'], ['blocks', '+ Qo‘shimchalar'], ['sheet', 'Varaq va QR']];
  const seg = el('div', { className: 'seg pm-seg', role: 'tablist' });
  function showTab(k) {
    for (const [key] of TABS) {
      panels[key].hidden = key !== k;
      segBtns[key].classList.toggle('is-on', key === k);
      segBtns[key].ariaSelected = String(key === k);
    }
  }
  for (const [k, label] of TABS) {
    segBtns[k] = el('button', { type: 'button', className: 'seg-btn', role: 'tab', textContent: label, onclick: () => showTab(k) });
    seg.append(segBtns[k]);
  }

  /* 1) tayyor dizaynlar + internet + AI */
  const gallery = el('div', { className: 'pm-gallery' });
  function paintGallery() {
    gallery.replaceChildren(...TEMPLATES.map((t) => el('button', {
      type: 'button', className: `pm-tpl${t.key === st.template ? ' is-on' : ''}`, ariaPressed: String(t.key === st.template),
      style: `--b:${t.colors.bg};--i:${t.colors.ink};--a:${t.colors.bar};--ai:${t.colors.barInk};--a2:${t.colors.bar2};--t:${t.colors.title}`,
      onclick: () => {
        st.template = t.key;
        st.colors = {};
        st.fonts = { title: '', body: '' };
        st.frame = '';
        st.align = '';
        st.radius = null;
        paintGallery();
        paintStyle();
        paint();
      },
    },
    el('span', { className: 'pm-tpl-face' },
      el('b', { textContent: 'MENYU', style: `font-family:'${t.fonts[0]}'` }),
      el('i', { textContent: 'Milliy taomlar' }), el('i', { className: 'alt', textContent: 'Ichimliklar' }),
      el('small', { textContent: 'Osh ........ 45 000', style: `font-family:'${t.fonts[1]}'` })),
    el('span', { className: 'pm-tpl-name', textContent: t.name }))));
  }
  const fromImg = el('input', { type: 'file', accept: 'image/*', className: 'visually-hidden' });
  const fromImgBtn = btn('🖼 Namuna rasmidan ranglarni olish', () => fromImg.click(), 'btn-ghost');
  fromImg.addEventListener('change', async () => {
    const f = fromImg.files[0];
    fromImg.value = '';
    if (!f) return;
    try {
      st.colors = await paletteFromImage(f);
      paintStyle();
      paint();
      toast('Ranglar rasmdan olindi. “Ranglar va shrift”da xohlaganini o‘zgartiring.');
    } catch (e) {
      toast(e.message, 'error');
    }
  });
  const aiIn = el('input', { type: 'text', maxLength: 300, placeholder: 'masalan: qora-oltin, hashamatli; yoki: yashil, eko, yengil', className: 'pm-ai-in' });
  const aiBtn = btn('✨ AI dizayn qilsin', (e) => busy(e.currentTarget, 'AI o‘ylayapti…', async () => {
    try {
      const r = await api('/menu/design/ai', { method: 'POST', body: { prompt: aiIn.value } });
      st.colors = r.colors;
      if (r.fonts?.title || r.fonts?.body) st.fonts = { title: r.fonts.title || '', body: r.fonts.body || '' };
      if (r.frame) st.frame = r.frame;
      if (r.align) st.align = r.align;
      paintStyle();
      paint();
      toast('AI dizayni qo‘llandi.');
    } catch (err) {
      toast(err.message, 'error');
    }
  }));
  const web = (label, href) => el('a', { className: 'btn btn-ghost btn-small', href, target: '_blank', rel: 'noopener', textContent: label });
  panels.tpl = el('div', { className: 'pm-panel' },
    gallery,
    el('h3', { className: 'pm-h3', textContent: 'Internetdan dizayn' }),
    el('p', { className: 'muted small', textContent: 'Yoqqan menyu rasmini internetdan toping va saqlab oling → “Namuna rasmidan ranglarni olish” → ranglari menyungizga o‘tadi. Rasmning o‘zini fon qilish ham mumkin (“Ranglar va shrift” → Fon rasmi).' }),
    el('div', { className: 'row wrap' },
      web('Pinterest: restoran menyu', 'https://www.pinterest.com/search/pins/?q=restaurant%20menu%20design'),
      web('Canva: menyu shablonlari', 'https://www.canva.com/menus/templates/'),
      web('Freepik: menyu dizayni', 'https://www.freepik.com/search?format=search&query=restaurant%20menu'),
      web('Behance: menyu', 'https://www.behance.net/search/projects/restaurant%20menu'),
      fromImgBtn, fromImg),
    el('h3', { className: 'pm-h3', textContent: 'AI bilan' }),
    el('div', { className: 'row' }, aiIn, aiBtn));

  /* 2) ranglar, shrift, ramka, fon */
  const styleBox = el('div');
  const bgImg = imageField({ label: 'Fon rasmi (naqsh, tekstura yoki internetdan olingan dizayn)', value: st.bgImage });
  bgImg.node.addEventListener('input', () => {
    st.bgImage = bgImg.get();
    repaint();
  });
  function paintStyle() {
    const c = colors();
    const L = look();
    const t = tpl();
    const grid = el('div', { className: 'pm-colors' }, COLOR_LABELS.map(([k, label]) => {
      const input = el('input', { type: 'color', value: c[k], dataset: { k } });
      input.addEventListener('input', () => {
        st.colors[k] = input.value;
        // fon o'zgarib, matn ko'rinmay qolsa — matn rangi o'zi to'g'rilanadi (chop etilganda o'qilsin)
        if (k === 'bg') {
          const cur = colors();
          if (contrast(input.value, cur.ink) < 3.5) {
            st.colors.ink = inkOn(input.value) === '#ffffff' ? '#f7f2ea' : '#1b1712';
            st.colors.muted = mix(st.colors.ink, input.value, 0.42);
            st.colors.line2 = mix(input.value, st.colors.ink, 0.12);
            st.colors.dots = mix(input.value, st.colors.ink, 0.35);
            if (contrast(input.value, cur.title) < 2.5) st.colors.title = st.colors.ink;
            const now = colors();
            for (const x of grid.querySelectorAll('input[data-k]')) if (x !== input) x.value = now[x.dataset.k];
          }
        }
        repaint();
      });
      return el('label', { className: 'pm-color' }, input, el('span', { textContent: label }));
    }));
    const fontSel = (label, key, def) => {
      const f = selectField({ label, value: st.fonts[key] || '', options: [['', `${def} (dizayndagi)`], ...FONTS.map((x) => [x, x])] });
      f.input.addEventListener('change', () => {
        st.fonts[key] = f.get();
        paint();
      });
      for (const o of f.input.options) if (o.value) o.style.fontFamily = `'${o.value}'`;
      return f.node;
    };
    const frameSel = selectField({ label: 'Ramka', value: st.frame || '', options: [['', `${FRAMES.find(([k]) => k === t.frame)[1]} (dizayndagi)`], ...FRAMES] });
    frameSel.input.addEventListener('change', () => {
      st.frame = frameSel.get();
      paint();
    });
    const alignSel = selectField({ label: 'Sarlavha', value: st.align || '', options: [['', `${t.align === 'center' ? 'O‘rtada' : 'Chapda'} (dizayndagi)`], ['left', 'Chapda'], ['center', 'O‘rtada']] });
    alignSel.input.addEventListener('change', () => {
      st.align = alignSel.get();
      paint();
    });
    const colsSel = selectField({ label: 'Ustunlar', value: String(st.cols || ''), options: [['', `Avtomatik (${PAPERS[st.paper].cols})`], ...[1, 2, 3, 4, 5, 6].map((n) => [String(n), `${n} ustun`])] });
    colsSel.input.addEventListener('change', () => {
      st.cols = colsSel.get() ? Number(colsSel.get()) : null;
      paint();
    });
    const rad = el('input', { type: 'range', min: 0, max: 6, step: 0.2, value: L.radius });
    rad.addEventListener('input', () => {
      st.radius = Number(rad.value);
      repaint();
    });
    const op = el('input', { type: 'range', min: 0.03, max: 1, step: 0.01, value: st.bgOpacity });
    op.addEventListener('input', () => {
      st.bgOpacity = Number(op.value);
      repaint();
    });
    styleBox.replaceChildren(
      el('h3', { className: 'pm-h3', textContent: 'Ranglar' }), grid,
      el('div', { className: 'row' }, btn('Ranglarni dizayndagidek qaytarish', () => {
        st.colors = {};
        paintStyle();
        paint();
      }, 'btn-text btn-small')),
      el('h3', { className: 'pm-h3', textContent: 'Shrift va ko‘rinish' }),
      el('div', { className: 'grid-3' }, fontSel('Sarlavha shrifti', 'title', t.fonts[0]), fontSel('Matn shrifti', 'body', t.fonts[1]), frameSel.node, alignSel.node, colsSel.node,
        el('div', { className: 'field' }, el('span', { className: 'field-label', textContent: 'Burchak yumaloqligi' }), rad)),
      el('h3', { className: 'pm-h3', textContent: 'Fon rasmi' }), bgImg.node,
      el('div', { className: 'field' }, el('span', { className: 'field-label', textContent: 'Fon rasmi ko‘rinishi (shaffoflik)' }), op));
  }
  panels.style = el('div', { className: 'pm-panel', hidden: true }, styleBox);

  /* 3) matnlar */
  const textDefs = [
    ['title', 'Sarlavha (restoran nomi)', 60, data.restaurant.name],
    ['subtitle', 'Kichik yozuv', 90, data.restaurant.tagline || 'Milliy taomlar · Toshkent'],
    ['note', 'Burchakdagi yozuv', 40, DEF_TEXTS.note],
    ['cta', 'QR yonidagi katta yozuv', 70, DEF_TEXTS.cta],
    ['ctaSub', 'QR yonidagi kichik yozuv', 120, DEF_TEXTS.ctaSub],
    ['ctaNoQr', 'QR bo‘lmasa — yozuv', 60, DEF_TEXTS.ctaNoQr],
    ['footer', 'Qo‘shimcha qator (pastda): Wi-Fi, aksiya…', 120, 'masalan: Wi-Fi: Oqtosh_Guest · parol: 12345678'],
  ];
  panels.texts = el('div', { className: 'pm-panel', hidden: true },
    el('p', { className: 'muted small', textContent: 'Bo‘sh qoldirilgan maydon — asl yozuv. Varaqdagi sarlavha yoki pastki qismni bosganda ham shu yer ochiladi.' }),
    el('div', { className: 'grid-2' }, textDefs.map(([k, label, max, ph]) => {
      const f = textField({ label, value: st.texts[k] ?? '', maxlength: max, placeholder: ph });
      f.input.addEventListener('input', () => {
        st.texts[k] = f.input.value;
        repaint();
      });
      return f.node;
    })));

  /* 4) bo'limlar va taomlar */
  const catBox = el('div', { className: 'pm-catlist' });
  const hiddenBox = el('div', { className: 'pm-hidden' });
  function paintCats() {
    const list = allCats();
    catBox.replaceChildren(...list.map((c, idx) => {
      const n = data.items.filter((i) => i.category === c).length;
      const box = el('input', { type: 'checkbox', checked: !st.off.has(c), ariaLabel: `${c} — menyuda` });
      box.addEventListener('change', () => {
        if (box.checked) st.off.delete(c);
        else st.off.add(c);
        paint();
      });
      const move = (d) => {
        const order = allCats();
        const j = idx + d;
        if (j < 0 || j >= order.length) return;
        [order[idx], order[j]] = [order[j], order[idx]];
        st.order = order;
        paintCats();
        paint();
      };
      const o = st.cats[c];
      return el('div', { className: 'pm-catrow' },
        el('label', { className: 'pm-chip' }, box, el('span', { textContent: `${o?.title || c} · ${n}` })),
        el('span', { className: 'pm-catrow-act' },
          btn('↑', () => move(-1), 'btn-text btn-small'), btn('↓', () => move(1), 'btn-text btn-small'),
          btn('✎ O‘zgartirish', () => editCat(c), 'btn-ghost btn-small')));
    }));
  }
  function paintHidden() {
    const hid = Object.entries(st.items).filter(([, v]) => v.hidden).map(([id]) => data.items.find((i) => i.id === id)).filter(Boolean);
    hiddenBox.replaceChildren(...(hid.length ? [el('h3', { className: 'pm-h3', textContent: `Yashirilgan taomlar (${hid.length})` }),
      el('div', { className: 'row wrap' }, hid.map((i) => btn(`↺ ${i.name}`, () => {
        st.items[i.id] = { ...st.items[i.id], hidden: false };
        paintHidden();
        paint();
      }, 'btn-ghost btn-small')))] : []));
  }
  const photos = toggleField({ label: 'Taom rasmlari', checked: st.photos });
  const stopped = toggleField({ label: 'Stopdagi taomlar ham', checked: st.stopped });
  const desc = toggleField({ label: 'Taom tarkibi (izoh)', checked: st.desc });
  for (const [f, k] of [[photos, 'photos'], [stopped, 'stopped'], [desc, 'desc']]) f.input.addEventListener('change', () => {
    st[k] = f.get();
    paint();
  });
  panels.cats = el('div', { className: 'pm-panel', hidden: true },
    el('div', { className: 'row wrap pm-toggles' }, photos.node, stopped.node, desc.node),
    el('p', { className: 'muted small', textContent: 'Belgisini olib tashlang — bo‘lim chiqmaydi. ↑↓ — tartib. Taomni o‘zgartirish yoki yashirish uchun pastdagi varaqda o‘sha taomni bosing.' }),
    catBox, hiddenBox);

  /* 5) qo'shimcha bloklar */
  const blockBox = el('div', { className: 'pm-blocks' });
  function addBlock(kind) {
    const b = kind === 'text'
      ? { id: uid(), kind: 'text', title: 'Banket va to‘ylar', text: 'Zalimizda 200 kishigacha to‘y va banket. Oldindan band qiling.', rows: [], image: '', after: '', alt: false }
      : { id: uid(), kind: 'list', title: 'Qo‘shimchalar', text: '', rows: [{ name: 'Non', price: '5000' }, { name: 'Choy (choynak)', price: '8000' }], image: '', after: '', alt: false };
    st.blocks.push(b);
    paintBlocks();
    paint();
    editBlock(b.id);
  }
  function paintBlocks() {
    blockBox.replaceChildren(...(st.blocks.length ? st.blocks.map((b, i) => el('div', { className: 'pm-catrow' },
      el('label', { className: 'pm-chip' },
        el('input', { type: 'checkbox', checked: !b.hidden, ariaLabel: `${b.title || 'Blok'} — ko‘rsatish`, onchange() { b.hidden = !this.checked; paint(); } }),
        el('span', { textContent: `${b.kind === 'text' ? '📝' : '📋'} ${b.title || '(sarlavhasiz)'} · ${b.after ? `“${b.after}”dan keyin` : 'oxirida'}` })),
      el('span', { className: 'pm-catrow-act' },
        btn('↑', () => {
          if (i > 0) [st.blocks[i - 1], st.blocks[i]] = [st.blocks[i], st.blocks[i - 1]];
          paintBlocks();
          paint();
        }, 'btn-text btn-small'),
        btn('✎ O‘zgartirish', () => editBlock(b.id), 'btn-ghost btn-small'),
        btn('✕', () => {
          if (!confirm('Bu blok o‘chirilsinmi?')) return;
          st.blocks.splice(i, 1);
          paintBlocks();
          paint();
        }, 'btn-text btn-small')))) : [el('p', { className: 'muted', textContent: 'Hali qo‘shimcha blok yo‘q.' })]));
  }
  panels.blocks = el('div', { className: 'pm-panel', hidden: true },
    el('p', { className: 'muted small', textContent: 'Menyuga istagancha qo‘shimcha qo‘shing: ro‘yxat (nom — narx: qo‘shimcha garnirlar, banket narxlari), matn (Wi-Fi, aksiya, ish vaqti) yoki rasm. Har birini istalgan bo‘limdan keyin qo‘yish mumkin.' }),
    el('div', { className: 'row' }, btn('+ Ro‘yxat (nom — narx)', () => addBlock('list')), btn('+ Matn / rasm', () => addBlock('text'), 'btn-ghost')),
    blockBox);

  /* 6) varaq va QR */
  const paper = selectField({ label: 'Qog‘oz', value: st.paper, options: Object.entries(PAPERS).map(([k, p]) => [k, p.label]) });
  const size = selectField({ label: 'Shrift o‘lchami', value: st.size, options: SIZES });
  const qrOpts = [['common', 'QR: umumiy (mijoz stolni tanlaydi)'], ['all', `QR: har stolga alohida (${tables().length} ta)`], ['none', 'QR kodsiz'],
    ...tables().map((t) => [`t:${t.id}`, `QR: faqat ${t.label}`])];
  const qr = selectField({ label: 'Buyurtma QR kodi', value: qrOpts.some(([k]) => k === st.qr) ? st.qr : 'common', options: qrOpts });
  st.qr = qr.get();
  for (const [f, k] of [[paper, 'paper'], [size, 'size'], [qr, 'qr']]) f.input.addEventListener('change', () => {
    st[k] = f.get();
    if (k === 'paper') paintStyle();
    paint();
  });
  panels.sheet = el('div', { className: 'pm-panel', hidden: true },
    el('div', { className: 'grid-3' }, paper.node, size.node, qr.node),
    el('p', { className: 'muted small', textContent: 'Chop etish oynasida printerni tanlang yoki “PDF sifatida saqlash” → faylni bosmaxonaga berasiz. Laminatsiya qilinsa, uzoq xizmat qiladi. “Fon rasmlari”/“Background graphics” belgisi yoqilgan bo‘lsin.' }));

  const refresh = btn('Menyuni yangilash', (e) => busy(e.currentTarget, 'Yangilanmoqda…', async () => {
    try {
      const r = await api('/menu/refresh', { method: 'POST', body: {} });
      data = await api('/menu/print');
      paintCats();
      paint({ persist: false });
      toast(r.posError ? `Mison: ${r.posError}` : `${r.count} ta taom yangilandi.`, r.posError ? 'error' : 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  }), 'btn-ghost');
  const print = btn('🖨 Chop etish / PDF', doPrint);

  let rz = 0;
  const onResize = () => {
    if (!root.isConnected) return window.removeEventListener('resize', onResize);
    cancelAnimationFrame(rz);
    rz = requestAnimationFrame(zoom);
  };
  window.addEventListener('resize', onResize);

  root.append(
    pageHead('Menyu dizayni', 'Stolga qo‘yiladigan bosma menyu: tayyor dizaynlar, ranglar, shriftlar, matnlar, istagancha qo‘shimcha. Taom va narxlar menyudan o‘zi olinadi — narx o‘zgarsa, shu yerga kirib qayta chop etasiz.', saveState, refresh, print),
    card('', '', seg, panels.tpl, panels.style, panels.texts, panels.cats, panels.blocks, panels.sheet),
    info,
    preview,
    printArea);
  paintGallery();
  paintStyle();
  paintCats();
  paintHidden();
  paintBlocks();
  showTab('tpl');
  const attached = () => new Promise((r) => {
    const t = () => (root.isConnected ? r() : requestAnimationFrame(t));
    t();
  });
  attached().then(() => {
    paint({ persist: false });
    document.fonts?.ready.then(() => root.isConnected && paint({ persist: false }));
  });
  if (data.posError) toast(`Mison: ${data.posError} — oxirgi saqlangan menyu ko‘rsatildi.`, 'error');
}
