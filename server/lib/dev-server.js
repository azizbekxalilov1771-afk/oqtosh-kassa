// Lokal ishga tushirish (Termux / kompyuter): ommaviy sayt va admin sayt ikki xil portda.
// Netlify'dagi funksiyalar bilan aynan bir xil kodni ishlatadi, qo'shimcha paketsiz.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './api.js';
import { createAdminApi } from './admin-api.js';
import { getConfig } from './config.js';
import { tgCall, loginBot } from './telegram.js';
import { handleTelegramUpdate } from './bot.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
};

// Netlify _headers faylini lokalda ham qo'llaymiz (CSP va boshqalar)
async function loadHeaders(publicDir) {
  try {
    const raw = await readFile(path.join(publicDir, '_headers'), 'utf8');
    const headers = {};
    for (const line of raw.split('\n')) {
      const m = /^\s+([\w-]+):\s*(.+)$/.exec(line);
      if (m) headers[m[1]] = m[2].trim();
    }
    return headers;
  } catch {
    return {};
  }
}

// mounts: [{ prefix: '/xodim/', dir }] — boshqa papkani shu yo'l ostida ko'rsatish (o'z _headers'i bilan)
function createServer({ publicDir, isApi, handler, mounts = [] }) {
  const headersPromise = loadHeaders(publicDir);
  const mountHeaders = mounts.map((m) => loadHeaders(m.dir));
  return http.createServer(async (req, res) => {
    let extra = await headersPromise;
    let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let dir = publicDir;
    if (isApi(urlPath)) {
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      const request = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, {
        method: req.method, headers: req.headers,
        body: hasBody ? Readable.toWeb(req) : undefined, duplex: hasBody ? 'half' : undefined,
      });
      const response = await handler(request, { ip: req.socket.remoteAddress });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const mi = mounts.findIndex((m) => urlPath.startsWith(m.prefix));
    if (mi >= 0) {
      dir = mounts[mi].dir;
      extra = await mountHeaders[mi];
      urlPath = `/${urlPath.slice(mounts[mi].prefix.length)}`;
    }
    let file = path.normalize(path.join(dir, urlPath));
    if (!file.startsWith(dir) || path.basename(file) === '_headers') return res.writeHead(403).end();
    try {
      if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
      const body = await readFile(file);
      res.writeHead(200, { ...extra, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Topilmadi');
    }
  });
}

// Lokal sinov uchun bot: Telegram localhost'ga webhook yubora olmaydi, shuning uchun
// TELEGRAM_POLLING=true bo'lsa yangilanishlarni o'zimiz so'rab olamiz (getUpdates).
// Haqiqiy saytda webhook ulangan bo'lsa, polling ishlamaydi — avval admin panelda webhook'ni o'chiring.
async function pollTelegram(siteUrl) {
  let offset = 0;
  let warned = '';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (;;) {
    const cfg = loginBot(await getConfig().catch(() => ({})));
    if (!cfg.telegramBotToken) {
      await sleep(5_000);
      continue;
    }
    try {
      const updates = await tgCall(cfg, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'my_chat_member'] }, 35_000);
      warned = '';
      for (const u of updates) {
        offset = u.update_id + 1;
        await handleTelegramUpdate(u, { siteUrl }).catch((e) => console.error('[bot]', e.message));
      }
    } catch (e) {
      const msg = e.status === 409 ? 'Bot webhook’ga ulangan — lokal polling to‘xtatildi. Admin panel → Kalitlar → “Webhook’ni o‘chirish”.' : `Telegram polling: ${e.message}`;
      if (warned !== msg) console.warn(msg);
      warned = msg;
      await sleep(e.status === 409 ? 60_000 : 5_000);
    }
  }
}

export function startDevServers({ sitePort = 3000, adminPort = 3001, verifier, telegramPolling = false } = {}) {
  if (telegramPolling) {
    console.log('Telegram bot: lokal polling yoqilgan');
    pollTelegram(`http://localhost:${sitePort}`);
  }
  const adminApi = createAdminApi({ verifier });
  const site = createServer({ publicDir: path.join(ROOT, 'site/public'), isApi: (p) => p.startsWith('/api/'), handler: handleApi });
  // Admin sayt: admin panel + xodim sahifalari (/xodim/ — Netlify'da deploy paytida site/public'dan yig'iladi)
  const staffApi = (request, ctx) => handleApi(request, { ...ctx, scope: 'staff' });
  const admin = createServer({
    publicDir: path.join(ROOT, 'admin/public'),
    isApi: (p) => p.startsWith('/admin-api/') || p.startsWith('/api/'),
    handler: (request, ctx) => {
      const p = new URL(request.url).pathname;
      return p.startsWith('/admin-api/') || p.startsWith('/api/media/') ? adminApi(request, ctx) : staffApi(request, ctx);
    },
    mounts: [{ prefix: '/xodim/', dir: path.join(ROOT, 'site/public') }],
  });
  site.listen(sitePort, () => console.log(`Sayt:        http://localhost:${sitePort}`));
  admin.listen(adminPort, () => console.log(`Admin panel: http://localhost:${adminPort}`));
  return { site, admin };
}
