/* sospanel — frontend (vanilla JS, tanpa framework) */
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const rupiah = (n) => 'Rp' + Number(n || 0).toLocaleString('id-ID');

let SERVICES = [];
let SETTINGS = {};
let CAT = 'Semua';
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

/* ---------------- Tabs ---------------- */
$$('.tabs button').forEach((b) => {
  b.addEventListener('click', () => {
    $$('.tabs button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    $$('.tab').forEach((t) => t.classList.remove('active'));
    $('#tab-' + b.dataset.tab).classList.add('active');
  });
});

/* ---------------- Katalog & pesan ---------------- */
async function loadPublic() {
  const [s, st] = await Promise.all([api('/api/services'), api('/api/settings')]);
  SERVICES = s.services || [];
  SETTINGS = st || {};
  document.title = (SETTINGS.panelName || 'sospanel') + ' — Like, View & Followers';
  if (SETTINGS.announcement) {
    const el = $('#announcement');
    el.textContent = SETTINGS.announcement;
    el.hidden = false;
  }
  renderCats();
  renderGrid();
}

function renderCats() {
  const cats = ['Semua', ...new Set(SERVICES.map((s) => s.platform))];
  $('#catChips').innerHTML = cats
    .map((c) => `<button data-cat="${c}" class="${c === CAT ? 'active' : ''}">${c}</button>`)
    .join('');
  $$('#catChips button').forEach((b) =>
    b.addEventListener('click', () => {
      CAT = b.dataset.cat;
      renderCats();
      renderGrid();
    })
  );
}

function renderGrid() {
  const list = SERVICES.filter((s) => CAT === 'Semua' || s.platform === CAT);
  $('#serviceGrid').innerHTML = list.length
    ? list
        .map(
          (s) => `<div class="card svc">
          <span class="plat">${s.platform}</span>
          <h3>${esc(s.name)}</h3>
          <p class="muted small">${esc(s.description || '')}</p>
          <p class="price">${rupiah(s.price)} / 1.000</p>
          <p class="minmax">Min ${s.min} &middot; Maks ${s.max.toLocaleString('id-ID')}</p>
          <button class="btn primary" data-order="${s.id}">Pesan</button>
        </div>`
        )
        .join('')
    : '<p class="muted">Belum ada layanan di kategori ini.</p>';
  $$('#serviceGrid [data-order]').forEach((b) =>
    b.addEventListener('click', () => selectService(b.dataset.order))
  );
}

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function selectService(id) {
  SELECTED = SERVICES.find((s) => s.id === id);
  if (!SELECTED) return;
  $('#orderServiceName').textContent = SELECTED.name;
  $('#orderServiceDesc').textContent = SELECTED.description || '';
  $('#orderPrice').textContent = rupiah(SELECTED.price);
  $('#orderMin').textContent = SELECTED.min;
  $('#orderMax').textContent = SELECTED.max.toLocaleString('id-ID');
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
    $('#resQty').textContent = order.quantity.toLocaleString('id-ID');
    $('#resTotal').textContent = rupiah(order.total);
    $('#resStatus').textContent = order.status + ' (belum bayar)';
    $('#resPayText').textContent = SETTINGS.paymentText || '';
    const waText = encodeURIComponent(
      `Halo admin sospanel, saya mau konfirmasi bayar.\nKode: ${order.code}\nLayanan: ${order.serviceName}\nTotal: ${rupiah(order.total)}`
    );
    $('#resWa').href = `https://wa.me/${SETTINGS.waNumber || ''}?text=${waText}`;
    $('#orderBox').hidden = true;
    $('#orderResult').hidden = false;
    $('#orderResult').scrollIntoView({ behavior: 'smooth' });
  } catch (e) {
    const el = $('#orderError');
    el.textContent = e.message;
    el.hidden = false;
  } finally {
    btn.disabled = false;
  }
});

/* ---------------- Cek pesanan ---------------- */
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
    $('#ckQty').textContent = order.quantity.toLocaleString('id-ID');
    $('#ckTotal').textContent = rupiah(order.total);
    $('#ckStatus').textContent = order.status;
    $('#ckStatus').className = 'status ' + order.status;
    $('#ckPay').textContent = order.paymentStatus === 'Paid' ? 'Sudah bayar' : 'Belum bayar';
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
        <td>${o.quantity.toLocaleString('id-ID')}</td>
        <td>${rupiah(o.total)}</td>
        <td><select data-status="${o.code}">
          ${['Pending', 'Diproses', 'Selesai', 'Dibatalkan']
            .map((s) => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`)
            .join('')}
        </select></td>
        <td><select data-pay="${o.code}">
          <option value="Unpaid" ${o.paymentStatus === 'Unpaid' ? 'selected' : ''}>Belum</option>
          <option value="Paid" ${o.paymentStatus === 'Paid' ? 'selected' : ''}>Lunas</option>
        </select></td>
        <td>${o.mtpOrderId ? '#' + o.mtpOrderId + (o.mtpStatus ? ' (' + esc(o.mtpStatus) + ')' : '') : '<span class="muted">—</span>'}</td>
        <td class="muted small">${new Date(o.createdAt).toLocaleString('id-ID')}</td>
      </tr>`
      )
      .join('') || '<tr><td colspan="9" class="muted">Belum ada pesanan.</td></tr>';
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
          alert('Gagal ubah status: ' + e.message);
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
          alert('Gagal ubah status bayar: ' + e.message);
        }
      })
    );
  } catch (e) {
    if (e.message.includes('Unauthorized')) showAdmin(false);
  }
}
$('#refreshOrders').addEventListener('click', loadAdminOrders);

async function loadAdminServices() {
  const { services } = await api('/api/admin/services', { headers: adminHeaders() });
  $('#svcList').innerHTML = services
    .map(
      (s) => `<div class="ref">
      <b>${esc(s.name)}</b> <span class="muted">(${esc(s.platform)} · ${esc(s.id)})</span><br>
      ${rupiah(s.price)}/1K · Min ${s.min} · Maks ${s.max} · ${s.active ? 'Aktif' : 'Nonaktif'}
      ${s.mtpServiceId ? ` · MTP #${s.mtpServiceId}` : ' · MTP: belum dipetakan'}<br>
      <button class="btn small" data-edit="${s.id}">Edit harga</button>
      <button class="btn small" data-toggle="${s.id}">${s.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
      <button class="btn small" data-del="${s.id}">Hapus</button>
    </div>`
    )
    .join('');
  $$('#svcList [data-edit]').forEach((b) =>
    b.addEventListener('click', async () => {
      const price = prompt('Harga baru per 1.000 (Rp):', '');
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
      if (!confirm('Hapus layanan ' + b.dataset.del + '?')) return;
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
    $('#svcMsg').textContent = 'Layanan ditambahkan.';
    loadAdminServices();
    loadPublic();
  } catch (e) {
    $('#svcMsg').textContent = 'Gagal: ' + e.message;
  }
});

/* ---------- Pemasok (MTP) ---------- */
$('#mtpTest').addEventListener('click', async () => {
  $('#mtpMsg').textContent = 'Menghubungi pemasok...';
  try {
    const r = await api('/api/admin/mtp/test', { method: 'POST', headers: adminHeaders() });
    $('#mtpBalance').textContent = `Saldo MTP: ${r.balance} ${r.currency}`;
    $('#mtpMsg').textContent = 'Koneksi OK.';
  } catch (e) {
    $('#mtpMsg').textContent = 'Gagal: ' + e.message;
  }
});

$('#mtpSync').addEventListener('click', async () => {
  $('#mtpMsg').textContent = 'Mengambil daftar layanan MTP...';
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
          <option value="">— tidak dipetakan —</option>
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
        $('#mtpMsg').textContent = `Layanan MTP #${sel.dataset.map} dipetakan ke ${sel.value}.`;
        loadAdminServices();
      })
    );
    $('#mtpMsg').textContent = `Ditemukan ${services.length} layanan MTP. Pilih layanan katalog untuk dipetakan.`;
  } catch (e) {
    $('#mtpMsg').textContent = 'Gagal sinkron: ' + e.message;
  }
});

$('#mtpPoll').addEventListener('click', async () => {
  $('#mtpMsg').textContent = 'Polling status order MTP...';
  try {
    const r = await api('/api/admin/mtp/poll', { method: 'POST', headers: adminHeaders() });
    $('#mtpMsg').textContent = `Dicek ${r.polled} order, ${r.updated.length} berubah status.`;
    loadAdminOrders();
  } catch (e) {
    $('#mtpMsg').textContent = 'Gagal polling: ' + e.message;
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

/* ---------- Pengaturan ---------- */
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
    $('#setMsg').textContent = 'Pengaturan disimpan.';
    loadPublic();
  } catch (e) {
    $('#setMsg').textContent = 'Gagal: ' + e.message;
  }
});

/* ---------------- Init ---------------- */
loadPublic().catch((e) => {
  $('#serviceGrid').innerHTML = '<p class="error">Gagal memuat katalog: ' + esc(e.message) + '</p>';
});
if (ADMIN_TOKEN) showAdmin(true);
