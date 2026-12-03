# sospanel

Panel reseller SMM (like, view, followers) ala PanelKu, tema **biru**,
pembayaran **QRIS only**. Pemasok utama: **MoreThanPanel API v2**.

Tanpa dependency npm — hanya modul bawaan Node.js (>= 18), jadi deploy
di Render tidak bisa gagal karena `npm install`.

## Jalankan lokal

```bash
node server.js
# buka http://localhost:3000
```

Port bisa diubah lewat env `PORT`. Saat pertama jalan, server menyalin
`seed/services.json` dan `seed/settings.json` ke `data/` (folder data
di-ignore git — isinya data runtime: pesanan, layanan hasil edit,
pengaturan).

## Struktur

```
server.js            # HTTP server + JSON API + integrasi MTP (tanpa dependency)
public/
  index.html         # Katalog, Pesan, Cek Pesanan, Kelola
  style.css          # tema biru
  app.js             # logika frontend
  qris.jpg           # QRIS tanpa nominal (TOKO PAL WARDANA)
seed/
  services.json      # 17 layanan awal + harga jual per 1.000 (Rp)
  settings.json      # pengumuman, teks bayar, nomor WA admin
data/                # runtime (di-ignore git): orders.json, services.json, settings.json
render.yaml          # definisi service Render
```

## Alur pesan

1. Customer pilih kategori → layanan → isi target (link/username) + jumlah.
2. Submit → kode pesanan `SOS-XXXXXX` + total + QRIS.
3. QRIS ini **tanpa nominal**: customer wajib bayar **sesuai total pesanan**.
4. Konfirmasi bayar manual via WhatsApp admin (tombol di halaman hasil).
5. Cek status di tab **Cek Pesanan** dengan kode pesanan.

Status pesanan: `Pending` → `Diproses` → `Selesai` / `Dibatalkan`.
Status bayar: `Unpaid` / `Paid` (diubah owner di menu Kelola).

## Menu Kelola (owner)

Buka tab **Kelola**, masukkan PIN admin. Default PIN: `123456`
(lihat cara ganti di bawah — ganti sebelum panel dibuka ke publik).

- **Pesanan**: ubah status & status bayar. Saat status diubah ke
  `Diproses` dan layanan sudah dipetakan ke layanan MTP, order otomatis
  diteruskan ke MoreThanPanel (`action=add`). Kalau penerusan gagal,
  status tidak berubah supaya bisa dicoba lagi.
- **Layanan**: tambah / edit harga / aktif-nonaktif / hapus layanan.
- **Pemasok**: tes koneksi (cek saldo MTP), sinkron layanan MTP lalu
  petakan ke layanan katalog, polling status order MTP.
- **Pengaturan**: pengumuman, teks instruksi bayar, nomor WA admin.
- **Referensi pemasok**: daftar pemasok lain (SMM8, Viieagency, PRM4U,
  SMM PWR, neopanel.id, allmedsos.com).

## Integrasi MoreThanPanel API v2

- Endpoint: `POST https://morethanpanel.com/api/v2`
  (diatur via env `MTP_API_URL`).
- Auth: API key dikirim sebagai field `key` di POST body (sesuai
  dokumentasi resmi MTP — tidak ada header auth).
- Actions yang dipakai: `balance` (tes koneksi), `services` (sinkron),
  `add` (teruskan order), `status` (polling, batch s.d. 100 ID).
- **API key hanya dibaca dari env var `MTP_API_KEY` di server.**
  Key tidak pernah ditulis di kode, seed, atau dikirim ke frontend.
  Jangan commit key ke repo — kalau key bocor, generate ulang dari
  halaman Account MoreThanPanel (key lama langsung tidak berlaku).

## Deploy ke Render (free tier)

1. Push repo ini ke GitHub (repo `sospanel`).
2. Di Render: **New → Web Service → pilih repo**.
   Render membaca `render.yaml` (Blueprint): nama `sospanel`,
   `node server.js`, plan free.
3. Di dashboard service → **Environment**, isi:
   - `ADMIN_PIN` — PIN Kelola (ganti dari `123456`!)
   - `MTP_API_KEY` — API key MoreThanPanel akun mastepeng123
   - `MTP_API_URL` — sudah terisi default di `render.yaml`
4. Deploy. URL jadinya mis. `https://sospanel.onrender.com`.
5. Klaim test balance MTP via live support dengan domain live ini
   sebagai bukti reseller aktif (approval manual, sekali per reseller).

## Catatan penting

- **Data di Render free tier bersifat ephemeral**: file `data/`
  (pesanan, layanan, pengaturan) hilang saat redeploy/restart karena
  disk free tier tidak persisten. Untuk produksi serius, pindahkan
  penyimpanan ke database (mis. Render Postgres / KV).
- **QRIS**: `public/qris.jpg` adalah QRIS tanpa nominal milik
  TOKO PAL WARDANA. Kalau ganti merchant, ganti file ini dengan QRIS
  tanpa nominal yang baru.
- **Harga katalog** di `seed/services.json` adalah harga **jual** awal —
  sesuaikan dengan harga beli MTP + margin yang diinginkan.
- **Test balance MTP** hanya untuk ngetes dan tidak bisa ditarik.
  Order di luar jatah tes butuh saldo akun MTP diisi dulu.
