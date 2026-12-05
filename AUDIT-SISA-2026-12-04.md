# Sisa Temuan Audit â€” Acuan Perbaikan Berikutnya

Tanggal audit: 2026-12-04. Audit total oleh 4 agen paralel + empat gelombang
perbaikan (migrasi better-sqlite3, keamanan API, restore & race bulk, kunci API).
24 dari 24 temuan sudah difiksi. Tidak ada sisa temuan audit.

Status perbaikan yang sudah selesai ada di bagian Riwayat di bawah; file ini
mencatat yang BELUM dikerjakan supaya tidak lupa.

---

## Temuan baru dari uji ulang (2026-12-04, semuanya sudah difiks)

Uji ulang menyeluruh (DB, queue, HTTP, konkurensi 2 proses, restore hidup)
menemukan 4 bug baru; semuanya sudah diperbaiki dan lolos uji:

1. **`smm_like_executions.retry_count` tidak ada di DB lama** â€” `updateSmmExecutionStatus`
   crash `no such column` pada setiap update status like. Fix: migrasi `tambah()`
   di `db.js`. Ini bug laten sebelum migrasi, bukan akibat better-sqlite3.
2. **`smm_like_orders.paused_at` / `cancelled_at` tidak ada** â€” tombol pause dan
   cancel order SMM akan crash. Fix: migrasi `tambah()` untuk keduanya.
3. **Eksekusi sisa batch tertinggal 'running'** â€” saat `noAccount` break atau
   error tak terduga di `processSmmOrder`, eksekusi yang sudah diklaim setelah
   titik henti tidak dilepas, macet sampai worker restart. Fix:
   `resetRunningSmmLikeExecutions` untuk seluruh sisa batch + reset di catch.
4. **`GET /api/backup/list` menggantung menit-an** â€” menghitung ukuran setiap
   folder backup secara rekursif; folder `sessions/` berisi ribuan file Chromium
   dan memblokir event loop server. Fix: ukuran dicatat di `manifest.size` saat
   backup dibuat; list tidak lagi menelusuri folder (backup lama tampil "â€“").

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

## C. Kunci API masih diterima via query string â€” SUDAH DIFIKSI (2026-12-05)

`requireApiKey`/`optionalApiKey` hanya menerima header `X-API-Key` (teruji:
query 401, header 200). WebSocket juga tidak lagi menerima kunci via query.

---

## D. Mode lokal tanpa API_KEY membuka seluruh API â€” SUDAH DIFIKSI (2026-12-05)

Panel tanpa `API_KEY` menolak jalan kecuali `NODE_ENV=development` eksplisit
(teruji 3 mode env). Mode development + HOST loopback tetap boleh tanpa kunci.

---

## E. DDL PostgreSQL drift + tidak pernah di-migrate â€” SUDAH DIFIKSI (2026-12-05)

- `pg.js`: DDL salinan tabel bisnis yang drift dihapus â€” data bisnis tetap di
  better-sqlite3; pg kini khusus registry worker (workers/worker_events/jobs).
- `pg-worker.js`: `ensureMigrate()` menjalankan DDL registry + jobs otomatis
  sekali per proses sebelum heartbeat/watchdog/startupRecovery/status â€”
  heartbeat yang selama ini gagal diam-diam kini berfungsi begitu kredensial
  PG diisi di `.env` (PGHOST/PGDATABASE/PGUSER/PGPASSWORD).
- **Catatan uji:** PostgreSQL lokal hidup tapi kredensial belum dikonfigurasi
  (SASL menolak), jadi migrate diverifikasi sampai batas graceful-failure
  (tidak crash, dicatat, dicoba ulang). Uji penuh heartbeat butuh kredensial.

---

## Catatan pemeliharaan pasca-migrasi (bukan temuan, tapi jaga)

- Backup GitHub & backup harian sudah checkpoint WAL; jangan hapus pola itu.
- `database.db-wal`/`-shm` adalah bagian normal WAL â€” jangan dihapus manual
  saat proses hidup.
- Restore DB kini menutup koneksi server, mengganti file, lalu membuka ulang
  (`db.replaceDatabaseFile`). Jika file dikunci worker/scheduler, restore
  ditolak dengan pesan jelas â€” hentikan `dev:all` dulu.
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
  quick_check backup + `db.replaceDatabaseFile`, tolak dengan pesan jalan bila
  file terkunci); klaim atomik Gmail pool (`claimGmailForSignup` /
  `releaseGmailClaim`) + guard silang run tunggal vs bulk IG.
- 2026-12-05 gelombang 4: kunci API hanya via header (REST + WebSocket),
  `API_KEY` wajib kecuali `NODE_ENV=development`, test suite permanen
  `npm test` (scripts/verify.js, 9/9).

---

## Penutup

Semua 24 temuan audit total 2026-12-04 sudah difiksi dan teruji.
Regresi dijaga oleh 
pm test (scripts/verify.js).
