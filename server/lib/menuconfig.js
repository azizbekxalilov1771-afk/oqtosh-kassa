import { AppError } from './env.js';
import { readSetting, writeSetting } from './settings.js';

// Og'irlik bo'yicha sotiladigan taomlar (masalan, jiz 1 kg = 100 000 so'm → mijoz 0,7 kg yoki "100 000 so'mlik" oladi).
// Mison'da birligi kg va og'irligi 1 bo'lgan taomlar o'zi og'irlik bo'yicha; admin panel istalganini yoqadi/o'chiradi.
// settings/menu_config: { weighted: { [taomId]: { on: bool, step, min } } }
const DEF = { step: 0.1, min: 0.1 };

export const getMenuConfig = () => readSetting('menu_config', { weighted: {} });

// "Hamma mahsulot" (ofitsiant va kassa): har taomning miqdori istagancha yoziladi — butun (2), gramm (350 g),
// kg (0,35) yoki so'm bilan (50 000 so'mlik). Chek va ekranlarda birligi ("kg") ko'rinmaydi: "0,35 x Jiz", "2 x Non".
// SUKUT BO'YICHA YOQILGAN (qtyMode yozilmagan bo'lsa); admin "Kg bilan sotiladigan" sahifasida o'chiradi.
// allKgSkip — oddiy dona qoladigan bo'limlar (faqat admin qtyMode'ni saqlagandan keyin amal qiladi).
export const allKgOn = (conf) => (conf?.qtyMode ? conf.qtyMode === 'all' : true);
export const hideUnitOn = (conf) => conf?.hideUnit !== false;
export const skipOf = (conf) => (conf?.qtyMode ? conf.allKgSkip || [] : []);

// Kilolik taomni menyudan o'zi taniydi: Mison'da birligi kg, yoki nomida "kg / кг / kilo", yoki jiz.
// Admin "Menyu (kg)" sahifasida istalganini qo'lda yoqadi/o'chiradi — o'sha ustun turadi.
const KG_NAME = /(^|[^\p{L}])(kg|кг|kilo|кило|kilogramm?|килограмм?)(?![\p{L}])|jiz|жиз|жаз/iu;
export const looksKg = (i) => Boolean(i.perKg) || KG_NAME.test(String(i.name || ''));
export function staffKgItems(items, conf) {
  const on = allKgOn(conf);
  const hide = hideUnitOn(conf);
  const skip = new Set(skipOf(conf));
  return items.map((i) => {
    if (i.byWeight) return hide ? { ...i, byWeight: { ...i.byWeight, noUnit: true } } : i;
    if (!on || skip.has(i.category || '')) return i;
    // asli dona taom: bosilganda 1, ± bilan 1 tadan; istagancha kasr (0,5) yoki so'm bilan ham
    return { ...i, byWeight: { unit: 'kg', step: 1, min: 0.01, all: true, ...(hide ? { noUnit: true } : {}) } };
  });
}

export function applyMenuConfig(items, conf) {
  const w = conf?.weighted || {};
  return items.map((i) => {
    const c = w[i.id];
    const on = c ? c.on !== false : looksKg(i);
    if (!on) {
      if (!i.byWeight) return i;
      const { byWeight, ...rest } = i;
      return rest;
    }
    return { ...i, byWeight: { unit: 'kg', step: Number(c?.step) || DEF.step, min: Number(c?.min) || DEF.min } };
  });
}

// Faqat yuborilgan qismlar o'zgaradi (masalan, faqat "hamma taom kg" tugmasi — og'irlik sozlamalari saqlanib qoladi)
export async function saveMenuConfig(body) {
  const prev = await getMenuConfig();
  let weighted = prev.weighted || {};
  if (body?.weighted !== undefined) {
    weighted = {};
    for (const [id, c] of Object.entries(body.weighted || {}).slice(0, 500)) {
      if (!/^[\w-]{1,64}$/.test(id) || !c) continue;
      const step = Number(c.step);
      const min = Number(c.min);
      if (c.on && (!(step >= 0.01 && step <= 1) || !(min >= 0.01 && min <= 5))) throw new AppError(400, 'Qadam 0,01–1 kg, eng kami 0,01–5 kg bo‘lsin.');
      weighted[id] = { on: Boolean(c.on), step: Math.round(step * 1000) / 1000 || DEF.step, min: Math.round(min * 1000) / 1000 || DEF.min };
    }
  }
  const qtyMode = body?.allKg !== undefined ? (body.allKg ? 'all' : 'off') : allKgOn(prev) ? 'all' : 'off';
  const allKgSkip = Array.isArray(body?.allKgSkip)
    ? [...new Set(body.allKgSkip.map((x) => String(x ?? '').trim().slice(0, 80)).filter(Boolean))].slice(0, 60)
    : skipOf(prev);
  const hideUnit = body?.hideUnit !== undefined ? body.hideUnit !== false : hideUnitOn(prev);
  return writeSetting('menu_config', { weighted, qtyMode, allKgMode: qtyMode, allKgSkip, hideUnit });
}

// Miqdor: oddiy taom — butun son; og'irlik bo'yicha — qadamga karrali, eng kami min, ko'pi bilan 50 kg.
// Xodim (ofitsiant, kassa) kg taomni istagancha yozadi: 0,01 kg aniqlikda, qadamga bog'lanmaydi.
export function checkQty(item, qty, { staff = false } = {}) {
  if (staff && item.byWeight) {
    const q = Math.round(qty * 1000) / 1000;
    const max = item.byWeight.all ? 999 : 50; // "hamma mahsulot" rejimida dona taom — ko'p bo'lishi mumkin (60 ta non)
    if (!(q >= 0.01) || q > max) throw new AppError(400, item.byWeight.all ? `"${item.name}": miqdorni 0,01 dan ${max} gacha yozing.` : `"${item.name}": og‘irlikni 0,01 dan 50 kg gacha yozing.`);
    return q;
  }
  if (qty > 50) throw new AppError(400, `"${item.name}": ko‘pi bilan 50.`);
  if (!item.byWeight) {
    if (!Number.isInteger(qty)) throw new AppError(400, `"${item.name}" faqat butun son bilan buyurtma qilinadi.`);
    return qty;
  }
  const { step, min } = item.byWeight;
  const q = Math.round(qty * 1000) / 1000;
  const k = q / step;
  if (q < min - 1e-9 || Math.abs(k - Math.round(k)) > 1e-6) throw new AppError(400, `"${item.name}": eng kami ${min} kg, qadam ${step} kg.`);
  return q;
}
