import { env, AppError } from './env.js';
import { invalidateLocal } from './pulse.js';
import { forgetCustomerCache } from './session.js';
import { json, readJson, rateLimit, errorResponse } from './http.js';
import { getDb, firebaseConfigured } from './firebase.js';
import { sandboxStatus, sandboxEnterCookie } from './sandbox.js';
import { verifyAdmin, verifyUser, firebaseVerify, adminEmails } from './auth.js';
import { setupPin, pinLoginAdmin, isPinSession, verifyPinSession, forgetPin, listPinDevices, revokePinDevice } from './adminpin.js';
import { getConfig, getConfigForAdmin, saveIntegrations, configWithOverrides } from './config.js';
import { posConfigured, fetchPosRaw, normalizeMenu, listPoints, listMenus, listPaymentTypes, defaultPaymentType, pointAlive, listTables } from './pos.js';
import { lastMisonEvent } from './mison-events.js';
import { getTables, publicTables, clearTablesMemory } from './tables.js';
import { resetMisonLive } from './mison-live.js';
import { getServiceConfig, saveServiceConfig } from './tabs.js';
import { getDeliverySettings, saveDeliverySettings, deliveryOrigin, deliveryOpen } from './delivery.js';
import { getMenuConfig, saveMenuConfig, allKgOn, skipOf, hideUnitOn } from './menuconfig.js';
import { getMenu, clearMenuMemory } from './menu.js';
import { askAssistant, groqConfigured } from './assistant.js';
import { getMenuDesign, saveMenuDesign, aiDesign } from './menudesign.js';
import { sendSms, smsConfigured, smsText, smsCodeLength } from './sms.js';
import { listTechcards, saveTechcard, deleteTechcard, setItemStop, lastPrices, cardCost, getKitchenStop } from './techcards.js';
import { telegramConfigured, sendTelegram, findAllChats, getBotInfo, getWebhookInfo, setWebhook, deleteWebhook, loginBot } from './telegram.js';
import { listOrdersForAdmin, acceptOrder, rejectOrder, retryMison, countPendingOrders, STATUSES as ORDER_STATUSES } from './orders.js';
import { listStaff, setRoleByPhone, setRoleById, countCustomers, renameCustomer, STAFF_ROLES } from './customers.js';
import { listGuests, clearGuestHistory, deleteGuest, clearAllHistory } from './guests.js';
import { listDevicesForAdmin, savePrinting, renameDevice, deleteDevice, testPrint, brandOf, getPrinting, printTableQr, getQrPrint } from './printing.js';
import { setDeviceLock, approveDevice, revokeDevice, setDeviceKassa, setDeviceBillPrinter, forgetDeviceAccess } from './devicelock.js';
import { kitchenForAdmin, saveKitchen, getKitchen, printKitchen, kassasOf, renameKitchenCategory } from './kitchen.js';
import { agentStatus, askScan, listPrinters, addManualPrinter, updatePrinter, deletePrinter, testPrinter, newAgentKey, revokeAgent, recentAgentJobs, newPairCode, listAgents, createAgent, rekeyAgent, setMainAgent, renameAgent } from './agent.js';
import { listDesktops, commandDesktops, deleteDesktop } from './desktops.js';
import { setupRing, disableRing, ringStatus } from './doorbell.js';
import { buildAgentScript, AGENT_VERSION } from './agent-script.js';
import { ownerReport, ownerExtras } from './owner.js';
import { listOwners, addOwner, setOwnerPassword, removeOwner, verifyOwner, helperAdmin, listAdmins, addAdmin, setAdminPages, setAdminPassword, removeAdmin, ADMIN_PAGES } from './owners.js';
import { getReceipt, saveReceipt, normalizeReceipt, misonComment, RECEIPT_DEFAULT, getReceiptMedia, saveReceiptMedia, billFmt } from './receipt-settings.js';
import { kitchenTicket, billTicket } from './escpos.js';
import { workplaceForAdmin, saveWorkplace, addNetwork, removeNetwork, setStaffPassword, clearStaffPassword, createPasswordStaff, staffPins } from './workplace.js';
import { getRestaurantForAdmin, saveRestaurantInfo, getRestaurantInfo } from './info.js';
import { getSections, saveSections, BUILTIN } from './layout.js';
import { listNewsAdmin, createNews, updateNews, deleteNews } from './news.js';
import { listComplaints, updateComplaint, countNewComplaints, STATUSES } from './complaint.js';
import { saveImage, serveMedia, withLocalImages } from './media.js';
import { runBackup, backupStatus } from './backup.js';
import { PERMS, ROLE_DEFAULTS, getRolePerms, saveRolePerms, saveStaffPerms } from './perms.js';
import { getPayments, savePayments } from './payments.js';
import { UNITS, stockToday, listProducts, listSuppliers, saveProduct, saveSupplier, listMoves, deleteMove, stockReport } from './stock.js';
import { applySupplierPreset, ensureMenuStock, menuStockSoon, supplierPresetSummary } from './supplier-presets.js';
import { listWorkers, saveWorker, workerExpenses, deleteExpense } from './staffexp.js';
import { getShiftConfig, saveShiftConfig, listShifts, shiftReport, currentShiftId } from './shifts.js';
import { getOwnMenu, getOwnTables, importFromMison, saveItem, deleteItem, setAvailable, saveCategories, saveTables, clearOwnMemory } from './ownpos.js';

// Admin sayt API'si (/admin-api/*). /admin-api/config dan boshqa hamma yo'l kirishni talab qiladi.

function publicFirebaseConfig() {
  const projectId = env('FIREBASE_PROJECT_ID');
  return {
    apiKey: env('FIREBASE_WEB_API_KEY'),
    authDomain: env('FIREBASE_AUTH_DOMAIN', projectId ? `${projectId}.firebaseapp.com` : ''),
    projectId,
    ready: Boolean(env('FIREBASE_WEB_API_KEY') && projectId && firebaseConfigured()),
  };
}

async function logAction(email, action, detail = '') {
  const db = await getDb();
  if (!db) return;
  await db.collection('admin_log').add({ email, action, detail: String(detail).slice(0, 300), at: new Date() }).catch(() => {});
}

// Test tugmalari xatoni foydalanuvchiga ko'rsatadi (kalit noto'g'ri, manzil topilmadi...)
const testError = (e) => new AppError(400, e.expose ? e.message : `Ulanmadi: ${e.message}`);

// Super admin (ADMIN_EMAILS) yoki yordamchi admin (super admin qo'shgan, faqat ochilgan bo'limlar)
async function resolveAdmin(request, verifier) {
  try {
    return { ...(await verifyAdmin(request, verifier)), role: 'super' };
  } catch (e) {
    if (e.status !== 403 || e.code === 'unverified') throw e;
    const user = await verifyUser(request, verifier);
    const h = await helperAdmin(user.email);
    if (!h) throw e;
    if (!user.email_verified) throw Object.assign(new AppError(403, 'Email tasdiqlanmagan.'), { code: 'unverified' });
    return { email: h.email, uid: user.uid, role: 'admin', pages: h.pages, name: h.name };
  }
}

// Yordamchi admin: bo'lim → API bo'limlari. Kalitlar, adminlar/direktorlar, xodim PIN'lari va tozalash — faqat super admin.
const HELPER_API = {
  '': ['overview'], buyurtmalar: ['orders'], yetkazish: ['delivery'], mehmonlar: ['guests'], shikoyatlar: ['complaints'],
  'menyu-tahrir': ['own', 'menu'], texkarta: ['techcards', 'kitchen-stop'], menyu: ['menu'], misonsiz: ['own', 'pos-mode', 'zaxira'],
  'stol-menyu': ['menu'], stollar: ['tables'], xodimlar: ['staff', 'permissions', 'workplace', 'staff-expenses', 'workers'],
  tolovlar: ['payments', 'shifts', 'integrations'], ombor: ['stock'], qurilmalar: ['devices', 'desktops', 'printing', 'print-agent', 'printers', 'agents', 'kitchen'],
  tayyorlash: ['kitchen', 'print-agent', 'printers', 'ring', 'agents'], chek: ['receipt'],
  kompyuterlar: ['agents', 'print-agent', 'printers', 'desktops', 'printing', 'ring', 'kitchen'], printerlar: ['agents', 'print-agent', 'printers', 'kitchen'],
  kassalar: ['kitchen', 'agents', 'printers', 'devices'], restoran: ['restaurant'], manzillar: ['restaurant', 'mison'],
  yangiliklar: ['news'], bolimlar: ['sections'],
};
const PAY_KEYS = /^(click|payme|uzum)/;
function guardHelper(admin, path, section, method, body) {
  const deny = () => {
    throw new AppError(403, 'Bu bo‘lim sizga ochilmagan — super admin “Direktor va adminlar” bo‘limida ochib beradi.');
  };
  if (['me', 'media', 'overview', 'sinov'].includes(section)) return;
  if (['admins', 'owners', 'pin-devices', 'launch-reset', 'test', 'telegram', 'device-lock'].includes(section) || path === '/staff/pins') deny();
  if (section === 'mison' && method !== 'GET') deny();
  if (section === 'menu' && path === '/menu/refresh') return; // menyuni yangilash — hamma
  const ok = admin.pages.some((p) => HELPER_API[p]?.includes(section));
  if (!ok) deny();
  // To'lovlar bo'limi: kalitlar sahifasidan faqat to'lov tizimlari kalitlari
  if (section === 'integrations' && method === 'PUT') {
    const bad = Object.keys(body || {}).filter((k) => !PAY_KEYS.test(k));
    if (bad.length) deny();
  }
}

export function createAdminApi({ verifier } = {}) {
  const inner = createAdminApiInner({ verifier });
  // admin biror narsani o'zgartirsa — shu nusxadagi qisqa keshlar (xodim hujjati, stollar…) eskirgan hisoblanadi
  return async function handleAdminApi(request, opts) {
    const res = await inner(request, opts);
    if (request.method !== 'GET' && res.status < 400) {
      invalidateLocal();
      forgetCustomerCache();
    }
    return res;
  };
}

function createAdminApiInner({ verifier: base = firebaseVerify } = {}) {
  // PIN sessiyasi (oqa1.…) yoki Firebase ID token
  const verifier = (token) => (isPinSession(token) ? verifyPinSession(token) : base(token));
  return async function handleAdminApiInner(request, { ip = 'unknown' } = {}) {
    const url = new URL(request.url);
    const { pathname } = url;
    const route = pathname.replace(/\/+$/, '');
    const method = request.method;

    try {
      if (route.startsWith('/api/media/') && method === 'GET') return serveMedia(route.split('/').pop());
      if (route === '/admin-api/config' && method === 'GET') return json(publicFirebaseConfig());
      if (!route.startsWith('/admin-api/')) return json({ error: 'Topilmadi' }, 404);

      rateLimit(`admin:${ip}`, 180, 60_000);
      // ── PIN bilan kirish (admin va egasi, faqat avval email bilan kirilgan qurilmada) ──
      if (route === '/admin-api/pin/login' && method === 'POST') {
        rateLimit(`admin-pin:${ip}`, 12, 5 * 60_000);
        return json(await pinLoginAdmin(await readJson(request)));
      }
      if (route === '/admin-api/pin/forget' && method === 'POST') return json(await forgetPin(await readJson(request)));
      if (route === '/admin-api/pin/setup' && method === 'POST') {
        rateLimit(`admin-pin-set:${ip}`, 10, 10 * 60_000);
        const user = await verifyUser(request, verifier);
        if (user.pin) throw new AppError(403, 'PIN’ni o‘zgartirish uchun email bilan kiring.');
        if (!user.email_verified) throw new AppError(403, 'Email tasdiqlanmagan.');
        const b = await readJson(request);
        return json(await setupPin(user, { pin: b?.pin, label: b?.label, ua: request.headers.get('user-agent') || '' }));
      }
      // ── kim kirdi: admin yoki egasi (egasi panelda faqat hisobotlarni ko'radi) ──
      if (route === '/admin-api/me' && method === 'GET') {
        const user = await verifyUser(request, verifier);
        const email = String(user.email || '').toLowerCase();
        if (!adminEmails().includes(email) && !(await helperAdmin(email))) {
          const owner = await verifyOwner(request, verifier).catch(() => null);
          if (owner) return json({ email: owner.email, role: 'owner', pin: Boolean(user.pin), publicSiteUrl: env('PUBLIC_SITE_URL') });
        }
      }
      // ── Owner sahifasi (faqat hisobotlar): admin yoki "Owner kirishi"dagi email ──
      if (route.startsWith('/admin-api/owner/')) {
        const owner = await verifyOwner(request, verifier);
        if (route === '/admin-api/owner/me' && method === 'GET') return json({ email: owner.email, admin: owner.admin });
        if (route === '/admin-api/owner/report' && method === 'GET') {
          rateLimit(`owner:${owner.email}`, 40, 60_000);
          return json(await ownerReport(Object.fromEntries(url.searchParams)));
        }
        // AI tahlil: raqamlarni server hisoblaydi, AI faqat izoh yozadi (lib/insights.js)
        if (route === '/admin-api/owner/insights' && method === 'GET') {
          const fresh = url.searchParams.get('fresh') === '1';
          rateLimit(`owner-ai:${owner.email}`, fresh ? 6 : 30, 10 * 60_000);
          const { ownerInsights } = await import('./insights.js');
          return json(await ownerInsights(Object.fromEntries(url.searchParams), { fresh }));
        }
        if (route === '/admin-api/owner/extra' && method === 'GET') {
          rateLimit(`owner-x:${owner.email}`, 30, 60_000);
          return json(await ownerExtras(Object.fromEntries(url.searchParams)));
        }
        return json({ error: 'Topilmadi' }, 404);
      }
      const admin = await resolveAdmin(request, verifier);
      const path = route.slice('/admin-api'.length);
      const [, section, itemId] = path.split('/');
      const body = ['POST', 'PUT', 'PATCH'].includes(method) ? await readJson(request, section === 'media' ? 1_400_000 : 200_000) : null;
      if (admin.role === 'admin') guardHelper(admin, path, section, method, body);
      const done = async (action, detail, data) => {
        await logAction(admin.email, action, detail);
        return json(data ?? { ok: true });
      };

      // ── umumiy ──
      // 🧪 Sinov rejimi: holat va kirish (cookie) — hamma admin uchun (sinov nusxasida ham o'sha ruxsatlar amal qiladi)
      if (path === '/sinov' && method === 'GET') return json(sandboxStatus());
      if (path === '/sinov/kirish' && method === 'POST') {
        const cookie = sandboxEnterCookie(request);
        if (cookie) await logAction(admin.email, 'sinov.kirish', '');
        return json({ ok: true, already: !cookie }, 200, cookie ? { 'Set-Cookie': cookie } : {});
      }
      if (path === '/me' && method === 'GET') return json({ email: admin.email, role: admin.role, pages: admin.pages || null, name: admin.name || '', publicSiteUrl: env('PUBLIC_SITE_URL') });
      if (path === '/pin-devices' && method === 'GET') return json({ items: await listPinDevices() });
      if (section === 'pin-devices' && itemId && method === 'DELETE') return done('pin.revoke', itemId, await revokePinDevice(itemId));

      // Ishni noldan boshlash: test savdosini tozalaydi (sozlamalarga tegmaydi). Tasdiq so'zi majburiy.
      if (path === '/launch-reset' && method === 'POST') {
        if (String(body?.confirm || '') !== 'NOLDAN') throw new AppError(400, 'Tasdiqlash uchun katta harflarda NOLDAN deb yozing.');
        const { launchReset } = await import('./reset.js');
        const r = await launchReset(admin);
        clearMenuMemory();
        clearOwnMemory();
        clearTablesMemory();
        return done('launch.reset', `jami ${r.total} ta yozuv`, r);
      }

      if (path === '/overview' && method === 'GET') {
        const cfg = await getConfig();
        const [menu, newComplaints, db, pendingOrders, customers] = await Promise.all([getMenu(), countNewComplaints(), getDb(), countPendingOrders(), countCustomers()]);
        return json({
          firebase: Boolean(db),
          integrations: { pos: posConfigured(cfg), groq: groqConfigured(cfg), telegram: telegramConfigured(cfg) },
          menu: { source: menu.source, count: menu.items.length, updatedAt: menu.updatedAt, posError: menu.posError || '' },
          newComplaints,
          pendingOrders,
          customers,
          loginReady: smsConfigured(cfg),
          publicSiteUrl: env('PUBLIC_SITE_URL'),
        });
      }

      // ── kalitlar va ulanishlar ──
      if (path === '/integrations' && method === 'GET') {
        const all = await getConfigForAdmin();
        return json(admin.role === 'admin' ? Object.fromEntries(Object.entries(all).filter(([k]) => PAY_KEYS.test(k))) : all);
      }
      if (path === '/integrations' && method === 'PUT') {
        const changed = await saveIntegrations(body);
        if (changed.some((k) => /^mison|posMode/.test(k))) await resetMisonLive();
        const all = await getConfigForAdmin();
        return done('integrations.save', changed.join(','), admin.role === 'admin' ? Object.fromEntries(Object.entries(all).filter(([k]) => PAY_KEYS.test(k))) : all);
      }

      if (path === '/test/pos' && method === 'POST') {
        const cfg = await configWithOverrides(body);
        try {
          const [points, menus] = await Promise.all([listPoints(cfg), listMenus(cfg).catch(() => [])]);
          const pointId = cfg.misonPointId || points[0]?.id || '';
          const [raw, paymentTypes, shift, tables] = await Promise.all([
            fetchPosRaw(cfg),
            pointId ? listPaymentTypes(cfg, pointId).catch(() => []) : [],
            pointId ? pointAlive(cfg, pointId).catch(() => null) : null,
            pointId ? listTables(cfg, pointId).catch((e) => ({ error: e.status === 403 ? 'kalitda "Бронирование столов" ruxsati yo‘q' : e.message })) : [],
          ]);
          const menu = normalizeMenu(raw, cfg);
          const withOptions = menu.items.filter((i) => i.options?.length);
          return json({
            count: menu.items.length, categories: menu.categories, sample: menu.items.slice(0, 8),
            stopped: menu.items.filter((i) => !i.available).length,
            limited: menu.items.filter((i) => i.left > 0).length,
            withOptions: withOptions.length,
            requiredOptions: withOptions.filter((i) => i.options.some((g) => g.required)).map((i) => i.name).slice(0, 12),
            withWeight: menu.items.filter((i) => i.weight).length,
            withNutrition: menu.items.filter((i) => i.nutrition).length,
            withImage: menu.items.filter((i) => i.image).length,
            tables: Array.isArray(tables) ? { count: tables.length, sample: tables.slice(0, 12) } : tables,
            points, pointId, menus, menuId: cfg.misonMenuId || '',
            paymentTypes, paymentTypeId: Number(cfg.misonPaymentTypeId) || defaultPaymentType(paymentTypes)?.id || null,
            shift, ordersOn: cfg.misonOrders !== 'off',
            raw: JSON.stringify(raw, null, 2).slice(0, 3000),
          });
        } catch (e) {
          throw testError(e);
        }
      }
      if (path === '/test/groq' && method === 'POST') {
        const cfg = await configWithOverrides(body);
        try {
          return json({ reply: await askAssistant([{ role: 'user', content: String(body.question || 'Qanday taomlaringiz bor?').slice(0, 300) }], cfg) });
        } catch (e) {
          throw testError(e);
        }
      }
      if (path === '/test/telegram' && method === 'POST') {
        const cfg = await configWithOverrides(body);
        try {
          return json(await sendTelegram(cfg, '✅ Sinov xabari: sayt shikoyatlari shu chatga keladi.'));
        } catch (e) {
          throw testError(e);
        }
      }
      if (path === '/test/sms' && method === 'POST') {
        rateLimit('test-sms', 10, 10 * 60_000);
        const cfg = await configWithOverrides(body);
        if (!smsConfigured(cfg)) throw new AppError(400, 'Eskiz email va parolini yozing.');
        if (cfg.smsText && !cfg.smsText.includes('{code}')) throw new AppError(400, 'SMS matnida {code} bo‘lishi shart.');
        const name = (await getRestaurantInfo().catch(() => ({})))?.name || '';
        const text = smsText(cfg, '123456'.slice(0, smsCodeLength(cfg)), name);
        try {
          return json({ ok: true, ...(await sendSms(cfg, body.phone, text)), text });
        } catch (e) {
          throw testError(e);
        }
      }
      if (path === '/mison/webhook' && method === 'GET') {
        const site = env('PUBLIC_SITE_URL').replace(/\/+$/, '');
        const cfg = await getConfig();
        // Manzil haqiqatan yangi saytga ochiladimi (domen eski loyihada qolib ketmaganmi)
        let fresh = null;
        if (/^https:\/\//.test(site)) {
          try {
            const r = await fetch(`${site}/api/delivery`, { signal: AbortSignal.timeout(4000), headers: { Accept: 'application/json' } });
            fresh = r.ok && /json/.test(r.headers.get('content-type') || '');
          } catch {
            fresh = false;
          }
        }
        return json({ url: site ? `${site}/api/mison/webhook` : '', https: /^https:\/\//.test(site), fresh, secretSet: Boolean(cfg.misonWebhookSecret), last: await lastMisonEvent() });
      }
      if (path === '/tables' && method === 'GET') {
        const t = await getTables({ force: url.searchParams.get('fresh') === '1' });
        return json({ ...publicTables(t), error: t.error || '', updatedAt: t.atMs ? new Date(t.atMs).toISOString() : '', siteUrl: env('PUBLIC_SITE_URL').replace(/\/+$/, ''), qrPrint: await getQrPrint(), restaurantName: (await brandOf()).name, tableOrdering: (await getRestaurantInfo()).tableOrdering === true });
      }
      // Stol QR kodlarini kassa printeridan chiqarish (har biri alohida chek) + sayt (buyurtma sahifasi) QR kodi
      if (path === '/tables/qr-print' && method === 'POST') {
        const r = await printTableQr(body, { id: `admin:${admin.email}`, name: 'Admin' });
        return done('tables.qrprint', `${r.count} ta`, r);
      }
      if (path === '/tables/config' && method === 'GET') return json(await getServiceConfig());
      if (path === '/tables/config' && method === 'PUT') return done('tables.service', '', await saveServiceConfig(body));
      if (path === '/delivery' && method === 'GET') return json({ ...(await getDeliverySettings()), originFound: Boolean(await deliveryOrigin()), siteOn: await deliveryOpen() });
      if (path === '/delivery' && method === 'PUT') {
        const r = await saveDeliverySettings(body);
        return done('delivery.save', r.enabled ? 'on' : 'off', r);
      }
      if (path === '/menu/items' && method === 'GET') {
        const [menu, conf] = await Promise.all([getMenu(), getMenuConfig()]);
        const used = [...new Set(menu.items.map((i) => i.category || '').filter(Boolean))];
        const categories = [...(menu.categories || []).filter((c) => used.includes(c)), ...used.filter((c) => !(menu.categories || []).includes(c))];
        return json({
          items: menu.items.map(({ id, name, price, category, weight, perKg, byWeight }) => ({ id, name, price, category, weight: weight || '', perKg: Boolean(perKg), byWeight: byWeight || null })),
          config: { ...conf, allKg: allKgOn(conf), allKgSkip: skipOf(conf), hideUnit: hideUnitOn(conf) }, categories,
        });
      }
      // Stolga qo'yiladigan bosma menyu: Mison menyusi + restoran ma'lumoti + stollar (QR uchun)
      if (path === '/menu/print' && method === 'GET') {
        const [menu, info, svc, t] = await Promise.all([getMenu(), getRestaurantInfo(), getServiceConfig(), getTables().catch(() => null)]);
        const variants = (i) => {
          const g = (i.options || []).find((x) => x.required && x.max === 1 && x.items.length >= 2);
          return g ? g.items.slice(0, 5).map((m) => ({ name: m.name, price: i.price + (m.price || 0) })) : [];
        };
        const loc = (info.locations || [])[0] || {};
        return json({
          items: menu.items.map((i) => ({
            id: i.id, name: i.name, price: i.price, category: i.category, weight: i.weight || '', kg: Boolean(i.perKg || i.byWeight),
            image: i.image || '', available: i.available !== false, description: i.description || '', variants: variants(i),
          })),
          categories: menu.categories || [], categoryImages: menu.categoryImages || {},
          restaurant: { name: info.name || 'Restoran', tagline: info.tagline || '', logo: info.logo || '', phone: info.phone || loc.phone || '', address: loc.address || '', instagram: info.instagram || '', telegram: info.telegram || '' },
          servicePct: Number(svc?.defaultPct) || 0,
          halls: t ? publicTables(t).halls.map((h) => ({ name: h.name, tables: h.tables.map((x) => ({ id: x.id, label: x.label })) })) : [],
          siteUrl: env('PUBLIC_SITE_URL').replace(/\/+$/, ''),
          updatedAt: menu.updatedAt, source: menu.source, posError: menu.posError || '',
        });
      }
      // Menyu dizayni (bosma menyu): saqlash va AI bilan rang tanlash
      if (path === '/menu/design' && method === 'GET') return json({ design: await getMenuDesign() });
      if (path === '/menu/design' && method === 'PUT') return done('menu.design', '', { design: await saveMenuDesign(body) });
      if (path === '/menu/design/ai' && method === 'POST') return json(await aiDesign(body?.prompt));
      if (path === '/menu/config' && method === 'PUT') {
        const r = await saveMenuConfig(body);
        clearMenuMemory();
        return done('menu.config', '', r);
      }
      if (path === '/mison/points' && method === 'POST') {
        try {
          return json({ points: await listPoints(await configWithOverrides(body)) });
        } catch (e) {
          throw testError(e);
        }
      }
      if (path === '/telegram/chats' && method === 'POST') {
        try {
          return json({ chats: await findAllChats(await configWithOverrides(body)) });
        } catch (e) {
          throw testError(e);
        }
      }
      if (path === '/menu/refresh' && method === 'POST') {
        clearMenuMemory();
        const menu = await getMenu({ force: true });
        menuStockSoon();
        return done('menu.refresh', menu.source, { source: menu.source, count: menu.items.length, updatedAt: menu.updatedAt, posError: menu.posError || '' });
      }

      // ── restoran ma'lumotlari (manzillar ham shu yerda) ──
      if (path === '/restaurant' && method === 'GET') return json(await getRestaurantForAdmin());
      if (path === '/restaurant' && method === 'PUT') return done('restaurant.save', '', await saveRestaurantInfo(body));

      // ── bo'limlar ──
      if (path === '/sections' && method === 'GET') return json({ sections: await getSections(), builtin: BUILTIN });
      if (path === '/sections' && method === 'PUT') {
        const sections = await saveSections(body.sections);
        return done('sections.save', `${sections.length} ta`, { sections, builtin: BUILTIN });
      }

      // ── yangiliklar ──
      if (section === 'news' && !itemId && method === 'GET') return json({ items: await listNewsAdmin() });
      if (section === 'news' && !itemId && method === 'POST') {
        const item = await createNews(body);
        return done('news.create', item.title, item);
      }
      if (section === 'news' && itemId && method === 'PUT') {
        const item = await updateNews(itemId, body);
        return done('news.update', item.title, item);
      }
      if (section === 'news' && itemId && method === 'DELETE') {
        await deleteNews(itemId);
        return done('news.delete', itemId);
      }

      // ── shikoyatlar ──
      if (section === 'complaints' && !itemId && method === 'GET') return json({ items: await listComplaints(), statuses: STATUSES });
      if (section === 'complaints' && itemId && method === 'PATCH') {
        const r = await updateComplaint(itemId, body, admin.email);
        return done('complaint.update', `${itemId} ${r.status || ''}`, r);
      }

      // ── Telegram bot: holat va webhook ──
      if (path === '/telegram/info' && method === 'GET') {
        const cfg = loginBot(await getConfig()); // webhook verifikatsiya botida
        const site = env('PUBLIC_SITE_URL').replace(/\/+$/, '');
        const out = { configured: Boolean(cfg.telegramBotToken), expectedUrl: site ? `${site}/api/telegram/webhook` : '', canSet: /^https:\/\//.test(site) };
        if (!cfg.telegramBotToken) return json(out);
        try {
          const [bot, hook] = await Promise.all([getBotInfo(cfg), getWebhookInfo(cfg)]);
          return json({
            ...out, bot: { username: bot.username, name: bot.first_name },
            webhook: { url: hook.url || '', pending: hook.pending_update_count || 0, lastError: hook.last_error_message || '', lastErrorAt: hook.last_error_date ? new Date(hook.last_error_date * 1000).toISOString() : '' },
          });
        } catch (e) {
          return json({ ...out, error: e.message });
        }
      }
      if (path === '/telegram/webhook' && method === 'POST') {
        const cfg = loginBot(await getConfig());
        if (!cfg.telegramBotToken) throw new AppError(400, 'Avval bot tokenini kiriting va saqlang.');
        try {
          if (body.action === 'delete') {
            await deleteWebhook(cfg);
            return done('telegram.webhook.delete', '', { ok: true });
          }
          const site = env('PUBLIC_SITE_URL');
          if (!/^https:\/\//.test(site)) throw new AppError(400, 'Admin saytda PUBLIC_SITE_URL https:// bilan boshlanadigan haqiqiy sayt manzili bo‘lishi kerak.');
          const hookUrl = await setWebhook(cfg, site);
          // bot pastidagi "🍽 Menyu" — Telegram ichida buyurtma (mini-ilova)
          const { setMenuButton } = await import('./webapp.js');
          const miniApp = await setMenuButton(cfg, site).catch(() => false);
          return done('telegram.webhook.set', hookUrl, { ok: true, url: hookUrl, miniApp });
        } catch (e) {
          throw e.expose ? e : testError(e);
        }
      }

      // ── buyurtmalar ──
      if (section === 'orders' && !itemId && method === 'GET') return json({ items: await listOrdersForAdmin(), statuses: ORDER_STATUSES });
      if (section === 'orders' && itemId) {
        const actor = { id: `admin:${admin.email}`, name: `Admin (${admin.email})`, admin: true };
        const action = path.split('/')[3];
        if (action === 'accept' && method === 'POST') {
          const o = await acceptOrder(itemId, {}, actor);
          return done('order.accept', `#${o.number}`, { order: o });
        }
        if (action === 'reject' && method === 'POST') {
          const o = await rejectOrder(itemId, body.reason, actor);
          return done('order.reject', `#${o.number}`, { order: o });
        }
        if (action === 'mison' && method === 'POST') {
          const o = await retryMison(itemId);
          return done('order.mison', `#${o.number} → ${o.misonOrderId}`, { order: o });
        }
      }

      // ── mehmonlar: soni, tarixi, tozalash ──
      if (section === 'guests' && !itemId && method === 'GET') return json(await listGuests());
      if (path === '/guests/clear' && method === 'POST') {
        if (body?.confirm !== 'TOZALASH') throw new AppError(400, 'Tasdiqlash uchun TOZALASH deb yozing.');
        const r = await clearAllHistory({ guests: Boolean(body.guests) });
        return done('guests.clear', `${r.orders} buyurtma, ${r.tabs} hisob, ${r.guests} mehmon`, r);
      }
      if (section === 'guests' && itemId && itemId !== 'clear') {
        const action = path.split('/')[3];
        if (action === 'history' && method === 'DELETE') {
          const r = await clearGuestHistory(itemId);
          return done('guest.history', `${itemId}: ${r.orders} buyurtma`, r);
        }
        if (!action && method === 'DELETE') {
          const r = await deleteGuest(itemId);
          return done('guest.delete', itemId, r);
        }
      }

      // ── Misonsiz ishlash: zaxira, rejim, o'z menyumiz va stollarimiz ──
      const ownChanged = () => {
        clearOwnMemory();
        clearMenuMemory();
        clearTablesMemory();
        // ombordagi ichimlik/sigaret ro'yxati menyu bilan bir xil bo'lib tursin
        menuStockSoon();
      };
      if (path === '/zaxira' && method === 'GET') return json(await backupStatus());
      if (path === '/zaxira/run' && method === 'POST') return json(await runBackup({ budgetMs: 7000, force: Boolean(body?.force) }));
      if (path === '/pos-mode' && method === 'PUT') {
        const mode = body?.mode === 'own' ? 'own' : 'mison';
        if (mode === 'own') {
          const [m, t] = await Promise.all([getOwnMenu(), getOwnTables()]);
          if (!m?.items?.length) await importFromMison({ menu: true, tables: !t?.halls?.length });
          else if (!t?.halls?.length) await importFromMison({ menu: false, tables: true }).catch(() => {});
        }
        await saveIntegrations({ posMode: mode });
        ownChanged();
        return done('pos.mode', mode, await backupStatus());
      }
      if (path === '/own/import' && method === 'POST') {
        const r = await importFromMison({ menu: body?.menu !== false, tables: body?.tables !== false });
        ownChanged();
        return done('own.import', JSON.stringify(r), r);
      }
      if (path === '/own/menu' && method === 'GET') {
        const m = await getOwnMenu();
        return json({ menu: m ? await withLocalImages(m) : null, status: await backupStatus() });
      }
      // ── texnik kartalar (taom tarkibi, tayyorlash vaqti, tannarx) ──
      if (path === '/techcards' && method === 'GET') {
        const [menu, cards, products, prices, stop] = await Promise.all([getMenu(), listTechcards(), listProducts({ all: true }).catch(() => []), lastPrices(), getKitchenStop()]);
        const pmap = new Map(products.map((x) => [x.id, x]));
        return json({
          items: (menu.items || []).map((i) => ({ id: String(i.id), name: i.name, category: i.category || '', price: i.price || 0, available: i.available !== false })),
          cards: cards.map((c) => ({ ...c, ...cardCost(c, pmap, prices) })),
          products: products.map((x) => ({ id: x.id, name: x.name, unit: x.unit, unitLabel: x.unitLabel })),
          stop,
        });
      }
      if (section === 'techcards' && itemId && method === 'PUT') {
        const r = await saveTechcard(itemId, body, { name: admin.email });
        clearMenuMemory();
        return done('techcard.save', `${itemId} ${r.name}`, { card: r });
      }
      if (section === 'techcards' && itemId && method === 'DELETE') {
        const r = await deleteTechcard(itemId);
        clearMenuMemory();
        return done('techcard.delete', itemId, r);
      }
      if (path === '/kitchen-stop' && method === 'PUT') {
        if (body?.product) {
          const { setProductStop } = await import('./techcards.js');
          await setProductStop(String(body.product), body.stopped !== false, { name: 'Admin' }, body.name);
        } else await setItemStop(String(body?.id || ''), body?.stopped !== false, { name: 'Admin' }, body?.reason);
        clearMenuMemory();
        return done('kitchen.stop', JSON.stringify(body || {}).slice(0, 120), { stop: await getKitchenStop() });
      }
      if (path.startsWith('/own/items/')) {
        const [, , , id, sub] = path.split('/');
        if (sub === 'available' && method === 'PUT') {
          const r = await setAvailable(id, body?.available);
          if (body?.available) await setItemStop(id, false, { name: 'Admin' }).catch(() => {}); // oshxona stopi ham olinadi
          ownChanged();
          return done('own.available', `${id}=${Boolean(body?.available)}`, r);
        }
        if (!sub && method === 'PUT') {
          const r = await saveItem(id, body || {});
          ownChanged();
          return done(id === 'new' ? 'own.item.add' : 'own.item.save', `${r.id} ${r.name}`, { item: r });
        }
        if (!sub && method === 'DELETE') {
          const r = await deleteItem(id);
          ownChanged();
          return done('own.item.delete', id, r);
        }
      }
      // 🥤 Tayyor ichimliklar to'plami va ✍ barcha taomlarga izoh
      if (path === '/own/preset' && method === 'GET') {
        const { presetSummary } = await import('./menu-presets.js');
        return json(presetSummary());
      }
      if (path === '/own/preset/drinks' && method === 'POST') {
        const { addDrinksPreset } = await import('./menu-presets.js');
        const r = await addDrinksPreset({ skipKitchen: body?.skipKitchen !== false });
        ownChanged();
        return done('own.preset.drinks', `${r.added} qo‘shildi, ${r.skipped} bor edi`, r);
      }
      if (path === '/own/describe' && method === 'POST') {
        const { fillDescriptions } = await import('./menu-presets.js');
        const r = await fillDescriptions({ overwrite: Boolean(body?.overwrite) });
        ownChanged();
        return done('own.describe', `${r.filled} ta izoh (AI ${r.ai}, lug‘at ${r.dict})`, r);
      }
      if (path === '/own/categories' && method === 'PUT') {
        const r = await saveCategories(body || {});
        if (r.renamed) await renameKitchenCategory(r.renamed.from, r.renamed.to).catch(() => {});
        ownChanged();
        return done('own.categories', JSON.stringify({ add: body?.add, rename: body?.rename, remove: body?.remove, moveTo: body?.moveTo, withItems: body?.withItems }).slice(0, 200), r);
      }
      if (path === '/own/tables' && method === 'GET') return json({ own: await getOwnTables(), current: await getTables() });
      if (path === '/own/tables' && method === 'PUT') {
        const r = await saveTables(body?.halls);
        ownChanged();
        return done('own.tables', `${r.halls.length} zal`, r);
      }

      // ── qurilmalar va chek printeri ──
      if (section === 'devices' && !itemId && method === 'GET') return json(await listDevicesForAdmin());
      if (path === '/printing' && method === 'PUT') {
        const r = await savePrinting(body || {});
        return done('printing.save', `printer=${r.stationId || '—'} ${r.paper}mm`, { printing: r });
      }
      if (path === '/printing/test' && method === 'POST') return done('printing.test', '', await testPrint(admin.email));
      // ── Oqtosh Kassa dasturi o'rnatilgan kompyuterlar: o'chirish / qayta yoqish ──
      if (path === '/desktops' && method === 'GET') return json({ items: await listDesktops() });
      if (path === '/desktops/command' && method === 'POST') {
        const r = await commandDesktops(body?.ids, String(body?.action || ''), admin.email, body?.delaySec);
        return done(`desktop.${body?.action}`, r.sent.map((x) => x.name).join(', ') || '—', r);
      }
      if (section === 'desktops' && itemId && method === 'DELETE') return done('desktop.delete', itemId, await deleteDesktop(itemId));
      // ── xodim qurilmalariga ruxsat (faqat ruxsat berilgan qurilmada kassa/ofitsiant ishlaydi) ──
      if (path === '/device-lock' && method === 'PUT') {
        const r = await setDeviceLock(body?.enabled === true);
        return done(r.enabled ? 'device.lock.on' : 'device.lock.off', '', { lock: r });
      }
      if (section === 'devices' && itemId) {
        const action = path.split('/')[3] || '';
        if (action === 'approve' && method === 'POST') return done('device.approve', `${itemId} ${body?.name || ''}`, await approveDevice(itemId, body || {}, admin));
        if (action === 'revoke' && method === 'POST') return done('device.revoke', itemId, await revokeDevice(itemId));
        if (action === 'kassa' && method === 'PUT') return done('device.kassa', `${itemId} → ${body?.kassaId || '—'}`, await setDeviceKassa(itemId, body?.kassaId));
        if (action === 'bill-printer' && method === 'PUT') return done('device.billprinter', `${itemId} → ${body?.printerId || '—'}`, await setDeviceBillPrinter(itemId, body?.printerId));
        if (action) return json({ error: 'Topilmadi' }, 404);
        if (method === 'PUT') return done('device.rename', itemId, await renameDevice(itemId, body?.name));
        if (method === 'DELETE') {
          forgetDeviceAccess(itemId);
          return done('device.delete', itemId, await deleteDevice(itemId));
        }
      }

      // ── Owner kirishi (hisobotlar sahifasi) ──
      // ── yordamchi adminlar (faqat super admin) ──
      if (path === '/admins' && method === 'GET') return json({ items: await listAdmins(), pages: ADMIN_PAGES });
      if (path === '/admins' && method === 'POST') {
        const r = await addAdmin(body || {});
        return done('admin.add', r.email, { ...r, items: await listAdmins() });
      }
      if (section === 'admins' && itemId && method === 'PUT') {
        const e = decodeURIComponent(itemId);
        if (body?.password) return done('admin.password', e, await setAdminPassword(e, body.password));
        return done('admin.pages', `${e}: ${(body?.pages || []).join(',')}`, { item: await setAdminPages(e, body?.pages) });
      }
      if (section === 'admins' && itemId && method === 'DELETE') return done('admin.remove', decodeURIComponent(itemId), await removeAdmin(decodeURIComponent(itemId)));
      if (path === '/owners' && method === 'GET') return json({ items: await listOwners() });
      if (path === '/owners' && method === 'POST') {
        const r = await addOwner(body || {});
        return done('owner.add', r.email, { ...r, items: await listOwners() });
      }
      if (section === 'owners' && itemId && method === 'PUT') return done('owner.password', decodeURIComponent(itemId), await setOwnerPassword(decodeURIComponent(itemId), body?.password));
      if (section === 'owners' && itemId && method === 'DELETE') return done('owner.remove', decodeURIComponent(itemId), await removeOwner(decodeURIComponent(itemId)));

      // ── chek ko'rinishi (oshxona, kassa, Mison izohi) ──
      if (path === '/receipt' && method === 'GET') {
        const [receipt, printing, media] = await Promise.all([getReceipt(), getPrinting(), getReceiptMedia()]);
        return json({ receipt, media, defaults: RECEIPT_DEFAULT, footer: printing.footer || '', paper: printing.paper || 80 });
      }
      if (path === '/receipt/media' && method === 'PUT') return done('receipt.media', '', { media: await saveReceiptMedia(body) });
      if (path === '/receipt' && method === 'PUT') return done('receipt.save', '', { receipt: await saveReceipt(body) });
      if (path === '/receipt/preview' && method === 'POST') {
        const r = normalizeReceipt(body?.receipt || {});
        const width = Number(body?.paper) === 58 ? 32 : 48;
        const menu = await getMenu().catch(() => ({ items: [] }));
        const pickItem = (n, fb) => {
          const it = menu.items?.[n];
          return it ? { id: String(it.id), name: it.name, price: it.price || 0 } : fb;
        };
        const a = pickItem(0, { id: '1', name: 'Toshkent oshi', price: 45000 });
        const b = pickItem(3, { id: '2', name: 'Sezar salati', price: 38000 });
        const c = pickItem(6, { id: '3', name: 'Ko‘k choy', price: 8000 });
        const items = [
          { ...a, qty: 2, sum: a.price * 2, mods: [{ name: 'Qo‘shimcha go‘sht', qty: 1 }] },
          { ...b, qty: 1, sum: b.price, mods: [] },
          { ...c, qty: 3, sum: c.price * 3, mods: [] },
        ];
        const now = Date.now();
        const order = { number: 27, checkNo: 12, mode: 'table', table: '8', tableHall: 'Asosiy zal', tableLabel: 'Asosiy zal · Stol 8', acceptedByName: 'Sardor', acceptedAtMs: now, items, comment: 'Achchiqsiz, tezroq', byStaff: true, createdByName: 'Sardor', total: items.reduce((x, i) => x + i.sum, 0) };
        const subtotal = order.total;
        const tab = { number: 12, kind: 'table', tableLabel: 'Asosiy zal · Stol 8', waiterName: 'Sardor', rounds: [{ status: 'qabul', takeaway: false, items }], subtotal, servicePct: 10, service: Math.round(subtotal * 0.1), total: Math.round(subtotal * 1.1), takeaway: 0, payment: { method: 'naqd', label: 'Naqd', received: Math.ceil(subtotal * 1.1 / 10000) * 10000, change: Math.ceil(subtotal * 1.1 / 10000) * 10000 - Math.round(subtotal * 1.1) } };
        const brand = await brandOf();
        const footer = (await getPrinting()).footer || '';
        const kind = ['kitchen', 'tab', 'paid'].includes(body?.kind) ? body.kind : 'kitchen';
        const lines = kind === 'kitchen'
          ? kitchenTicket({ station: 'ISSIQ OVQAT', order, items, width, beep: false, fmt: r.kitchen, preview: true })
          : billTicket({ kind, data: tab, brand, footer, width, number: 'A7K2', byName: 'Malika', fmt: await billFmt(r), preview: true });
        return json({ lines, width, misonComment: misonComment(order, { tableFound: true, opts: r.mison }), misonCommentNoTable: misonComment(order, { tableFound: false, opts: r.mison }) });
      }

      // ── tayyorlash joylari (oshxona printerlari) va printer dasturi ──
      if (path === '/kitchen' && method === 'GET') {
        const [kitchen, printers, agent, ring, jobs, cfg, tables, agents] = await Promise.all([kitchenForAdmin(), listPrinters(), agentStatus(), ringStatus(), recentAgentJobs(20), getConfig(), getTables().catch(() => ({ halls: [] })), listAgents()]);
        return json({ kitchen, printers, agent, agents, ring, jobs, halls: publicTables(tables).halls.map((h) => h.name).filter(Boolean), posMode: cfg.posMode || 'mison', misonOn: posConfigured(cfg), agentVersion: AGENT_VERSION, projectId: env('FIREBASE_PROJECT_ID'), siteUrl: env('PUBLIC_SITE_URL').replace(/\/+$/, '') });
      }
      if (path === '/kitchen' && method === 'PUT') {
        const r = await saveKitchen(body || {});
        return done('kitchen.save', `enabled=${r.enabled} stations=${r.stations.length} kassalar=${(r.kassas || []).length || (r.kassaPrinterId ? 1 : 0)}`, { kitchen: r });
      }
      // Har bir tayyorlash joyiga sinov cheki (shu bo'limning 2 ta taomi bilan)
      if (path === '/kitchen/test' && method === 'POST') {
        const k = await getKitchen();
        const menu = await getMenu().catch(() => ({ items: [] }));
        const sample = [];
        for (const st of (k.stations || []).filter((x) => x.on !== false && x.printerId)) {
          const its = menu.items.filter((i) => st.items?.includes(String(i.id)) || st.categories?.includes(i.category)).slice(0, 2);
          sample.push(...(its.length ? its : []).map((i) => ({ id: String(i.id), name: i.name, qty: 1, sum: i.price })));
        }
        if (!sample.length) throw new AppError(409, 'Printer tanlangan tayyorlash joyi yo‘q (yoki ularga taom bog‘lanmagan).');
        const fake = { number: 0, mode: 'table', tableLabel: 'SINOV', items: sample, comment: 'Bu sinov cheki - tayyorlamang', acceptedByName: 'Admin', acceptedAtMs: Date.now() };
        const r = await printKitchen(fake, '__test__', { force: true });
        if (r.error) throw new AppError(503, r.error);
        return done('kitchen.test', (r.stations || []).join(', '), r);
      }
      // ── kompyuterlar (printer dasturi): bir nechta kompyuter, bittasi — asosiy ──
      if (path === '/agents' && method === 'GET') {
        const [agents, printers, jobs, kitchen] = await Promise.all([listAgents(), listPrinters(), recentAgentJobs(30), kitchenForAdmin()]);
        return json({ agents, printers, jobs, kitchen, agentVersion: AGENT_VERSION });
      }
      if (section === 'agents' && itemId && method === 'PUT') {
        if (body?.main === true) return done('agent.main', itemId, await setMainAgent(itemId));
        if (body?.name !== undefined) return done('agent.rename', `${itemId} ${body.name}`, await renameAgent(itemId, body.name));
        throw new AppError(400, 'Nima o‘zgarishini yuboring.');
      }
      if (section === 'agents' && itemId && method === 'DELETE') return done('agent.delete', itemId, await revokeAgent(itemId));
      if (path === '/print-agent/download' && method === 'POST') {
        const site = env('PUBLIC_SITE_URL').replace(/\/+$/, '');
        if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(site)) throw new AppError(400, 'Admin saytda PUBLIC_SITE_URL to‘g‘ri yozilmagan (masalan https://oqtoshrestoran.uz).');
        // agentId berilsa — o'sha kompyuter uchun yangi fayl (eskisi to'xtaydi), aks holda — yangi kompyuter
        const r = body?.agentId ? await rekeyAgent(String(body.agentId)) : body?.newComputer ? await createAgent(body?.name || '') : { key: await newAgentKey() };
        return done('agent.download', r.id || '', { filename: 'oqtosh-printer.cmd', content: buildAgentScript({ site, key: r.key }) });
      }
      if (path === '/print-agent/revoke' && method === 'POST') return done('agent.revoke', body?.agentId || 'hammasi', await revokeAgent(body?.agentId ? String(body.agentId) : ''));
      if (path === '/print-agent/pair' && method === 'POST') return done('agent.pair', '', await newPairCode());
      if (path === '/print-agent/scan' && method === 'POST') return json(await askScan(body?.agentId ? String(body.agentId) : ''));
      if (path === '/ring/setup' && method === 'POST') return done('ring.setup', body?.url || '', await setupRing(body?.url || ''));
      if (path === '/ring/off' && method === 'POST') return done('ring.off', '', await disableRing());
      if (path === '/ring' && method === 'GET') return json(await ringStatus());
      if (section === 'printers' && !itemId && method === 'POST') return done('printer.add', body?.ip || '', await addManualPrinter(body || {}));
      if (section === 'printers' && itemId && path.split('/')[3] === 'test' && method === 'POST') {
        const k = await getKitchen();
        const names = [...(k.stations || []).filter((x) => x.printerId === itemId).map((x) => x.name), ...kassasOf(k).filter((x) => x.printerId === itemId).map((x) => x.name)];
        return json(await testPrinter(itemId, { brand: await brandOf(), footer: (await getPrinting()).footer || '', station: names.join(', ') }));
      }
      if (section === 'printers' && itemId && !path.split('/')[3]) {
        if (method === 'PUT') return done('printer.update', itemId, await updatePrinter(itemId, body || {}));
        if (method === 'DELETE') return done('printer.delete', itemId, await deletePrinter(itemId));
      }

      // ── xodimlar (ofitsiantlar) ──
      if (path === '/staff/pins' && method === 'GET') return done('staff.pins.view', '', { pins: await staffPins() }); // har ko'rish jurnalga yoziladi
      if (section === 'staff' && !itemId && method === 'GET') return json({ items: await listStaff(), customers: await countCustomers() });
      // Xodim qo'shish: ism + lavozim (+ ixtiyoriy telefon) → darhol yagona 4 xonali PIN (raqam bilan hisob bo'lsa — o'sha xodim qilinadi)
      if (section === 'staff' && !itemId && method === 'POST') {
        const role = STAFF_ROLES.includes(body.role) ? body.role : 'waiter';
        if (body.noPin) {
          const s = await setRoleByPhone(body.phone, role);
          return done('staff.add', `${s.phone} ${role}`, { item: s });
        }
        const r = await createPasswordStaff({ phone: body.phone, name: body.name, role, pin: body.pin });
        return done('staff.create', `${r.item.name}${r.item.phone ? ` ${r.item.phone}` : ''} ${role} (PIN)`, r);
      }
      if (section === 'staff' && itemId && path.split('/')[3] === 'perms' && method === 'PUT') {
        return done('staff.perms', itemId, await saveStaffPerms(itemId, body?.perms));
      }
      if (section === 'staff' && itemId && path.split('/')[3] === 'name' && method === 'PUT') {
        return done('staff.name', itemId, { name: await renameCustomer(itemId, body?.name) });
      }
      if (section === 'staff' && itemId && path.split('/')[3] === 'role' && method === 'PUT') {
        const role = STAFF_ROLES.includes(body?.role) ? body.role : '';
        if (!role) throw new AppError(400, 'Lavozimni tanlang.');
        return done('staff.role', `${itemId} ${role}`, { item: await setRoleById(itemId, role) });
      }
      // Ruxsatlar: lavozim bo'yicha
      if (path === '/permissions' && method === 'GET') return json({ groups: PERMS, roles: await getRolePerms(), defaults: ROLE_DEFAULTS });
      if (path === '/permissions' && method === 'PUT') return done('permissions.save', '', { roles: await saveRolePerms(body) });
      // To'lov turlari va smena qoidasi
      if (path === '/payments' && method === 'GET') return json({ methods: await getPayments(), shift: await getShiftConfig() });
      if (path === '/payments' && method === 'PUT') {
        const out = {};
        if (body?.methods) out.methods = await savePayments(body);
        if (body?.shift) out.shift = await saveShiftConfig(body.shift);
        return done('payments.save', Object.keys(out).join(','), { methods: await getPayments(), shift: await getShiftConfig() });
      }
      // Ombor: mahsulotlar, ta'minotchilar, hisobot
      if (path === '/stock' && method === 'GET') {
        // avval menyu bilan moslanadi: menyudagi har bir ichimlik/sigaret omborda ham bo'lsin
        const sync = await ensureMenuStock().catch((e) => ({ error: e.message }));
        return json({ products: await listProducts({ all: true }), suppliers: await listSuppliers({ all: true }), units: UNITS, today: stockToday(), sync });
      }
      if (path === '/stock/products' && method === 'POST') return done('stock.product', body?.name || '', { item: await saveProduct('', body) });
      if (path.startsWith('/stock/products/') && method === 'PUT') return done('stock.product', path.split('/')[3], { item: await saveProduct(path.split('/')[3], body) });
      if (path === '/stock/suppliers' && method === 'POST') return done('stock.supplier', body?.name || '', { item: await saveSupplier('', body) });
      if (path.startsWith('/stock/suppliers/') && method === 'PUT') return done('stock.supplier', path.split('/')[3], { item: await saveSupplier(path.split('/')[3], body) });
      // Ishchilar xarajati (admin: ko'rish, ishchi qo'shish/tahrirlash, istalgan yozuvni o'chirish)
      if (path === '/workers' && method === 'GET') return json(await listWorkers({ month: url.searchParams.get('month') }));
      if (path === '/workers' && method === 'POST') return done('worker.add', body?.name || '', { item: await saveWorker('', body) });
      if (/^\/workers\/w[a-z0-9]+$/.test(path) && method === 'PUT') return done('worker.edit', path.split('/')[2], { item: await saveWorker(path.split('/')[2], body) });
      if (path.startsWith('/workers/') && path.endsWith('/expenses') && method === 'GET') return json(await workerExpenses(decodeURIComponent(path.split('/')[2]), { month: url.searchParams.get('month') }));
      if (path.startsWith('/staff-expenses/') && method === 'DELETE') return done('staff.expense.delete', path.split('/')[2], await deleteExpense(path.split('/')[2], { admin: true }));
      // Tayyor ta'minotchilar: Coca-Cola, Сочная Долина, Lal Anar, Sayhun, Shahrisabz, sigaretalar — ombor + menyu
      if (path === '/stock/preset' && method === 'GET') return json(supplierPresetSummary());
      if (path === '/stock/preset' && method === 'POST') {
        const r = await applySupplierPreset();
        // menyu o'zgardi — sayt va xodim menyusi darhol yangisini ko'rsin
        clearOwnMemory();
        clearMenuMemory();
        return done('stock.preset', `${r.suppliersAdded} ta’minotchi, ${r.productsAdded} mahsulot, menyuga ${r.menuAdded}`, r);
      }
      if (path === '/stock/report' && method === 'GET') {
        await ensureMenuStock().catch(() => {});
        return json({ report: await stockReport(url.searchParams.get('day')) });
      }
      if (path === '/stock/moves' && method === 'GET') return json({ items: await listMoves({ days: url.searchParams.get('days') || 30 }) });
      if (path.startsWith('/stock/moves/') && method === 'DELETE') return done('stock.move.delete', path.split('/')[3], await deleteMove(path.split('/')[3], { name: 'Admin' }, { admin: true }));
      if (path === '/shifts' && method === 'GET') return json({ items: await listShifts(30), current: await currentShiftId() });
      if (section === 'shifts' && itemId && method === 'GET') return json({ shift: await shiftReport(itemId) });
      if (section === 'staff' && itemId && path.split('/')[3] === 'password') {
        if (method === 'POST') {
          const r = await setStaffPassword(itemId, body?.password);
          return done('staff.password', itemId, r);
        }
        if (method === 'DELETE') return done('staff.password.clear', itemId, await clearStaffPassword(itemId));
      }

      // ── ishxona tarmog'i (parol bilan kirish faqat shu yerdan) ──
      if (path === '/workplace' && method === 'GET') return json(await workplaceForAdmin(ip));
      if (path === '/workplace' && method === 'PUT') return done('workplace.save', `enabled=${Boolean(body?.enabled)}`, await saveWorkplace(body || {}, ip));
      if (path === '/workplace/networks' && method === 'POST') {
        const r = await addNetwork(body || {}, ip);
        return done('workplace.add', body?.ip || ip, r);
      }
      if (path.startsWith('/workplace/networks/') && method === 'DELETE') {
        const net = path.slice('/workplace/networks/'.length);
        return done('workplace.remove', net, await removeNetwork(net, ip));
      }
      if (section === 'staff' && itemId && method === 'DELETE') {
        const s = await setRoleById(itemId, 'customer');
        return done('staff.remove', s.phone, { item: s });
      }

      // ── rasm yuklash ──
      if (path === '/media' && method === 'POST') {
        const r = await saveImage(body.dataUrl);
        return done('media.upload', r.id, r);
      }

      return json({ error: 'Topilmadi' }, 404);
    } catch (e) {
      return errorResponse(e, route);
    }
  };
}
