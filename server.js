/**
 * sospanel — panel reseller SMM (like / view / followers).
 * Pembayaran: QRIS only. Pemasok: MoreThanPanel API v2.
 *
 * TANPA dependency npm sama sekali (hanya modul bawaan Node >= 18).
 * Jalan dengan:  node server.js
 *
 * Konfigurasi lewat environment variable:
 *   PORT         — port HTTP (default 3000; Render mengisi otomatis)
 *   ADMIN_PIN    — PIN masuk menu Kelola (default "123456" — WAJIB diganti di Render)
 *   MTP_API_URL  — endpoint pemasok (default https://morethanpanel.com/api/v2)
 *   MTP_API_KEY  — API key MoreThanPanel (WAJIB diset di Render; TIDAK PERNAH
 *                   ditulis di kode/repo, dan TIDAK PERNAH dikirim ke frontend)
 *
 * Data disimpan di file JSON lokal (data/). Di Render free tier disk bersifat
 * ephemeral: data hilang saat redeploy/restart. Untuk produksi serius, pindah
 * ke database (mis. Render Postgres / key-value store).
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PIN = process.env.ADMIN_PIN || '123456';
const MTP_API_URL = process.env.MTP_API_URL || 'https://morethanpanel.com/api/v2';
const MTP_API_KEY = process.env.MTP_API_KEY || '';

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const SEED_DIR = path.join(ROOT, 'seed');
const PUBLIC_DIR = path.join(ROOT, 'public');

const ORDER_STATUSES = ['Pending', 'Diproses', 'Selesai', 'Dibatalkan'];
const FINAL_STATUSES = ['Selesai', 'Dibatalkan'];

/* ------------------------------------------------------------------ */
/* Penyimpanan JSON lokal                                             */
/* ------------------------------------------------------------------ */

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Tulis atomik: tulis file tmp lalu rename. */
function saveJson(file, data) {
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function bootstrap() {
  ensureDataDir();
  const servicesFile = path.join(DATA_DIR, 'services.json');
  const settingsFile = path.join(DATA_DIR, 'settings.json');
  const ordersFile = path.join(DATA_DIR, 'orders.json');
  if (!fs.existsSync(servicesFile)) {
    const seed = loadJson(path.join(SEED_DIR, 'services.json'), []);
    saveJson(servicesFile, seed);
  }
  if (!fs.existsSync(settingsFile)) {
    const seed = loadJson(path.join(SEED_DIR, 'settings.json'), {});
    saveJson(settingsFile, seed);
  }
  if (!fs.existsSync(ordersFile)) saveJson(ordersFile, []);
}

function getServices() {
  return loadJson(path.join(DATA_DIR, 'services.json'), []);
}
function setServices(list) {
  saveJson(path.join(DATA_DIR, 'services.json'), list);
}
function getSettings() {
  return loadJson(path.join(DATA_DIR, 'settings.json'), {});
}
function setSettings(s) {
  saveJson(path.join(DATA_DIR, 'settings.json'), s);
}
function getOrders() {
  return loadJson(path.join(DATA_DIR, 'orders.json'), []);
}
function setOrders(list) {
  saveJson(path.join(DATA_DIR, 'orders.json'), list);
}

/* ------------------------------------------------------------------ */
/* Util                                                                */
/* ------------------------------------------------------------------ */

function randomCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += alphabet[crypto.randomInt(alphabet.length)];
  }
  return 'SOS-' + out;
}

function publicOrder(o) {
  // Field yang boleh dilihat customer. mtpOrderId tidak diekspos ke customer
  // biasa? Kode order MTP tidak sensitif, tapi tetap disembunyikan.
  const { mtpOrderId, ...rest } = o;
  return rest;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        req.destroy();
        reject(new Error('Body terlalu besar'));
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Body bukan JSON valid'));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  let rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Tidak ditemukan');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    });
    res.end(data);
  });
}

/* ------------------------------------------------------------------ */
/* Auth admin (PIN -> token in-memory)                                 */
/* ------------------------------------------------------------------ */

const adminTokens = new Map(); // token -> expiresAt (ms)
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function pinMatches(input) {
  const a = Buffer.from(String(input || ''));
  const b = Buffer.from(ADMIN_PIN);
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function requireAdmin(req, res) {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const exp = adminTokens.get(token);
  if (!token || !exp || exp < Date.now()) {
    if (token) adminTokens.delete(token);
    sendJson(res, 401, { error: 'Unauthorized: login admin dulu' });
    return null;
  }
  return token;
}

/* ------------------------------------------------------------------ */
/* MoreThanPanel API v2                                                */
/* ------------------------------------------------------------------ */

/**
 * Panggil MTP API v2. Key dikirim sebagai field `key` di POST body
 * (sesuai dokumentasi resmi MTP: tidak ada header auth).
 * Key TIDAK PERNAH dikembalikan ke client dalam bentuk apa pun.
 */
async function mtpCall(params) {
  if (!MTP_API_KEY) {
    const e = new Error('MTP_API_KEY belum diset di environment server');
    e.code = 'MTP_NO_KEY';
    throw e;
  }
  const body = new URLSearchParams({ key: MTP_API_KEY, ...params });
  let res;
  try {
    res = await fetch(MTP_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (err) {
    const e = new Error('Tidak bisa menghubungi ' + MTP_API_URL + ': ' + err.message);
    e.code = 'MTP_UNREACHABLE';
    throw e;
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    const e = new Error('Respons pemasok bukan JSON (' + res.status + ')');
    e.code = 'MTP_BAD_RESPONSE';
    throw e;
  }
  if (json && typeof json === 'object' && json.error) {
    const e = new Error('Pemasok: ' + json.error);
    e.code = 'MTP_ERROR';
    throw e;
  }
  return json;
}

function mapMtpStatus(mtpStatus) {
  switch (String(mtpStatus || '').toLowerCase()) {
    case 'completed':
      return 'Selesai';
    case 'canceled':
    case 'cancelled':
      return 'Dibatalkan';
    case 'partial':
    case 'in progress':
    case 'processing':
    case 'pending':
      return 'Diproses';
    default:
      return 'Diproses';
  }
}

/* Daftar referensi pemasok (info statis, bukan kredensial). */
const SUPPLIER_REFS = [
  { name: 'MoreThanPanel', url: 'https://morethanpanel.com', note: 'Pemasok utama panel ini. 5.293 layanan, harga dari $0,01/1K. API v2 standar.', api: true },
  { name: 'SMM8', url: 'https://smm8.com', note: 'Trial balance kecil tiap akun baru; API v2. 9.963 layanan.', api: true },
  { name: 'Viieagency', url: 'https://viieagency.com', note: '$0,02 test credit per akun baru + daily free spin. API gratis.', api: true },
  { name: 'PRM4U', url: 'https://prm4u.com', note: '$0,05 tiap 24 jam via bot Telegram @prm4urobot. 1.900+ layanan.', api: true },
  { name: 'SMM PWR', url: 'https://smmpwr.com', note: '3.510 layanan, API v2. Tidak ada saldo gratis.', api: true },
  { name: 'neopanel.id', url: 'https://neopanel.id', note: 'Pemasok lokal. IG dari Rp134/1K, TikTok Rp288/1K. API v2.', api: true },
  { name: 'allmedsos.com', url: 'https://allmedsos.com', note: 'Pemasok lokal. IG dari Rp77/1K, TikTok dari Rp81/1K. API order.', api: true },
];

/* ------------------------------------------------------------------ */
/* HTTP routing                                                        */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    const m = req.method;

    /* --- Publik: katalog & pengaturan --- */
    if (m === 'GET' && p === '/api/services') {
      const list = getServices().filter((s) => s.active !== false);
      return sendJson(res, 200, { services: list });
    }
    if (m === 'GET' && p === '/api/settings') {
      const s = getSettings();
      return sendJson(res, 200, {
        panelName: s.panelName || 'sospanel',
        announcement: s.announcement || '',
        paymentText: s.paymentText || '',
        waNumber: s.waNumber || '',
      });
    }
    if (m === 'GET' && p === '/api/suppliers') {
      return sendJson(res, 200, { suppliers: SUPPLIER_REFS });
    }

    /* --- Publik: buat pesanan --- */
    if (m === 'POST' && p === '/api/orders') {
      const body = await readBody(req);
      const serviceId = String(body.serviceId || '').trim();
      const target = String(body.target || '').trim();
      const quantity = Number(body.quantity);
      const services = getServices();
      const svc = services.find((s) => s.id === serviceId && s.active !== false);
      if (!svc) return sendJson(res, 400, { error: 'Layanan tidak ditemukan / tidak aktif' });
      if (!target || target.length > 500) {
        return sendJson(res, 400, { error: 'Target (link/username) wajib diisi' });
      }
      if (!Number.isInteger(quantity) || quantity < svc.min || quantity > svc.max) {
        return sendJson(res, 400, {
          error: `Jumlah harus ${svc.min}–${svc.max} untuk layanan ini`,
        });
      }
      const total = Math.round((svc.price * quantity) / 1000);
      const order = {
        code: randomCode(),
        serviceId: svc.id,
        serviceName: svc.name,
        platform: svc.platform,
        target,
        quantity,
        total,
        status: 'Pending',
        paymentStatus: 'Unpaid',
        mtpOrderId: null,
        mtpStatus: null,
        createdAt: new Date().toISOString(),
      };
      const orders = getOrders();
      orders.unshift(order);
      setOrders(orders);
      return sendJson(res, 201, { order: publicOrder(order) });
    }

    /* --- Publik: cek pesanan --- */
    if (m === 'GET' && p.startsWith('/api/orders/')) {
      const code = decodeURIComponent(p.slice('/api/orders/'.length)).toUpperCase().trim();
      const order = getOrders().find((o) => o.code === code);
      if (!order) return sendJson(res, 404, { error: 'Kode pesanan tidak ditemukan' });
      return sendJson(res, 200, { order: publicOrder(order) });
    }

    /* --- Admin: login PIN --- */
    if (m === 'POST' && p === '/api/admin/login') {
      const body = await readBody(req);
      if (!pinMatches(body.pin)) {
        return sendJson(res, 401, { error: 'PIN salah' });
      }
      const token = crypto.randomBytes(32).toString('hex');
      adminTokens.set(token, Date.now() + TOKEN_TTL_MS);
      return sendJson(res, 200, { token, expiresInMs: TOKEN_TTL_MS });
    }

    /* --- Semua route /api/admin/* di bawah ini butuh token --- */
    if (p.startsWith('/api/admin/')) {
      if (!requireAdmin(req, res)) return;

      /* Daftar pesanan (owner) */
      if (m === 'GET' && p === '/api/admin/orders') {
        return sendJson(res, 200, { orders: getOrders() });
      }

      /* Ubah status / status bayar pesanan.
         Saat status diubah ke "Diproses" dan layanan terpetakan ke MTP,
         order diteruskan ke pemasok (action add). Jika gagal, status
         TIDAK diubah agar owner bisa coba lagi. */
      if (m === 'PATCH' && p.startsWith('/api/admin/orders/')) {
        const code = decodeURIComponent(p.slice('/api/admin/orders/'.length)).toUpperCase();
        const body = await readBody(req);
        const orders = getOrders();
        const order = orders.find((o) => o.code === code);
        if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan' });

        if (body.paymentStatus !== undefined) {
          if (!['Unpaid', 'Paid'].includes(body.paymentStatus)) {
            return sendJson(res, 400, { error: 'paymentStatus harus Unpaid/Paid' });
          }
          order.paymentStatus = body.paymentStatus;
        }

        if (body.status !== undefined) {
          if (!ORDER_STATUSES.includes(body.status)) {
            return sendJson(res, 400, { error: 'Status tidak valid' });
          }
          if (body.status === 'Diproses' && order.status !== 'Diproses' && !order.mtpOrderId) {
            const services = getServices();
            const svc = services.find((s) => s.id === order.serviceId);
            if (svc && svc.mtpServiceId && MTP_API_KEY) {
              try {
                const result = await mtpCall({
                  action: 'add',
                  service: String(svc.mtpServiceId),
                  link: order.target,
                  quantity: String(order.quantity),
                });
                order.mtpOrderId = result.order ?? null;
                order.mtpStatus = 'Pending';
              } catch (err) {
                return sendJson(res, 502, {
                  error: 'Gagal meneruskan ke pemasok, status tidak diubah: ' + err.message,
                });
              }
            }
          }
          order.status = body.status;
        }

        setOrders(orders);
        return sendJson(res, 200, { order });
      }

      /* CRUD layanan */
      if (m === 'GET' && p === '/api/admin/services') {
        return sendJson(res, 200, { services: getServices() });
      }
      if (m === 'POST' && p === '/api/admin/services') {
        const body = await readBody(req);
        const services = getServices();
        const id = String(body.id || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, '-');
        if (!id || !body.name || !body.platform) {
          return sendJson(res, 400, { error: 'id, name, dan platform wajib diisi' });
        }
        if (services.some((s) => s.id === id)) {
          return sendJson(res, 400, { error: 'ID layanan sudah dipakai' });
        }
        const svc = {
          id,
          name: String(body.name),
          platform: String(body.platform),
          description: String(body.description || ''),
          price: Math.max(0, Number(body.price) || 0),
          min: Math.max(1, Number(body.min) || 1),
          max: Math.max(1, Number(body.max) || 1),
          active: body.active !== false,
          mtpServiceId: body.mtpServiceId ? Number(body.mtpServiceId) : null,
        };
        services.push(svc);
        setServices(services);
        return sendJson(res, 201, { service: svc });
      }
      if ((m === 'PUT' || m === 'PATCH') && p.startsWith('/api/admin/services/')) {
        const id = decodeURIComponent(p.slice('/api/admin/services/'.length));
        const body = await readBody(req);
        const services = getServices();
        const svc = services.find((s) => s.id === id);
        if (!svc) return sendJson(res, 404, { error: 'Layanan tidak ditemukan' });
        if (body.name !== undefined) svc.name = String(body.name);
        if (body.platform !== undefined) svc.platform = String(body.platform);
        if (body.description !== undefined) svc.description = String(body.description);
        if (body.price !== undefined) svc.price = Math.max(0, Number(body.price) || 0);
        if (body.min !== undefined) svc.min = Math.max(1, Number(body.min) || 1);
        if (body.max !== undefined) svc.max = Math.max(1, Number(body.max) || 1);
        if (body.active !== undefined) svc.active = body.active !== false;
        if (body.mtpServiceId !== undefined) {
          svc.mtpServiceId = body.mtpServiceId ? Number(body.mtpServiceId) : null;
        }
        setServices(services);
        return sendJson(res, 200, { service: svc });
      }
      if (m === 'DELETE' && p.startsWith('/api/admin/services/')) {
        const id = decodeURIComponent(p.slice('/api/admin/services/'.length));
        const services = getServices().filter((s) => s.id !== id);
        setServices(services);
        return sendJson(res, 200, { ok: true });
      }

      /* Pengaturan */
      if (m === 'GET' && p === '/api/admin/settings') {
        return sendJson(res, 200, { settings: getSettings() });
      }
      if (m === 'PUT' && p === '/api/admin/settings') {
        const body = await readBody(req);
        const s = getSettings();
        if (body.announcement !== undefined) s.announcement = String(body.announcement);
        if (body.paymentText !== undefined) s.paymentText = String(body.paymentText);
        if (body.waNumber !== undefined) s.waNumber = String(body.waNumber);
        if (body.panelName !== undefined) s.panelName = String(body.panelName);
        setSettings(s);
        return sendJson(res, 200, { settings: s });
      }

      /* --- Pemasok MoreThanPanel --- */
      if (m === 'POST' && p === '/api/admin/mtp/test') {
        try {
          const result = await mtpCall({ action: 'balance' });
          return sendJson(res, 200, {
            ok: true,
            balance: result.balance ?? null,
            currency: result.currency ?? 'USD',
            configured: true,
          });
        } catch (err) {
          return sendJson(res, 502, { ok: false, error: err.message });
        }
      }
      if (m === 'GET' && p === '/api/admin/mtp/services') {
        try {
          const result = await mtpCall({ action: 'services' });
          const list = Array.isArray(result) ? result : [];
          return sendJson(res, 200, { services: list, count: list.length });
        } catch (err) {
          return sendJson(res, 502, { error: err.message });
        }
      }
      if (m === 'POST' && p === '/api/admin/mtp/poll') {
        try {
          const orders = getOrders();
          const open = orders.filter(
            (o) => o.mtpOrderId && !FINAL_STATUSES.includes(o.status)
          );
          if (open.length === 0) {
            return sendJson(res, 200, { polled: 0, updated: [] });
          }
          const ids = open.map((o) => String(o.mtpOrderId)).join(',');
          const result = await mtpCall({ action: 'status', orders: ids });
          const updated = [];
          for (const o of open) {
            const st = result[String(o.mtpOrderId)];
            if (st && !st.error) {
              o.mtpStatus = st.status || o.mtpStatus;
              const mapped = mapMtpStatus(st.status);
              if (mapped !== o.status) {
                o.status = mapped;
                updated.push({ code: o.code, mtpOrderId: o.mtpOrderId, status: o.status });
              }
            }
          }
          setOrders(orders);
          return sendJson(res, 200, { polled: open.length, updated });
        } catch (err) {
          return sendJson(res, 502, { error: err.message });
        }
      }

      return sendJson(res, 404, { error: 'Route admin tidak ditemukan' });
    }

    /* --- Statis / fallback --- */
    if (m === 'GET') return serveStatic(req, res);
    return sendJson(res, 405, { error: 'Method tidak didukung' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: err.message || 'Server error' });
  }
});

bootstrap();
server.listen(PORT, () => {
  console.log(`sospanel jalan di http://localhost:${PORT}`);
  console.log(`MTP endpoint: ${MTP_API_URL} | API key: ${MTP_API_KEY ? 'terpasang (env)' : 'BELUM DISET'}`);
  if (ADMIN_PIN === '123456') {
    console.log('PERINGATAN: ADMIN_PIN masih default "123456" — ganti lewat env var!');
  }
});
