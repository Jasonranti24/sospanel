/* sospanel — frontend (vanilla JS, no framework) */
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const rupiah = (n) => 'Rp' + Number(n || 0).toLocaleString('en-US');

const PLATFORM_META = {
  Instagram: { img: '/img/instagram.svg', color: '#E1306C', tile: 'linear-gradient(45deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888)' },
  TikTok: { img: '/img/tiktok.svg', color: '#000000', tile: '#000000' },
  YouTube: { img: '/img/youtube.svg', color: '#FF0000', tile: '#FF0000' },
  Facebook: { img: '/img/facebook.svg', color: '#1877F2', tile: '#1877F2' },
  X: { img: '/img/x.svg', color: '#000000', tile: '#000000' },
  Telegram: { img: '/img/telegram.svg', color: '#229ED9', tile: '#229ED9' },
  Spotify: { img: '/img/spotify.svg', color: '#1DB954', tile: '#1DB954' },
};
const metaFor = (p) => PLATFORM_META[p] || { img: '', color: '#1565d8', tile: '#1565d8' };

let SERVICES = [];
let SETTINGS = {};
let CAT = 'All';
let SUBCAT = '';
let QUERY = '';
let FAV_ONLY = false;
let FAVS = new Set(JSON.parse(localStorage.getItem('sospanel_favs') || '[]'));
let SELECTED = null;
let ADMIN_TOKEN = localStorage.getItem('sospanel_admin_token') || '';

async function api(path, opts) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(opts && opts.headers ? opts.headers : {}) },
    ...(opts || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}
function adminHeaders() {
  return { Authorization: 'Bearer ' + ADMIN_TOKEN };
}
function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}
function svcType(s) {
  return s.name.startsWith(s.platform + ' ') ? s.name.slice(s.platform.length + 1) : s.name;
}
function saveFavs() {
  localStorage.setItem('sospanel_favs', JSON.stringify([...FAVS]));
}

/* ---------------- Tabs / bottom nav ---------------- */
function showTab(id) {
  $$('.tab').forEach((t) => t.classList.remove('active'));
  const el = $('#tab-' + id);
  if (el) el.classList.add('active');
  $$('.bottomnav button').forEach((b) =>
    b.classList.toggle('active', b.dataset.nav === id || (id === 'katalog' && b.dataset.nav === 'order'))
  );
  window.scrollTo({ top: 0 });
}
$$('.bottomnav button').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.dataset.href) return; // handled by the data-href handler below
    const nav = b.dataset.nav;
    if (nav === 'order') {
      showTab('katalog');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    showTab(nav);
  })
);
function flashAnnouncement(text) {
  const el = $('#announcement');
  el.textContent = text;
  el.hidden = false;
  setTimeout(() => { el.hidden = true; }, 6000);
}
function gotoTab(id) {
  closeDrawer();
  if (id === 'supplier') {
    showTab('kelola');
    if (ADMIN_TOKEN) {
      $$('.admin-nav [data-admin]').forEach((x) => x.classList.remove('active'));
      const btn = $('.admin-nav [data-admin="supplier"]');
      if (btn) btn.classList.add('active');
      $$('.admin-panel').forEach((p) => (p.hidden = true));
      $('#admin-supplier').hidden = false;
    }
    return;
  }
  showTab(id);
}
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => gotoTab(b.dataset.goto)));
$$('[data-href]').forEach((b) =>
  b.addEventListener('click', () => { window.location.href = b.dataset.href; })
);
/* ---------------- Google sign-in ---------------- */
let ME = null;
function applyMe(user) {
  ME = user;
  const name = user ? user.name.split(' ')[0] : 'Guest';
  const greet = $('.greet');
  if (greet) greet.innerHTML = `Hello, <b>${esc(name)}</b>`;
  const dg = $('.drawer-greet');
  if (dg) {
    dg.innerHTML = user
      ? `Hello, <b>${esc(name)}</b><span class="drawer-balance">${esc(user.email || (user.username ? '@' + user.username : ''))}</span>`
      : 'Hello, <b>Guest</b><span class="drawer-balance">Balance <b>Rp0</b></span>';
  }
  const reg = $('#registerBtn');
  if (reg) reg.textContent = user ? name : 'Register';
}
$('#footRegister').addEventListener('click', () => {
  if (!ME) openAuth('register');
});
$('#registerBtn').addEventListener('click', () => {
  if (ME) gotoTab('kelola');
  else openAuth('register');
});

/* ---------------- Auth modal (username / Google) ---------------- */
let AUTH_MODE = 'login';
let GOOGLE_ENABLED = false;
function openAuth(mode) {
  setAuthTab(mode || 'login');
  $('#authError').hidden = true;
  $('#authModal').hidden = false;
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('#authUsername').focus(), 50);
}
function closeAuth() {
  $('#authModal').hidden = true;
  document.body.style.overflow = '';
}
function setAuthTab(mode) {
  AUTH_MODE = mode;
  $('#authTitle').textContent = mode === 'register' ? 'Create account' : 'Login';
  $('#authTabLogin').classList.toggle('active', mode === 'login');
  $('#authTabRegister').classList.toggle('active', mode === 'register');
  $('#authSubmit').textContent = mode === 'register' ? 'Register' : 'Login';
  $('#authPassword').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
  $('#authUserLabel').textContent = mode === 'register' ? 'Username' : 'Username or Email';
  $('#authUsername').placeholder = mode === 'register' ? 'username' : 'username or email';
  $('#authUsername').maxLength = mode === 'register' ? 20 : 100;
  $('#authEmailWrap').hidden = mode !== 'register';
  $('#authError').hidden = true;
}
$('#authTabLogin').addEventListener('click', () => setAuthTab('login'));
$('#authTabRegister').addEventListener('click', () => setAuthTab('register'));
$('#authClose').addEventListener('click', closeAuth);
$('#authModal').addEventListener('click', (e) => { if (e.target.id === 'authModal') closeAuth(); });
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = $('#authUsername').value.trim();
  const password = $('#authPassword').value;
  const err = $('#authError');
  const btn = $('#authSubmit');
  err.hidden = true;
  btn.disabled = true;
  try {
    const body = { password };
    if (AUTH_MODE === 'register') {
      body.username = username;
      body.email = $('#authEmail').value.trim();
    } else {
      body.identifier = username;
    }
    const r = await api(AUTH_MODE === 'register' ? '/api/register' : '/api/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    applyMe(r.user || null);
    closeAuth();
    $('#authForm').reset();
  } catch (e2) {
    err.textContent = e2.message || 'Something went wrong';
    err.hidden = false;
  } finally {
    btn.disabled = false;
  }
});
$('#authGoogle').addEventListener('click', () => {
  if (GOOGLE_ENABLED) window.location.href = '/auth/google';
  else $('#authGoogleNote').hidden = false;
});

/* ---------------- Drawer menu ---------------- */
function openDrawer() {
  $('#menuDrawer').hidden = false;
  $('#menuOverlay').hidden = false;
  document.body.style.overflow = 'hidden';
}
function closeDrawer() {
  $('#menuDrawer').hidden = true;
  $('#menuOverlay').hidden = true;
  document.body.style.overflow = '';
}
$('#menuBtn').addEventListener('click', openDrawer);
$('#menuClose').addEventListener('click', closeDrawer);
$('#menuOverlay').addEventListener('click', closeDrawer);
$('#drawerLogout').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
  ADMIN_TOKEN = '';
  localStorage.removeItem('sospanel_admin_token');
  showAdmin(false);
  applyMe(null);
  closeDrawer();
  showTab('katalog');
});

/* ---------------- Catalog ---------------- */
async function loadPublic() {
  const [s, st, me] = await Promise.all([
    api('/api/services'),
    api('/api/settings'),
    api('/api/me').catch(() => ({ user: null })),
  ]);
  SERVICES = s.services || [];
  SETTINGS = st || {};
  applyMe(me.user || null);
  GOOGLE_ENABLED = !!me.googleEnabled;
  document.title = (SETTINGS.panelName || 'sospanel') + ' — Like, View & Followers';
  if (SETTINGS.announcement) {
    const el = $('#announcement');
    el.textContent = SETTINGS.announcement;
    el.hidden = false;
  }
  const wa = SETTINGS.waNumber || '';
  $('#resWa').href = '';
  $('#menuWa') && ($('#menuWa').href = `https://wa.me/${wa}`);
  $('#cardHelp').addEventListener('click', () => window.open(`https://wa.me/${wa}`, '_blank'));
  renderCats();
  renderGrid();
  loadStats();
}

async function loadStats() {
  try {
    const st = await api('/api/stats');
    $('#statActive').textContent = st.activeOrders ?? 0;
    $('#statTotal').textContent = st.totalOrders ?? 0;
    $('#statSpent').textContent = rupiah(st.spent30d ?? 0);
  } catch (e) { /* stats stay 0 */ }
}

function platforms() {
  return [...new Set(SERVICES.map((s) => s.platform))];
}
function typesFor(platform) {
  return [...new Set(SERVICES.filter((s) => s.platform === platform).map(svcType))];
}

function renderCats() {
  const cats = ['All', ...platforms()];
  $('#catChips').innerHTML = cats
    .map((c) => {
      const m = c === 'All' ? null : metaFor(c);
      const inner = c === 'All'
        ? '<span class="all-letter">S</span>'
        : `<img src="${m.img}" alt="${esc(c)}">`;
      return `<button class="cat-item ${c === CAT ? 'active' : ''}" data-cat="${esc(c)}">
        <span class="cat-circle">${inner}</span>
        <span class="cat-label">${esc(c)}</span>
      </button>`;
    })
    .join('');
  $$('#catChips .cat-item').forEach((b) =>
    b.addEventListener('click', () => {
      CAT = b.dataset.cat;
      SUBCAT = '';
      renderCats();
      renderGrid();
    })
  );
  renderStripAndSubcat();
}

function renderStripAndSubcat() {
  let strip = $('#catStrip');
  let sub = $('#subcatRow');
  if (CAT === 'All') {
    if (strip) strip.remove();
    if (sub) sub.remove();
    return;
  }
  if (!strip) {
    strip = document.createElement('div');
    strip.id = 'catStrip';
    strip.className = 'cat-strip';
    $('#catChips').after(strip);
  }
  if (!sub) {
    sub = document.createElement('div');
    sub.id = 'subcatRow';
    sub.className = 'subcat-row';
    strip.after(sub);
  }
  const cats = ['All', ...platforms()];
  strip.innerHTML =
    '<button class="strip-arrow" id="stripPrev">&lt;</button>' +
    cats
      .map((c) => {
        const m = c === 'All' ? null : metaFor(c);
        const inner = c === 'All'
          ? '<span class="all-letter small">S</span>'
          : `<img src="${m.img}" alt="${esc(c)}">`;
        return `<button class="strip-item ${c === CAT ? 'active' : ''}" data-cat="${esc(c)}">
          <span class="strip-circle">${inner}</span>
          <span class="strip-label">${esc(c)}</span>
        </button>`;
      })
      .join('') +
    '<button class="strip-arrow" id="stripNext">&gt;</button>';
  strip.querySelector('#stripPrev').addEventListener('click', () =>
    strip.scrollBy({ left: -220, behavior: 'smooth' }));
  strip.querySelector('#stripNext').addEventListener('click', () =>
    strip.scrollBy({ left: 220, behavior: 'smooth' }));
  $$('#catStrip .strip-item').forEach((b) =>
    b.addEventListener('click', () => {
      CAT = b.dataset.cat;
      SUBCAT = '';
      renderCats();
      renderGrid();
    })
  );
  const types = typesFor(CAT);
  const current = SUBCAT || 'All ' + CAT;
  sub.innerHTML = `
    <button class="subcat-pill" id="subcatPill" style="background:${metaFor(CAT).tile}">
      <span class="subcat-logo"><img src="${metaFor(CAT).img}" alt=""></span>
      <span class="subcat-text">${esc(CAT)} ${esc(SUBCAT || '— All Services')}</span>
      <span class="subcat-chev">&#9662;</span>
    </button>
    <div class="subcat-menu" id="subcatMenu" hidden>
      <button data-sub="">All Services</button>
      ${types.map((t) => `<button data-sub="${esc(t)}">${esc(t)}</button>`).join('')}
    </div>`;
  $('#subcatPill').addEventListener('click', (e) => {
    e.stopPropagation();
    $('#subcatMenu').hidden = !$('#subcatMenu').hidden;
  });
  $$('#subcatMenu button').forEach((b) =>
    b.addEventListener('click', () => {
      SUBCAT = b.dataset.sub;
      renderCats();
      renderGrid();
    })
  );
  document.addEventListener('click', () => {
    const m = $('#subcatMenu');
    if (m) m.hidden = true;
  }, { once: true });
}

function filteredServices() {
  const q = QUERY.trim().toLowerCase();
  return SERVICES.filter((s) => {
    if (CAT !== 'All' && s.platform !== CAT) return false;
    if (SUBCAT && svcType(s) !== SUBCAT) return false;
    if (FAV_ONLY && !FAVS.has(s.id)) return false;
    if (q && !(s.name + ' ' + s.platform + ' ' + (s.description || '')).toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderGrid() {
  const list = filteredServices();
  // In "All", services stay hidden until the user picks a platform
  // (or searches / opens Favorites) — the grid appears on tap.
  if (CAT === 'All' && !QUERY.trim() && !FAV_ONLY) {
    $('#serviceGrid').innerHTML = '';
    return;
  }
  $('#serviceGrid').innerHTML = list.length
    ? list
        .map((s) => {
          const m = metaFor(s.platform);
          const fav = FAVS.has(s.id);
          return `<div class="svc-card" data-order="${s.id}">
          <span class="svc-logo"><img src="${m.img}" alt="${esc(s.platform)}"></span>
          <span class="svc-info">
            <b>${esc(s.name)}</b>
            <span>${esc(svcType(s))} &middot; min ${s.min} &middot; max ${s.max.toLocaleString('en-US')}</span>
          </span>
          <span class="price-pill">${rupiah(s.price)} /1,000</span>
          <button class="heart ${fav ? 'on' : ''}" data-fav="${s.id}" aria-label="Favorite">&#10084;</button>
        </div>`;
        })
        .join('')
    : '<p class="muted">No services in this category yet.</p>';
  $$('#serviceGrid .svc-card').forEach((c) =>
    c.addEventListener('click', (e) => {
      if (e.target.closest('.heart')) return;
      selectService(c.dataset.order);
    })
  );
  $$('#serviceGrid .heart').forEach((h) =>
    h.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = h.dataset.fav;
      if (FAVS.has(id)) FAVS.delete(id);
      else FAVS.add(id);
      saveFavs();
      renderGrid();
    })
  );
}

$('#searchInput').addEventListener('input', (e) => {
  QUERY = e.target.value;
  renderGrid();
});
$('#searchBtn').addEventListener('click', () => renderGrid());
$('#favBtn').addEventListener('click', () => {
  FAV_ONLY = !FAV_ONLY;
  $('#favBtn').classList.toggle('active', FAV_ONLY);
  renderGrid();
});

$('#cardTopup').addEventListener('click', () => {
  window.location.href = '/topup';
});
$('#cardCatalog').addEventListener('click', () => {
  $('#serviceGrid').scrollIntoView({ behavior: 'smooth' });
});
$('#cardApi').addEventListener('click', () => gotoTab('supplier'));

/* ---------------- Order ---------------- */
function selectService(id) {
  SELECTED = SERVICES.find((s) => s.id === id);
  if (!SELECTED) return;
  $('#orderServiceName').textContent = SELECTED.name;
  $('#orderServiceDesc').textContent = SELECTED.description || '';
  $('#orderPrice').textContent = rupiah(SELECTED.price);
  $('#orderMin').textContent = SELECTED.min;
  $('#orderMax').textContent = SELECTED.max.toLocaleString('en-US');
  $('#orderQty').min = SELECTED.min;
  $('#orderQty').max = SELECTED.max;
  $('#orderQty').value = Math.min(1000, SELECTED.max);
  $('#orderTarget').value = '';
  $('#orderError').hidden = true;
  $('#orderBox').hidden = false;
  $('#orderResult').hidden = true;
  updateTotal();
  $('#orderBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function updateTotal() {
  if (!SELECTED) return;
  const qty = Math.max(0, Number($('#orderQty').value) || 0);
  $('#orderTotal').textContent = rupiah(Math.round((SELECTED.price * qty) / 1000));
}
$('#orderQty').addEventListener('input', updateTotal);

$('#orderSubmit').addEventListener('click', async () => {
  if (!SELECTED) return;
  const btn = $('#orderSubmit');
  btn.disabled = true;
  $('#orderError').hidden = true;
  try {
    const { order } = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        serviceId: SELECTED.id,
        target: $('#orderTarget').value.trim(),
        quantity: Number($('#orderQty').value),
      }),
    });
    $('#resCode').textContent = order.code;
    $('#resService').textContent = order.serviceName;
    $('#resTarget').textContent = order.target;
    $('#resQty').textContent = order.quantity.toLocaleString('en-US');
    $('#resTotal').textContent = rupiah(order.total);
    $('#resStatus').textContent = order.status + ' (unpaid)';
    $('#resPayText').textContent = SETTINGS.paymentText || '';
    const waText = encodeURIComponent(
      `Hello sospanel admin, I want to confirm a payment.\nCode: ${order.code}\nService: ${order.serviceName}\nTotal: ${rupiah(order.total)}`
    );
    $('#resWa').href = `https://wa.me/${SETTINGS.waNumber || ''}?text=${waText}`;
    $('#orderBox').hidden = true;
    $('#orderResult').hidden = false;
    $('#orderResult').scrollIntoView({ behavior: 'smooth' });
    loadStats();
  } catch (e) {
    const el = $('#orderError');
    el.textContent = e.message;
    el.hidden = false;
  } finally {
    btn.disabled = false;
  }
});

/* ---------------- Track order ---------------- */
$('#checkBtn').addEventListener('click', async () => {
  const code = $('#checkCode').value.trim().toUpperCase();
  $('#checkError').hidden = true;
  $('#checkResult').hidden = true;
  if (!code) return;
  try {
    const { order } = await api('/api/orders/' + encodeURIComponent(code));
    $('#ckCode').textContent = order.code;
    $('#ckService').textContent = order.serviceName;
    $('#ckTarget').textContent = order.target;
    $('#ckQty').textContent = order.quantity.toLocaleString('en-US');
    $('#ckTotal').textContent = rupiah(order.total);
    $('#ckStatus').textContent = order.status;
    $('#ckStatus').className = 'status ' + order.status;
    $('#ckPay').textContent = order.paymentStatus === 'Paid' ? 'Paid' : 'Unpaid';
    $('#ckQris').hidden = order.paymentStatus === 'Paid';
    $('#checkResult').hidden = false;
  } catch (e) {
    const el = $('#checkError');
    el.textContent = e.message;
    el.hidden = false;
  }
});
$('#checkCode').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#checkBtn').click();
});

/* ---------------- Admin ---------------- */
function showAdmin(loggedIn) {
  $('#pinBox').hidden = loggedIn;
  $('#adminBox').hidden = !loggedIn;
  if (loggedIn) {
    loadAdminOrders();
    loadAdminTopups();
    loadAdminServices();
    loadAdminSettings();
    loadSupplierRefs();
  }
}

$('#pinBtn').addEventListener('click', async () => {
  const pin = $('#pinInput').value;
  $('#pinError').hidden = true;
  try {
    const { token } = await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    ADMIN_TOKEN = token;
    localStorage.setItem('sospanel_admin_token', token);
    $('#pinInput').value = '';
    showAdmin(true);
  } catch (e) {
    const el = $('#pinError');
    el.textContent = e.message;
    el.hidden = false;
  }
});
$('#pinInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#pinBtn').click();
});
$('#logoutBtn').addEventListener('click', () => {
  ADMIN_TOKEN = '';
  localStorage.removeItem('sospanel_admin_token');
  showAdmin(false);
});

$$('.admin-nav [data-admin]').forEach((b) =>
  b.addEventListener('click', () => {
    $$('.admin-nav [data-admin]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    $$('.admin-panel').forEach((p) => (p.hidden = true));
    $('#admin-' + b.dataset.admin).hidden = false;
  })
);

async function loadAdminOrders() {
  try {
    const { orders } = await api('/api/admin/orders', { headers: adminHeaders() });
    const tb = $('#ordersTable tbody');
    tb.innerHTML = orders
      .map(
        (o) => `<tr>
        <td><b>${o.code}</b></td>
        <td>${esc(o.serviceName)}<br><span class="muted small">${esc(o.platform)}</span></td>
        <td>${esc(o.target)}</td>
        <td>${o.quantity.toLocaleString('en-US')}</td>
        <td>${rupiah(o.total)}</td>
        <td><select data-status="${o.code}">
          ${['Pending', 'Processing', 'Completed', 'Cancelled']
            .map((s) => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`)
            .join('')}
        </select></td>
        <td><select data-pay="${o.code}">
          <option value="Unpaid" ${o.paymentStatus === 'Unpaid' ? 'selected' : ''}>Unpaid</option>
          <option value="Paid" ${o.paymentStatus === 'Paid' ? 'selected' : ''}>Paid</option>
        </select></td>
        <td>${o.mtpOrderId ? '#' + o.mtpOrderId + (o.mtpStatus ? ' (' + esc(o.mtpStatus) + ')' : '') : '<span class="muted">—</span>'}</td>
        <td class="muted small">${new Date(o.createdAt).toLocaleString('en-US')}</td>
      </tr>`
      )
      .join('') || '<tr><td colspan="9" class="muted">No orders yet.</td></tr>';
    $$('#ordersTable [data-status]').forEach((sel) =>
      sel.addEventListener('change', async () => {
        try {
          await api('/api/admin/orders/' + sel.dataset.status, {
            method: 'PATCH',
            headers: adminHeaders(),
            body: JSON.stringify({ status: sel.value }),
          });
          loadAdminOrders();
        } catch (e) {
          alert('Failed to change status: ' + e.message);
          loadAdminOrders();
        }
      })
    );
    $$('#ordersTable [data-pay]').forEach((sel) =>
      sel.addEventListener('change', async () => {
        try {
          await api('/api/admin/orders/' + sel.dataset.pay, {
            method: 'PATCH',
            headers: adminHeaders(),
            body: JSON.stringify({ paymentStatus: sel.value }),
          });
        } catch (e) {
          alert('Failed to change payment status: ' + e.message);
        }
      })
    );
  } catch (e) {
    if (e.message.includes('Unauthorized')) showAdmin(false);
  }
}
$('#refreshOrders').addEventListener('click', loadAdminOrders);

async function loadAdminTopups() {
  try {
    const { topups } = await api('/api/admin/topups', { headers: adminHeaders() });
    const tb = $('#topupsTable tbody');
    tb.innerHTML = topups
      .map(
        (t) => `<tr>
        <td><b>${t.code}</b></td>
        <td>${rupiah(t.amount)}</td>
        <td><select data-tstatus="${t.code}">
          ${['Pending', 'Completed', 'Cancelled']
            .map((s) => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`)
            .join('')}
        </select></td>
        <td><select data-tpay="${t.code}">
          <option value="Unpaid" ${t.paymentStatus === 'Unpaid' ? 'selected' : ''}>Unpaid</option>
          <option value="Paid" ${t.paymentStatus === 'Paid' ? 'selected' : ''}>Paid</option>
        </select></td>
        <td class="muted small">${new Date(t.createdAt).toLocaleString('en-US')}</td>
      </tr>`
      )
      .join('') || '<tr><td colspan="5" class="muted">No top-ups yet.</td></tr>';
    $$('#topupsTable [data-tstatus]').forEach((sel) =>
      sel.addEventListener('change', async () => {
        try {
          await api('/api/admin/topups/' + sel.dataset.tstatus, {
            method: 'PATCH',
            headers: adminHeaders(),
            body: JSON.stringify({ status: sel.value }),
          });
          loadAdminTopups();
        } catch (e) {
          alert('Failed to change status: ' + e.message);
          loadAdminTopups();
        }
      })
    );
    $$('#topupsTable [data-tpay]').forEach((sel) =>
      sel.addEventListener('change', async () => {
        try {
          await api('/api/admin/topups/' + sel.dataset.tpay, {
            method: 'PATCH',
            headers: adminHeaders(),
            body: JSON.stringify({ paymentStatus: sel.value }),
          });
        } catch (e) {
          alert('Failed to change payment status: ' + e.message);
        }
      })
    );
  } catch (e) {
    if (e.message.includes('Unauthorized')) showAdmin(false);
  }
}
$('#refreshTopups').addEventListener('click', loadAdminTopups);

async function loadAdminServices() {
  const { services } = await api('/api/admin/services', { headers: adminHeaders() });
  $('#svcList').innerHTML = services
    .map(
      (s) => `<div class="ref">
      <b>${esc(s.name)}</b> <span class="muted">(${esc(s.platform)} · ${esc(s.id)})</span><br>
      ${rupiah(s.price)}/1K · Min ${s.min} · Max ${s.max} · ${s.active ? 'Active' : 'Inactive'}
      ${s.mtpServiceId ? ` · MTP #${s.mtpServiceId}` : ' · MTP: not mapped yet'}<br>
      <button class="btn small" data-edit="${s.id}">Edit price</button>
      <button class="btn small" data-toggle="${s.id}">${s.active ? 'Deactivate' : 'Activate'}</button>
      <button class="btn small" data-del="${s.id}">Delete</button>
    </div>`
    )
    .join('');
  $$('#svcList [data-edit]').forEach((b) =>
    b.addEventListener('click', async () => {
      const price = prompt('New price per 1,000 (Rp):', '');
      if (price === null || price === '') return;
      await api('/api/admin/services/' + b.dataset.edit, {
        method: 'PUT',
        headers: adminHeaders(),
        body: JSON.stringify({ price: Number(price) }),
      });
      loadAdminServices();
      loadPublic();
    })
  );
  $$('#svcList [data-toggle]').forEach((b) =>
    b.addEventListener('click', async () => {
      const list = await api('/api/admin/services', { headers: adminHeaders() });
      const svc = list.services.find((s) => s.id === b.dataset.toggle);
      await api('/api/admin/services/' + b.dataset.toggle, {
        method: 'PUT',
        headers: adminHeaders(),
        body: JSON.stringify({ active: !svc.active }),
      });
      loadAdminServices();
      loadPublic();
    })
  );
  $$('#svcList [data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Delete service ' + b.dataset.del + '?')) return;
      await api('/api/admin/services/' + b.dataset.del, {
        method: 'DELETE',
        headers: adminHeaders(),
      });
      loadAdminServices();
      loadPublic();
    })
  );
}

$('#nsAdd').addEventListener('click', async () => {
  try {
    await api('/api/admin/services', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({
        id: $('#nsId').value.trim(),
        name: $('#nsName').value.trim(),
        platform: $('#nsPlatform').value.trim(),
        price: Number($('#nsPrice').value),
        min: Number($('#nsMin').value),
        max: Number($('#nsMax').value),
        description: $('#nsDesc').value.trim(),
      }),
    });
    $('#svcMsg').textContent = 'Service added.';
    loadAdminServices();
    loadPublic();
  } catch (e) {
    $('#svcMsg').textContent = 'Failed: ' + e.message;
  }
});

/* ---------- Supplier (MTP) ---------- */
$('#mtpTest').addEventListener('click', async () => {
  $('#mtpMsg').textContent = 'Contacting supplier...';
  try {
    const r = await api('/api/admin/mtp/test', { method: 'POST', headers: adminHeaders() });
    $('#mtpBalance').textContent = `MTP Balance: ${r.balance} ${r.currency}`;
    $('#mtpMsg').textContent = 'Connection OK.';
  } catch (e) {
    $('#mtpMsg').textContent = 'Failed: ' + e.message;
  }
});

$('#mtpSync').addEventListener('click', async () => {
  $('#mtpMsg').textContent = 'Fetching MTP service list...';
  try {
    const { services } = await api('/api/admin/mtp/services', { headers: adminHeaders() });
    const { services: catalog } = await api('/api/admin/services', { headers: adminHeaders() });
    const tb = $('#mtpTable tbody');
    tb.innerHTML = services
      .map(
        (s) => `<tr>
        <td>${s.service}</td>
        <td>${esc(s.name)}</td>
        <td>${esc(s.category || '')}</td>
        <td>$${s.rate}</td>
        <td>${s.min}–${s.max}</td>
        <td><select data-map="${s.service}">
          <option value="">— not mapped —</option>
          ${catalog
            .map(
              (c) =>
                `<option value="${c.id}" ${c.mtpServiceId === Number(s.service) ? 'selected' : ''}>${esc(c.name)}</option>`
            )
            .join('')}
        </select></td>
      </tr>`
      )
      .join('');
    $('#mtpTable').hidden = false;
    $$('#mtpTable [data-map]').forEach((sel) =>
      sel.addEventListener('change', async () => {
        if (!sel.value) return;
        await api('/api/admin/services/' + sel.value, {
          method: 'PUT',
          headers: adminHeaders(),
          body: JSON.stringify({ mtpServiceId: Number(sel.dataset.map) }),
        });
        $('#mtpMsg').textContent = `MTP service #${sel.dataset.map} mapped to ${sel.value}.`;
        loadAdminServices();
      })
    );
    $('#mtpMsg').textContent = `Found ${services.length} MTP services. Pick a catalog service to map.`;
  } catch (e) {
    $('#mtpMsg').textContent = 'Failed to sync: ' + e.message;
  }
});

$('#mtpPoll').addEventListener('click', async () => {
  $('#mtpMsg').textContent = 'Polling MTP order status...';
  try {
    const r = await api('/api/admin/mtp/poll', { method: 'POST', headers: adminHeaders() });
    $('#mtpMsg').textContent = `Checked ${r.polled} orders, ${r.updated.length} changed status.`;
    loadAdminOrders();
  } catch (e) {
    $('#mtpMsg').textContent = 'Failed to poll: ' + e.message;
  }
});

async function loadSupplierRefs() {
  const { suppliers } = await api('/api/suppliers');
  $('#supplierRefs').innerHTML = suppliers
    .map(
      (s) => `<div class="ref"><b><a href="${s.url}" target="_blank" rel="noopener">${esc(s.name)}</a></b>
      ${s.api ? '· API v2' : ''}<br><span class="muted">${esc(s.note)}</span></div>`
    )
    .join('');
}

/* ---------- Settings ---------- */
async function loadAdminSettings() {
  const { settings } = await api('/api/admin/settings', { headers: adminHeaders() });
  $('#setAnnouncement').value = settings.announcement || '';
  $('#setPayText').value = settings.paymentText || '';
  $('#setWa').value = settings.waNumber || '';
}
$('#setSave').addEventListener('click', async () => {
  try {
    await api('/api/admin/settings', {
      method: 'PUT',
      headers: adminHeaders(),
      body: JSON.stringify({
        announcement: $('#setAnnouncement').value,
        paymentText: $('#setPayText').value,
        waNumber: $('#setWa').value.trim(),
      }),
    });
    $('#setMsg').textContent = 'Settings saved.';
    loadPublic();
  } catch (e) {
    $('#setMsg').textContent = 'Failed: ' + e.message;
  }
});

/* ---------------- Init ---------------- */
// Deep link from the Top Up page: /?tab=cek or /?tab=kelola
const initialTab = new URLSearchParams(location.search).get('tab');
if (initialTab && ['katalog', 'cek', 'kelola'].includes(initialTab)) showTab(initialTab);
loadPublic().catch((e) => {
  $('#serviceGrid').innerHTML = '<p class="error">Failed to load catalog: ' + esc(e.message) + '</p>';
});
if (ADMIN_TOKEN) showAdmin(true);
