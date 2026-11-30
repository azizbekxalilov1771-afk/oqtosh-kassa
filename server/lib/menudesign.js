import { AppError } from './env.js';
import { readSetting, writeSetting } from './settings.js';
import { getConfig } from './config.js';
import { groqChat } from './assistant.js';

// "Menyu dizayni" (stolga qo'yiladigan bosma menyu) — admin paneldagi alohida bo'lim. Hamma sozlama serverda
// saqlanadi (avval brauzerda edi — boshqa kompyuterda yo'qolardi): dizayn, ranglar, shriftlar, fon rasmi, matnlar,
// bo'limlar tartibi/nomi/rangi, taom nomi/narxi (faqat bosma menyuda), istagancha qo'shimcha bloklar.
// settings/print_menu_design — bitta hujjat. Taomlarning o'zi (menyu, narx) bu yerda o'zgarmaydi.

const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const COLOR = /^#[0-9a-f]{6}$/i;
const color = (v) => (COLOR.test(String(v || '')) ? String(v).toLowerCase() : '');
const url = (v) => (/^(https:\/\/|\/(?!\/))[^\s"'<>]{1,600}$/i.test(String(v || '')) ? String(v) : '');
const pick = (v, list, def) => (list.includes(v) ? v : def);
const num = (v, min, max, def) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.min(max, Math.max(min, Number(v))) : def);

export const COLOR_KEYS = ['bg', 'ink', 'muted', 'bar', 'barInk', 'bar2', 'bar2Ink', 'line', 'line2', 'dots', 'title'];
export const FONTS = ['Oswald', 'Playfair Display', 'Montserrat', 'Lobster', 'Cormorant Garamond', 'Russo One', 'Comfortaa', 'PT Serif', 'Golos Text', 'Rubik', 'Pacifico', 'Merriweather', 'Marck Script', 'Unbounded'];
const PAPERS = ['a4l', 'a4p', 'a3l'];
const FRAMES = ['none', 'line', 'double', 'corners'];
const TEXT_KEYS = { title: 60, subtitle: 90, note: 40, cta: 70, ctaSub: 120, ctaNoQr: 60, footer: 120 };

export function normalizeDesign(d = {}) {
  const colors = {};
  for (const k of COLOR_KEYS) if (color(d.colors?.[k])) colors[k] = color(d.colors[k]);
  const texts = {};
  for (const [k, n] of Object.entries(TEXT_KEYS)) if (d.texts?.[k] !== undefined && d.texts?.[k] !== null) texts[k] = str(d.texts[k], n);
  const cats = {};
  for (const [name, c] of Object.entries(d.cats || {}).slice(0, 200)) {
    const v = { title: str(c?.title, 60), bar: color(c?.bar), barInk: color(c?.barInk), image: url(c?.image), noPhoto: Boolean(c?.noPhoto) };
    if (v.title || v.bar || v.barInk || v.image || v.noPhoto) cats[str(name, 80)] = v;
  }
  const items = {};
  for (const [id, it] of Object.entries(d.items || {}).slice(0, 2000)) {
    if (!/^[\w:.-]{1,80}$/.test(id)) continue;
    const price = it?.price === '' || it?.price === null || it?.price === undefined ? null : Math.round(num(it.price, 0, 1e9, 0));
    const v = { name: str(it?.name, 80), price, desc: str(it?.desc, 200), hidden: Boolean(it?.hidden) };
    if (v.name || v.price !== null || v.desc || v.hidden) items[id] = v;
  }
  const blocks = (Array.isArray(d.blocks) ? d.blocks : []).slice(0, 60).map((b, i) => ({
    id: /^[\w-]{1,30}$/.test(String(b?.id || '')) ? b.id : `b${Date.now().toString(36)}${i}`,
    kind: pick(b?.kind, ['list', 'text'], 'list'),
    title: str(b?.title, 60),
    text: str(b?.text, 600),
    rows: (Array.isArray(b?.rows) ? b.rows : []).slice(0, 40).map((r) => ({ name: str(r?.name, 80), price: str(r?.price, 30) })).filter((r) => r.name || r.price),
    image: url(b?.image),
    after: str(b?.after, 80), // shu bo'limdan keyin; bo'sh — oxirida
    alt: Boolean(b?.alt),
    hidden: Boolean(b?.hidden),
  }));
  return {
    v: 1,
    template: str(d.template, 30) || 'yorqin',
    paper: pick(d.paper, PAPERS, 'a4l'),
    size: String(num(d.size, 60, 150, 150)),
    qr: /^(common|all|none|t:[\w-]{1,40})$/.test(String(d.qr || '')) ? d.qr : 'common',
    photos: d.photos !== false,
    stopped: d.stopped !== false,
    desc: Boolean(d.desc),
    colors,
    fonts: { title: pick(d.fonts?.title, FONTS, ''), body: pick(d.fonts?.body, FONTS, '') },
    bgImage: url(d.bgImage),
    bgOpacity: num(d.bgOpacity, 0.03, 1, 0.18),
    frame: pick(d.frame, FRAMES, ''),
    align: pick(d.align, ['left', 'center', ''], ''),
    radius: d.radius === '' || d.radius === undefined || d.radius === null ? null : num(d.radius, 0, 6, 2.2),
    cols: d.cols === '' || d.cols === undefined || d.cols === null ? null : Math.round(num(d.cols, 1, 6, 4)),
    texts,
    off: [...new Set((Array.isArray(d.off) ? d.off : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 200),
    order: [...new Set((Array.isArray(d.order) ? d.order : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 200),
    cats,
    items,
    blocks,
    updatedAt: new Date().toISOString(),
  };
}

export async function getMenuDesign() {
  const d = await readSetting('print_menu_design', {});
  return d && d.v ? d : null; // null — hali saqlanmagan (brauzerdagi eski sozlama ko'chiriladi)
}

export async function saveMenuDesign(body) {
  const d = normalizeDesign(body || {});
  if (JSON.stringify(d).length > 180_000) throw new AppError(400, 'Dizayn juda katta — qo‘shimcha bloklarni kamaytiring.');
  return writeSetting('print_menu_design', d);
}

// AI: "qizil-oltin, milliy uslub" kabi tavsifdan ranglar va shriftlar (faqat tekshirilgan qiymatlar qaytadi)
export async function aiDesign(prompt) {
  const p = str(prompt, 300);
  if (p.length < 3) throw new AppError(400, 'Qanday dizayn kerakligini yozing: masalan, “qora-oltin, hashamatli”.');
  const cfg = await getConfig();
  if (!cfg.groqApiKey) throw new AppError(503, 'AI ulanmagan (Kalitlar → Groq). Tayyor dizaynlardan yoki rasmdan rang olishdan foydalaning.');
  const sys = `Sen restoran bosma menyusi uchun dizayner (rang va shrift tanlovchi)san. Foydalanuvchi tavsifiga mos rang palitrasi va shriftlarni tanla.
Faqat JSON qaytar, boshqa hech narsa yozma. Kalitlar:
{"bg":"#rrggbb" (varaq foni),"ink":"#rrggbb" (asosiy matn, bg bilan yuqori kontrast),"muted":"#rrggbb" (ikkinchi darajali matn),
"bar":"#rrggbb" (bo'lim sarlavhasi foni),"barInk":"#rrggbb" (bar ustidagi matn, kontrast),"bar2":"#rrggbb" (ichimlik/shirinlik bo'limi foni),"bar2Ink":"#rrggbb",
"line":"#rrggbb" (sarlavha/pastki chiziq),"line2":"#rrggbb" (taomlar orasidagi ingichka chiziq, bg ga yaqin),"dots":"#rrggbb" (nuqtali chiziq),"title":"#rrggbb" (restoran nomi rangi),
"titleFont": ${JSON.stringify(FONTS)} dan biri, "bodyFont": ${JSON.stringify(FONTS)} dan biri (o'qilishi oson),
"frame": "none"|"line"|"double"|"corners", "align": "left"|"center"}
Matn va fon kontrasti chop etilganda ham yaxshi o'qilsin.`;
  const raw = await groqChat(cfg, [{ role: 'system', content: sys }, { role: 'user', content: p }], { temperature: 0.6, maxTokens: 400, timeoutMs: 20000 });
  const m = /\{[\s\S]*\}/.exec(raw);
  let j = {};
  try {
    j = JSON.parse(m ? m[0] : raw);
  } catch {
    throw new AppError(502, 'AI tushunarsiz javob berdi — tavsifni boshqacha yozib ko‘ring.');
  }
  const colors = {};
  for (const k of COLOR_KEYS) if (color(j[k])) colors[k] = color(j[k]);
  if (Object.keys(colors).length < 6) throw new AppError(502, 'AI to‘liq palitra bermadi — yana bir bor urinib ko‘ring.');
  return { colors, fonts: { title: pick(j.titleFont, FONTS, ''), body: pick(j.bodyFont, FONTS, '') }, frame: pick(j.frame, FRAMES, ''), align: pick(j.align, ['left', 'center'], '') };
}
