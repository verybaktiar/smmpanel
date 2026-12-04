# Acuan Flow Perbaikan Sistem SMM Panel

**Status:** Acuan kerja, belum merupakan persetujuan untuk mengubah kode atau konfigurasi produksi.
**Cakupan:** Perbaikan keamanan, rilis, penyimpanan data, antrean/worker, perangkat, backup, dan monitoring.
**Prinsip:** diagnosis dan bukti dahulu; satu tahap pada satu waktu; perubahan produksi hanya setelah disetujui; tidak membuka akses publik sebelum gerbang keamanan lulus.

## Ringkasan status saat dokumen dibuat

Catatan ini dibuat dari pemeriksaan source lokal dan tes komponen. Ini bukan jaminan semua server hidup atau seluruh alur telah diuji end-to-end.

- PostgreSQL queue/worker memiliki tes komponen yang lulus 10/10 masing-masing.
- API utama dan sejumlah alur order masih menggunakan `sql.js`/queue lama menurut source yang diperiksa; migrasi produksi belum boleh diasumsikan selesai.
- Route `POST /api/proxy/rotate/:accountId` ditemukan dua kali di `server.js`.
- API-key middleware dipasang kondisional, dan validasi melewati pemeriksaan ketika API key tidak diset. Jangan biarkan konfigurasi production berjalan demikian.
- File statis dipasang sebelum middleware autentikasi API. Periksa konten `public/` agar tidak ada data privat.
- Route `/api/mail/webhook` perlu verifikasi signature yang jelas sebelum menerima webhook dari luar.
- Banyak perubahan lokal belum dikelompokkan menjadi rilis yang mudah di-rollback.
- Nilai `.env` aktif tidak diperiksa dalam audit ini karena berisi rahasia. Status rate limit, CORS dan secret production perlu diverifikasi lokal tanpa menampilkan nilai rahasia.

## Flow tahap demi tahap

```text
0. Baseline aman dan inventaris
   backup terverifikasi → status server → inventaris perubahan lokal
                 ↓
1. Gerbang keamanan
   konfigurasi wajib → autentikasi → CORS/rate limit → static files
   → webhook signature → pemeriksaan secret tanpa membocorkannya
                 ↓
2. Siapkan rilis yang bisa dibatalkan
   tinjau diff → pisahkan eksperimen/runtime → tes → commit dan rollback
                 ↓
3. Migrasi satu domain data/job
   pilih satu alur → PostgreSQL sebagai sumber tunggal alur itu
   → API + worker memakai sumber sama → uji kesetaraan dan restart
                 ↓
4. Perluas migrasi secara bertahap
   satu jenis job/perangkat per tahap → observasi → rekonsiliasi → lanjut
                 ↓
5. Operasional dan peluncuran
   uji restore → alert/monitoring → staging → rilis terbatas
   → evaluasi sebelum akses publik
```

### Tahap 0: baseline aman dan inventaris

**Tujuan:** tahu keadaan awal dan memastikan ada jalan pemulihan.

1. Hentikan perubahan fitur selama pemeriksaan.
2. Buat backup database, konfigurasi non-secret, dan direktori data yang memang diperlukan. Jangan menaruh `.env`, cookie, atau secret di laporan.
3. Uji restore backup ke lokasi/lingkungan terpisah; catat jumlah tabel/baris penting dan hasilnya.
4. Catat versi aplikasi, proses/port yang berjalan, status worker, dan device ADB tanpa menjalankan job yang mengubah akun.
5. Kelompokkan perubahan Git: aplikasi, tes, hasil eksperimen, runtime/data, dan binary. Jangan hapus file tak dikenal sebelum pemilikannya jelas.

**Gerbang lulus:** backup dapat dipulihkan; snapshot awal terdokumentasi; tidak ada operasi destruktif yang belum disetujui.

### Tahap 1: gerbang keamanan

**Tujuan:** konfigurasi salah tidak boleh membuat API terbuka tanpa sengaja.

1. Production harus gagal start jika API key/secret wajib kosong atau limiter dimatikan.
2. Batasi origin CORS ke origin panel yang memang digunakan; jangan gunakan wildcard untuk deployment publik dengan kredensial.
3. Pertahankan limiter untuk API, dengan aturan lebih ketat untuk autentikasi, OTP, dan aksi yang mengubah data. Pastikan polling farm punya batas yang aman.
4. Audit seluruh file yang disajikan dari `public/`. Data akun, session, screenshot, dump, konfigurasi, dan file rahasia tidak boleh dilayani sebagai aset publik.
5. Verifikasi webhook menggunakan secret/signature, validasi body mentah sesuai penyedia webhook, dan tolak signature salah atau hilang. Uji replay/idempotency jika penyedia mendukungnya.
6. Tambahkan otorisasi per aksi/role bila ada lebih dari satu operator atau sistem akan diakses lewat jaringan. API key global bukan pengganti role.
7. Audit log wajib menyamarkan password, token, cookie, secret TOTP, API key dan data autentikasi lainnya.

**Gerbang lulus:** tes tanpa key ditolak; konfigurasi production tidak bisa start dalam mode bypass; origin tak dikenal ditolak; file privat tidak bisa diambil; webhook invalid ditolak; log tidak mengandung secret.

### Tahap 2: rilis yang bisa di-rollback

**Tujuan:** perubahan dapat ditinjau dan dipulihkan dengan aman.

1. Tinjau diff per kelompok dan tentukan file sumber, test, generated, runtime, data, dan binary.
2. Pastikan `.env`, database, sesi/cookie, file akun, screenshot sensitif, key, serta hasil runtime tidak masuk commit.
3. Buat tes regresi untuk perilaku yang berubah; jalankan lint/syntax check dan tes relevan.
4. Buat commit terpisah untuk perubahan yang terkait; catat cara rollback dan syaratnya.
5. Jangan memasukkan pembaruan binary ADB tanpa asal, versi, checksum, lisensi, dan pengujian yang diketahui.

**Gerbang lulus:** diff dapat dijelaskan; tes lulus; tidak ada secret/data runtime; rollback terdokumentasi.

### Tahap 3: migrasi satu domain data/job

**Tujuan:** hilangkan ketidaksamaan antara data server dan worker secara bertahap.

1. Pilih satu domain dengan dampak terbatas, misalnya satu jenis queue/job. Jangan migrasikan seluruh sistem bersamaan.
2. Tetapkan PostgreSQL sebagai sumber kebenaran untuk domain yang dipilih. Server, API dan worker harus membaca/menulis state domain tersebut di PostgreSQL yang sama.
3. Tentukan schema/migration version, constraints, index, transaksi, idempotency key, timeout, retry dan aturan status job.
4. Jalankan migrasi dari snapshot konsisten saat penulis dihentikan. Gunakan hitung baris, pemeriksaan ID, foreign key dan sampel data untuk rekonsiliasi.
5. Jangan mengaktifkan dua sumber penulisan secara paralel tanpa desain dual-write dan rekonsiliasi yang eksplisit.
6. Uji enqueue → claim → jalankan → sukses/gagal → retry → cancel → restart server/worker → pemulihan orphan.
7. Pertahankan data dan jalur lama read-only selama periode pembuktian; jangan hapus sebelum persetujuan dan verifikasi restore.

**Gerbang lulus:** alur API-ke-worker berjalan end-to-end pada satu sumber data; restart tidak menggandakan atau menghilangkan job; hasil migrasi cocok; rollback data diuji.

### Tahap 4: perluas migrasi

**Tujuan:** pindahkan sistem secara terukur tanpa mengganggu domain yang belum dimigrasikan.

1. Ulangi tahap 3 untuk satu jenis job/domain berikutnya.
2. Tambahkan registry device, heartbeat, lease/lock, dan pemulihan saat perangkat terputus.
3. Pastikan satu device tidak mendapat dua job konflik; pekerjaan yang tidak aman untuk diulang harus dilindungi idempotency/operasi kompensasi.
4. Pantau error, durasi, retry, job orphan, kapasitas pool database, dan perbedaan data selama setiap tahap.
5. Hentikan migrasi dan lakukan rollback jika rekonsiliasi gagal, duplikasi muncul, atau data penting menyimpang.

**Gerbang lulus:** tiap domain punya tes restart/retry dan hasil rekonsiliasi; device/job memiliki status dan recovery yang dapat diamati.

### Tahap 5: operasional dan peluncuran

**Tujuan:** bisa mendeteksi gangguan dan pulih sebelum membuka akses lebih luas.

1. Backup harus memiliki manifest, checksum, retensi, enkripsi bila berisi data sensitif, serta alert saat gagal.
2. Uji restore berkala di lingkungan terpisah.
3. Tambahkan health check terpisah untuk API, database, worker, ADB/device, dan layanan eksternal.
4. Gunakan log terstruktur dan correlation ID dari request → job → worker → device; siapkan alert untuk worker mati, job menumpuk, backup gagal, dan error berulang.
5. Uji di staging dengan data uji, bukan akun nyata.
6. Rilis terbatas, pantau metrik dan siapkan rollback; akses publik hanya setelah seluruh gerbang keamanan dan operasional lulus.

**Gerbang lulus:** restore berhasil; alert diuji; staging lulus; rollback dapat dilakukan; tidak ada temuan keamanan kritis terbuka.

## Checklist uji minimum

- [ ] API key kosong di production: aplikasi menolak start.
- [ ] Request tanpa kredensial: ditolak; key tidak dikirim lewat query string.
- [ ] CORS: origin yang diizinkan berfungsi, origin asing ditolak.
- [ ] Rate limit aktif dan tes membuktikan respons batas tercapai.
- [ ] File statis: tidak ada data akun/sesi/secret yang bisa diakses publik.
- [ ] Webhook: signature valid diterima, signature salah/hilang ditolak, event duplikat tidak memicu aksi ganda.
- [ ] Route statis: tidak ada duplikasi method + path.
- [ ] Queue: retry terbatas, idempotency, lock device, heartbeat/lease, cancel, restart recovery.
- [ ] Migrasi: jumlah data, ID dan constraint cocok; restore/rollback diuji.
- [ ] Log dan laporan: tidak memuat kredensial atau data sesi.
- [ ] Build/test regresi dan smoke test API → worker → hasil.

## Aturan pelaksanaan

- Dokumen ini adalah acuan urutan kerja, bukan izin untuk menjalankan migrasi, menghapus data, mengganti secret, atau mengubah produksi tanpa persetujuan.
- Satu tahap dalam status aktif pada satu waktu.
- Setiap tahap mencatat: tujuan, file/DB/API yang berubah, tes dan output nyata, rekonsiliasi, known issues, keputusan yang dibutuhkan, dan cara rollback.
- Jangan menyatakan sistem siap produksi hanya berdasarkan tes unit queue/worker.
- Saat kondisi source berubah, perbarui bagian status dan bukti sebelum memulai tahap berikutnya.
