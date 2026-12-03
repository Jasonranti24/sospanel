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
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET — Google OAuth 2.0 credentials
 *                   (Google Cloud Console; redirect URI:
 *                   https://sospanel.onrender.com/auth/google/callback).
 *                   Tanpa ini, login Google belum aktif; daftar/login username
 *                   tetap bisa dipakai.
 *
 * Data disimpan di file JSON lokal (data/). Di Render free tier disk bersifat
 * ephemeral: data hilang saat redeploy/restart. Untuk produksi serius, pindah
 * ke database (mis. Render Postgres / key-value store).
 */
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PIN = process.env.ADMIN_PIN || '123456';
const MTP_API_URL = process.env.MTP_API_URL || 'https://morethanpanel.com/api/v2';
const MTP_API_KEY = process.env.MTP_API_KEY || '';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const SEED_DIR = path.join(ROOT, 'seed');
const PUBLIC_DIR = path.join(ROOT, 'public');

const ORDER_STATUSES = ['Pending', 'Processing', 'Completed', 'Cancelled'];
const FINAL_STATUSES = ['Completed', 'Cancelled'];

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
  const topupsFile = path.join(DATA_DIR, 'topups.json');
  if (!fs.existsSync(servicesFile)) {
    const seed = loadJson(path.join(SEED_DIR, 'services.json'), []);
    saveJson(servicesFile, seed);
  }
  if (!fs.existsSync(settingsFile)) {
    const seed = loadJson(path.join(SEED_DIR, 'settings.json'), {});
    saveJson(settingsFile, seed);
  }
  if (!fs.existsSync(ordersFile)) saveJson(ordersFile, []);
  if (!fs.existsSync(topupsFile)) saveJson(topupsFile, []);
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
function getTopups() {
  return loadJson(path.join(DATA_DIR, 'topups.json'), []);
}
function setTopups(list) {
  saveJson(path.join(DATA_DIR, 'topups.json'), list);
}

/* ------------------------------------------------------------------ */
/* Pengguna & sesi (Google OAuth 2.0)                                   */
/* ------------------------------------------------------------------ */

function getUsers() {
  return loadJson(path.join(DATA_DIR, 'users.json'), []);
}
function setUsers(list) {
  saveJson(path.join(DATA_DIR, 'users.json'), list);
}

const SESSIONS = new Map(); // token -> { userId, expiresAt }
const OAUTH_STATES = new Map(); // state -> expiresAt (10 menit)

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function sessionUser(req) {
  const token = parseCookies(req).sospanel_session;
  if (!token) return null;
  const sess = SESSIONS.get(token);
  if (!sess || sess.expiresAt < Date.now()) {
    SESSIONS.delete(token);
    return null;
  }
  return getUsers().find((x) => x.id === sess.userId) || null;
}

function setSessionCookie(res, token, secure) {
  const maxAge = 30 * 24 * 3600;
  res.setHeader(
    'Set-Cookie',
    `sospanel_session=${token}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? '; Secure' : ''}`
  );
}

function isHttps(req) {
  return (req.headers['x-forwarded-proto'] || 'http') === 'https';
}

function publicUser(u) {
  return u
    ? { id: u.id, name: u.name, username: u.username || null, email: u.email || '', picture: u.picture || null }
    : null;
}

function hashPassword(password, saltHex) {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

function createSession(res, req, user) {
  const token = crypto.randomBytes(32).toString('hex');
  SESSIONS.set(token, { userId: user.id, expiresAt: Date.now() + 30 * 24 * 3600 * 1000 });
  setSessionCookie(res, token, isHttps(req));
}

function googleRedirectUri(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers.host || ('localhost:' + PORT);
  return proto + '://' + host + '/auth/google/callback';
}

function httpsJson(url, method, body, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = body ? new URLSearchParams(body).toString() : null;
    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname + u.search,
        method,
        headers: {
          ...(data ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(data) } : {}),
          ...(headers || {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(raw) });
          } catch (e) {
            reject(new Error('Bad response from Google'));
          }
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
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

function randomTopupCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += alphabet[crypto.randomInt(alphabet.length)];
  }
  return 'TOP-' + out;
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
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Body is not valid JSON'));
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
  let rel = urlPath === '/' ? 'index.html' : urlPath === '/topup' ? 'topup.html' : urlPath.replace(/^\/+/, '');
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
    sendJson(res, 401, { error: 'Unauthorized: admin login required' });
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
      return 'Completed';
    case 'canceled':
    case 'cancelled':
      return 'Cancelled';
    case 'partial':
    case 'in progress':
    case 'processing':
    case 'pending':
      return 'Processing';
    default:
      return 'Processing';
  }
}

/* Daftar referensi pemasok (info statis, bukan kredensial). */
const SUPPLIER_REFS = [
  { name: 'MoreThanPanel', url: 'https://morethanpanel.com', note: 'Main supplier for this panel. 5,293 services, prices from $0.01/1K. Standard API v2.', api: true },
  { name: 'SMM8', url: 'https://smm8.com', note: 'Small trial balance per new account; API v2. 9,963 services.', api: true },
  { name: 'Viieagency', url: 'https://viieagency.com', note: '$0.02 test credit per new account + daily free spin. Free API.', api: true },
  { name: 'PRM4U', url: 'https://prm4u.com', note: '$0.05 every 24 hours via Telegram bot @prm4urobot. 1,900+ services.', api: true },
  { name: 'SMM PWR', url: 'https://smmpwr.com', note: '3,510 services, API v2. No free balance.', api: true },
  { name: 'neopanel.id', url: 'https://neopanel.id', note: 'Local supplier. IG from Rp134/1K, TikTok Rp288/1K. API v2.', api: true },
  { name: 'allmedsos.com', url: 'https://allmedsos.com', note: 'Local supplier. IG from Rp77/1K, TikTok from Rp81/1K. Order API.', api: true },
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

    /* --- Publik: statistik panel --- */
    if (m === 'GET' && p === '/api/stats') {
      const orders = getOrders();
      const monthAgo = Date.now() - 30 * 24 * 3600 * 1000;
      const activeOrders = orders.filter(
        (o) => o.status === 'Pending' || o.status === 'Processing'
      ).length;
      const spent30d = orders
        .filter((o) => new Date(o.createdAt).getTime() >= monthAgo)
        .reduce((a, o) => a + (Number(o.total) || 0), 0);
      return sendJson(res, 200, { activeOrders, totalOrders: orders.length, spent30d });
    }

    /* --- Auth: Google OAuth 2.0 --- */
    if (m === 'GET' && p === '/auth/google') {
      if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(
          '<h1>Google sign-in is not set up yet</h1>' +
            '<p>The panel owner needs to add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the Render environment variables.</p>' +
            '<p><a href="/">Back to sospanel</a></p>'
        );
      }
      const state = crypto.randomBytes(16).toString('hex');
      OAUTH_STATES.set(state, Date.now() + 10 * 60 * 1000);
      const authUrl =
        'https://accounts.google.com/o/oauth2/v2/auth?' +
        new URLSearchParams({
          client_id: GOOGLE_CLIENT_ID,
          redirect_uri: googleRedirectUri(req),
          response_type: 'code',
          scope: 'openid email profile',
          state,
          prompt: 'select_account',
        }).toString();
      res.writeHead(302, { Location: authUrl });
      return res.end();
    }
    if (m === 'GET' && p === '/auth/google/callback') {
      const code = u.searchParams.get('code');
      const state = u.searchParams.get('state');
      const err = u.searchParams.get('error');
      if (err || !code || !state || !OAUTH_STATES.has(state) || OAUTH_STATES.get(state) < Date.now()) {
        res.writeHead(302, { Location: '/?auth=failed' });
        return res.end();
      }
      OAUTH_STATES.delete(state);
      try {
        const redirectUri = googleRedirectUri(req);
        const tokenRes = await httpsJson('https://oauth2.googleapis.com/token', 'POST', {
          code,
          client_id: GOOGLE_CLIENT_ID,
          client_secret: GOOGLE_CLIENT_SECRET,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        });
        if (!tokenRes.json.access_token) throw new Error('Google did not return an access token');
        const me = await httpsJson('https://openidconnect.googleapis.com/v1/userinfo', 'GET', null, {
          Authorization: 'Bearer ' + tokenRes.json.access_token,
        });
        const profile = me.json;
        if (!profile.sub || !profile.email) throw new Error('Google did not return a profile');
        const users = getUsers();
        let user = users.find((x) => x.googleId === profile.sub);
        if (!user) {
          user = {
            id: 'u_' + crypto.randomBytes(8).toString('hex'),
            googleId: profile.sub,
            email: profile.email,
            name: profile.name || profile.email,
            picture: profile.picture || '',
            createdAt: new Date().toISOString(),
          };
          users.push(user);
          setUsers(users);
        } else {
          user.name = profile.name || user.name;
          user.picture = profile.picture || user.picture;
          setUsers(users);
        }
        const token = crypto.randomBytes(32).toString('hex');
        SESSIONS.set(token, { userId: user.id, expiresAt: Date.now() + 30 * 24 * 3600 * 1000 });
        setSessionCookie(res, token, redirectUri.startsWith('https://'));
        res.writeHead(302, { Location: '/' });
        return res.end();
      } catch (e) {
        res.writeHead(302, { Location: '/?auth=failed' });
        return res.end();
      }
    }
    if (m === 'GET' && p === '/api/me') {
      const user = sessionUser(req);
      return sendJson(res, 200, {
        user: publicUser(user),
        googleEnabled: !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET),
      });
    }
    if (m === 'POST' && p === '/api/logout') {
      const token = parseCookies(req).sospanel_session;
      if (token) SESSIONS.delete(token);
      res.setHeader('Set-Cookie', 'sospanel_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
      return sendJson(res, 200, { ok: true });
    }

    /* --- Auth lokal: daftar / login pakai username --- */
    if (m === 'POST' && p === '/api/register') {
      const body = await readBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        return sendJson(res, 400, { error: 'Username must be 3-20 characters: lowercase letters, numbers or _' });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { error: 'Enter a valid email address' });
      }
      if (password.length < 6 || password.length > 64) {
        return sendJson(res, 400, { error: 'Password must be at least 6 characters' });
      }
      const users = getUsers();
      if (users.some((x) => (x.username || '').toLowerCase() === username)) {
        return sendJson(res, 409, { error: 'Username is already taken' });
      }
      if (users.some((x) => (x.email || '').toLowerCase() === email)) {
        return sendJson(res, 409, { error: 'Email is already registered' });
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const user = {
        id: 'u_' + crypto.randomBytes(8).toString('hex'),
        username,
        name: username,
        email,
        picture: '',
        provider: 'local',
        salt,
        passwordHash: hashPassword(password, salt),
        createdAt: new Date().toISOString(),
      };
      users.push(user);
      setUsers(users);
      createSession(res, req, user);
      return sendJson(res, 201, { user: publicUser(user) });
    }
    if (m === 'POST' && p === '/api/login') {
      const body = await readBody(req);
      const identifier = String(body.identifier || body.username || '').trim().toLowerCase();
      const password = String(body.password || '');
      const users = getUsers();
      const user = users.find(
        (x) =>
          ((x.username || '').toLowerCase() === identifier ||
            (x.email || '').toLowerCase() === identifier) &&
          x.passwordHash
      );
      if (!user) return sendJson(res, 401, { error: 'Invalid username or password' });
      let ok = false;
      try {
        ok = crypto.timingSafeEqual(
          Buffer.from(hashPassword(password, user.salt), 'hex'),
          Buffer.from(user.passwordHash, 'hex')
        );
      } catch (e) {
        ok = false;
      }
      if (!ok) return sendJson(res, 401, { error: 'Invalid username or password' });
      createSession(res, req, user);
      return sendJson(res, 200, { user: publicUser(user) });
    }

    /* --- Publik: buat pesanan --- */
    if (m === 'POST' && p === '/api/orders') {
      const body = await readBody(req);
      const serviceId = String(body.serviceId || '').trim();
      const target = String(body.target || '').trim();
      const quantity = Number(body.quantity);
      const services = getServices();
      const svc = services.find((s) => s.id === serviceId && s.active !== false);
      if (!svc) return sendJson(res, 400, { error: 'Service not found / inactive' });
      if (!target || target.length > 500) {
        return sendJson(res, 400, { error: 'Target (link/username) is required' });
      }
      if (!Number.isInteger(quantity) || quantity < svc.min || quantity > svc.max) {
        return sendJson(res, 400, {
          error: `Quantity must be ${svc.min}–${svc.max} for this service`,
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
      if (!order) return sendJson(res, 404, { error: 'Order code not found' });
      return sendJson(res, 200, { order: publicOrder(order) });
    }

    /* --- Publik: buat top-up (halaman khusus /topup) --- */
    if (m === 'POST' && p === '/api/topups') {
      const body = await readBody(req);
      const amount = Number(body.amount);
      if (!Number.isInteger(amount) || amount < 10000 || amount > 10000000) {
        return sendJson(res, 400, { error: 'Top-up amount must be Rp10.000–Rp10.000.000' });
      }
      const topup = {
        code: randomTopupCode(),
        amount,
        status: 'Pending',
        paymentStatus: 'Unpaid',
        createdAt: new Date().toISOString(),
      };
      const topups = getTopups();
      topups.unshift(topup);
      setTopups(topups);
      return sendJson(res, 201, { topup });
    }

    /* --- Publik: cek top-up --- */
    if (m === 'GET' && p.startsWith('/api/topups/')) {
      const code = decodeURIComponent(p.slice('/api/topups/'.length)).toUpperCase().trim();
      const topup = getTopups().find((t) => t.code === code);
      if (!topup) return sendJson(res, 404, { error: 'Top-up code not found' });
      return sendJson(res, 200, { topup });
    }

    /* --- Admin: login PIN --- */
    if (m === 'POST' && p === '/api/admin/login') {
      const body = await readBody(req);
      if (!pinMatches(body.pin)) {
        return sendJson(res, 401, { error: 'Wrong PIN' });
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

      /* Daftar top-up (owner) */
      if (m === 'GET' && p === '/api/admin/topups') {
        return sendJson(res, 200, { topups: getTopups() });
      }

      /* Ubah status / status bayar top-up. */
      if (m === 'PATCH' && p.startsWith('/api/admin/topups/')) {
        const code = decodeURIComponent(p.slice('/api/admin/topups/'.length)).toUpperCase();
        const body = await readBody(req);
        const topups = getTopups();
        const topup = topups.find((t) => t.code === code);
        if (!topup) return sendJson(res, 404, { error: 'Top-up not found' });
        if (body.paymentStatus !== undefined) {
          if (!['Unpaid', 'Paid'].includes(body.paymentStatus)) {
            return sendJson(res, 400, { error: 'paymentStatus must be Unpaid/Paid' });
          }
          topup.paymentStatus = body.paymentStatus;
        }
        if (body.status !== undefined) {
          if (!['Pending', 'Completed', 'Cancelled'].includes(body.status)) {
            return sendJson(res, 400, { error: 'Invalid status' });
          }
          topup.status = body.status;
        }
        setTopups(topups);
        return sendJson(res, 200, { topup });
      }

      /* Ubah status / status bayar pesanan.
         When status changes to "Processing" dan layanan terpetakan ke MTP,
         order diteruskan ke pemasok (action add). Jika gagal, status
         TIDAK diubah agar owner bisa coba lagi. */
      if (m === 'PATCH' && p.startsWith('/api/admin/orders/')) {
        const code = decodeURIComponent(p.slice('/api/admin/orders/'.length)).toUpperCase();
        const body = await readBody(req);
        const orders = getOrders();
        const order = orders.find((o) => o.code === code);
        if (!order) return sendJson(res, 404, { error: 'Order not found' });

        if (body.paymentStatus !== undefined) {
          if (!['Unpaid', 'Paid'].includes(body.paymentStatus)) {
            return sendJson(res, 400, { error: 'paymentStatus must be Unpaid/Paid' });
          }
          order.paymentStatus = body.paymentStatus;
        }

        if (body.status !== undefined) {
          if (!ORDER_STATUSES.includes(body.status)) {
            return sendJson(res, 400, { error: 'Invalid status' });
          }
          if (body.status === 'Processing' && order.status !== 'Processing' && !order.mtpOrderId) {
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
                  error: 'Failed to forward to supplier, status unchanged: ' + err.message,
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
          return sendJson(res, 400, { error: 'id, name, and platform are required' });
        }
        if (services.some((s) => s.id === id)) {
          return sendJson(res, 400, { error: 'Service ID already in use' });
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
        if (!svc) return sendJson(res, 404, { error: 'Service not found' });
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

      return sendJson(res, 404, { error: 'Admin route not found' });
    }

    /* --- Statis / fallback --- */
    if (m === 'GET') return serveStatic(req, res);
    return sendJson(res, 405, { error: 'Method not supported' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: err.message || 'Server error' });
  }
});

bootstrap();
server.listen(PORT, () => {
  console.log(`sospanel running on http://localhost:${PORT}`);
  console.log(`MTP endpoint: ${MTP_API_URL} | API key: ${MTP_API_KEY ? 'set (env)' : 'NOT SET'}`);
  if (ADMIN_PIN === '123456') {
    console.log('WARNING: ADMIN_PIN is still the default "123456" — change it via env var!');
  }
});
