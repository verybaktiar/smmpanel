# Sisa Temuan Audit — Acuan Perbaikan Berikutnya

Tanggal audit: 2026-12-04. Audit total oleh 4 agen paralel + tiga gelombang
perbaikan (migrasi better-sqlite3, keamanan API, restore & race bulk).
21 dari 24 temuan sudah difiksi; 3 berikut tersisa. Urutan = prioritas.

Status perbaikan yang sudah selesai ada di bagian Riwayat di bawah; file ini
mencatat yang BELUM dikerjakan supaya tidak lupa.

---

## Temuan baru dari uji ulang (2026-12-04, semuanya sudah difiks)

Uji ulang menyeluruh (DB, queue, HTTP, konkurensi 2 proses, restore hidup)
menemukan 4 bug baru; semuanya sudah diperbaiki dan lolos uji:

1. **`smm_like_executions.retry_count` tidak ada di DB lama** — `updateSmmExecutionStatus`
   crash `no such column` pada setiap update status like. Fix: migrasi `tambah()`
   di `db.js`. Ini bug laten sebelum migrasi, bukan akibat better-sqlite3.
2. **`smm_like_orders.paused_at` / `cancelled_at` tidak ada** — tombol pause dan
   cancel order SMM akan crash. Fix: migrasi `tambah()` untuk keduanya.
3. **Eksekusi sisa batch tertinggal 'running'** — saat `noAccount` break atau
   error tak terduga di `processSmmOrder`, eksekusi yang sudah diklaim setelah
   titik henti tidak dilepas, macet sampai worker restart. Fix:
   `resetRunningSmmLikeExecutions` untuk seluruh sisa batch + reset di catch.
4. **`GET /api/backup/list` menggantung menit-an** — menghitung ukuran setiap
   folder backup secara rekursif; folder `sessions/` berisi ribuan file Chromium
   dan memblokir event loop server. Fix: ukuran dicatat di `manifest.size` saat
   backup dibuat; list tidak lagi menelusuri folder (backup lama tampil "–").

Verifikasi akhir: skema DDL vs DB aktual cocok 100%; 9/9 uji lapisan DB,
3/3 uji queue, autentikasi API/WebSocket, traversal, SSRF, restore hidup,
dan konkurensi 3 proses (0 baris error) semuanya lolos. Jumlah baris semua
tabel kembali sama dengan baseline.

## Catatan perilaku (bukan bug, perlu keputusan)

- **Gmail yang gagal signup tetap terpakai.** Klaim atomik menandai Gmail
  `used` + `plt:pending` sejak validasi; jika run gagal sebelum creator sempat
  `markGmailUsed`, Gmail tetap berstatus terpakai. Ini konservatif (aman dari
  double-signup) tapi menghabiskan stok. Bila ingin release otomatis pada
  status `failed`, tambahkan `releaseGmailClaim` di handler pasca-run
  `create-runner.js`.
- **Restore saat worker/scheduler hidup.** Restore menutup koneksi server
  sendiri, tapi tidak bisa mendeteksi/menutup koneksi worker. Jika file tidak
  terkunci, copy bisa berhasil dan worker memegang handle lama. Pesan error
  hanya muncul saat file benar-benar terkunci. Prosedur aman: hentikan
  `dev:all` sebelum restore.
- **`process.exit()` tanpa `db.close()` melewatkan checkpoint WAL.** Tulisan
  tetap ada di `database.db-wal` (tidak hilang), tapi salinan file mentah
  (bukan lewat backup system) bisa ketinggalan data. Semua jalur backup resmi
  sudah checkpoint.

---

## C. Kunci API masih diterima via query string — MEDIUM

**Lokasi:** `src/security.js:97` (`req.query.api_key`).

**Masalah:** Kunci setara akses penuh tercatat di log akses, riwayat browser,
dan header Referer.

**Rencana perbaikan:** Audit dulu pemakai internal yang masih kirim kunci via
query (grep `api_key=` di root, `scripts/`, `tools/`); pindahkan semua ke
header `X-API-Key`; baru hapus jalur query dari `requireApiKey`.

**Gerbang verifikasi:** request dengan kunci di query ditolak 401; semua
fitur panel tetap jalan dengan header.

---

## D. Mode lokal tanpa API_KEY membuka seluruh API — MEDIUM

**Lokasi:** `src/security.js:106-107` (skip validation bila `API_KEY` kosong
dan HOST loopback).

**Masalah:** Pola "skip validation" aman untuk dev, tapi berisiko bila
deploy berubah (HOST bukan loopback) tanpa `API_KEY` terisi. Saat ini
startup check sudah memaksa kunci bila HOST bukan loopback, jadi celahnya
terbatas pada salah konfigurasi.

**Rencana perbaikan:** Pilihan (pilih satu):
1. Tolak start bila `API_KEY` kosong kecuali `NODE_ENV=development`
   eksplisit; atau
2. Auto-generate kunci saat kosong, tulis ke `.env`, dan paksa browser
   operator mengambilnya via `/config.json` loopback (sudah aman setelah
   fix loopback-only).

**Gerbang verifikasi:** start tanpa API_KEY di NODE_ENV production → gagal
jelas dengan pesan; start dev → perilaku lama.

---

## E. DDL PostgreSQL drift + tidak pernah di-migrate — MEDIUM

**Lokasi:** `src/pg.js:35-165` (DDL), `src/pg-worker.js:45`, `src/pg-queue.js:46`.

**Masalah:** `migrate()` pg hanya dijalankan di skrip tes, tidak pernah di
produksi; DDL-nya sudah tidak cocok dengan kolom hasil migrasi sql.js
(`fingerprint_json`, `totp_secret_enc`, `scheduled_at`, `target_url`, tabel
`smm_comment_orders`, `warming_accounts.needs_approval`, dll). Kalau suatu
saat pg dipakai untuk data bisnis, query akan gagal karena kolom hilang.

**Rencana perbaikan (bila pg mau dipakai serius):**
1. Jalankan `migrate()` di startup worker/server.
2. Selaraskan DDL `pg.js` dengan skema better-sqlite3 saat ini (kolom dan
   tabel baru), atau buang pg.js dan andalkan better-sqlite3 saja.
3. Heartbeat/watchdog worker yang selama ini gagal diam-diam baru berguna
   setelah tabel `workers`/`worker_events` dibuat.

**Gerbang verifikasi:** `migrate()` idempoten (jalan 2x tanpa error) dan
heartbeat worker tercatat di tabel `workers`.

---

## Catatan pemeliharaan pasca-migrasi (bukan temuan, tapi jaga)

- Backup GitHub & backup harian sudah checkpoint WAL; jangan hapus pola itu.
- `database.db-wal`/`-shm` adalah bagian normal WAL — jangan dihapus manual
  saat proses hidup.
- Restore DB kini menutup koneksi server, mengganti file, lalu membuka ulang
  (`db.replaceDatabaseFile`). Jika file dikunci worker/scheduler, restore
  ditolak dengan pesan jelas — hentikan `dev:all` dulu.
- Modul `sql.js` masih ada di dependencies tapi tidak dipakai lagi; bisa
  diuninstall saat bersih-bersih dependensi.
- `socket.io-client` di devDependencies khusus untuk `.tmp-logs/ws-test.js`.

---

## Riwayat perbaikan (referensi)

- 2026-12-04 gelombang 1: migrasi better-sqlite3 + WAL, klaim atomik antrean,
  transaksi multi-step, handler unhandledRejection, reset eksekusi stuck.
- 2026-12-04 gelombang 2: config.json loopback-only, path traversal (farm/
  backup/mediaPath), auth WebSocket + CORS, SSRF AI, race guard create-runner,
  monitor HP try/finally, checkpoint WAL backup, uploads mkdir, probe browser
  try/finally, cli handler.
- 2026-12-04 gelombang 3: restore DB aman di proses hidup (validasi
  quick_check backup + `db.replaceDatabaseFile`, tolak dengan pesan jelas bila
  file terkunci); klaim atomik Gmail pool (`claimGmailForSignup` /
  `releaseGmailClaim`) + guard silang run tunggal vs bulk IG.
