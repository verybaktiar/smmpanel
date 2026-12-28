# Rencana Pengujian QA — Sistem Persona Akun IG

Dokumen pengujian untuk 4 bagian fitur persona: skema persona, warming sesuai persona, daily life generator, bank konten + otomatis.

- Tanggal: 2026-12-26
- Perubahan: `src/db.js`, `src/persona.js`, `src/warming-executor.js`, `src/daily-life.js`, `server.js`, `frontend/src/pages/Persona.jsx`, `frontend/src/pages/Persona.css`, `config/ig-targets.json`
- Status: **BELUM DIUJI DI LAPANGAN** — sebagian sudah lolos uji modul (lihat lampiran A), sisanya menunggu uji manual

## 0. Prasyarat (cek sebelum mulai)

| # | Prasyarat | Cara cek | Jika gagal |
|---|---|---|---|
| P1 | Server jalan di port 3000 | `http://localhost:3000` terbuka | Cek log server; pastikan `node_modules/multer/node_modules` tidak korup (folder nested mime-types pernah berisi binary sampah) |
| P2 | Database terbaca | Buka halaman Persona, tidak ada error merah | Cek `DB_PATH` di .env, hak tulis file database.db |
| P3 | Ada minimal 1 akun IG `active` dengan proxy sticky | Halaman Akun: status active + kolom proxy terisi | Akun tanpa proxy akan di-skip executor (by design, pengaman IP rumah) |
| P4 | (Opsional) `AVATARITY_API_KEY` di .env untuk generate gambar AI | Halaman AI → cek koneksi | Generate AI tombolnya gagal 502; pakai upload manual saja |
| P5 | (Opsional, untuk uji story beneran) Proxy HP hidup via Tailscale | Fleet HP: status hidup, latensi masuk akal | Story real tidak bisa diuji; pakai dry-run |

## 1. Uji Persona (nomor 1)

### 1.1 Buat persona

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T1.1 | Buka menu Pendukung → Persona | Halaman terbuka, hero menampilkan "0 persona, 0 sudah menempati akun" |
| T1.2 | Form baru: isi Nama "Rina Kuliner", Kota "Bandung", Gender Perempuan, Usia 24, Bio "Pecinta kuliner", Minat "kuliner, kucing", Gaya Santai, Jam aktif 08:00-21:00 → klik "Buat persona" | Pesan hijau "Persona dibuat.", persona muncul di tabel |
| T1.3 | Klik "Buat persona" dengan Nama kosong | Form menolak (required), tidak ada request POST yang sukses |
| T1.4 | Isi Usia 9 → submit | Pesan merah "Gagal: usia harus 13-70" |
| T1.5 | Isi jam mulai `08:00`, jam selesai `21:00`, submit | Tersimpan; kolom Jam aktif tabel menampilkan `08:00 - 21:00` |

### 1.2 Edit & hapus

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T1.6 | Klik "Edit" pada persona → ubah kota jadi "Semarang" → "Simpan" | Pesan "Persona diperbarui.", kota berubah di tabel |
| T1.7 | Klik "Edit" lalu "Batal" | Form kembali kosong, mode "Persona Baru" |
| T1.8 | Klik "Hapus" → dialog konfirmasi muncul → "Ya, hapus" | Persona hilang dari tabel, pesan "Persona dihapus." |
| T1.9 | Escape saat dialog hapus terbuka | Dialog tertutup, persona tidak jadi dihapus |

### 1.3 Tempatkan ke akun (bind)

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T1.10 | Klik "Tempatkan" → pilih akun IG aktif → "Ikat" | Kolom Akun menampilkan nama akun + badge platform, tombol berubah jadi "Lepas" |
| T1.11 | Buat persona kedua → "Tempatkan" → pilih akun yang SAMA → "Ikat" | Ditolak: "Gagal: akun sudah punya persona lain" |
| T1.12 | Coba ikat persona pertama (sudah menempati akun A) ke akun B | Ditolak: "Gagal: persona sudah dipakai akun lain" |
| T1.13 | Klik "Lepas" pada persona yang menempati akun → konfirmasi | Kolom Akun kembali "Tempatkan", persona bebas diikat lagi |

## 2. Uji warming sesuai persona (nomor 2)

### 2.1 Mapping target minat

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T2.1 | Persona minat "kuliner, kucing" → jalankan dry-run warming (Warming → "Tes jalan (tanpa klik)") | Laporan memuat persona + targets dari `config/ig-targets.json` bagian kuliner & kucing, BUKAN `raffinagita1717` dst |
| T2.2 | Persona minat kosong → dry-run | Targets jatuh ke `default` (raffinagita1717 dll), perilaku lama |
| T2.3 | Persona minat "minatangetidakada" → dry-run | Minat asing diabaikan, jatuh ke `default` |

### 2.2 Jam aktif persona

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T2.4 | Persona jam aktif 08:00-21:00, uji di luar jam itu (mis. 22:00 WIB) | Laporan: `skipped: di luar jam aktif ...` |
| T2.5 | Persona jam aktif 00:00-23:59 (sehari penuh), uji kapan saja | Akun diproses normal |
| T2.6 | Persona jam aktif 22:00-06:00 (lintas tengah malam), uji jam 23:00 | Akun diproses (rentang lewat tengah malam bekerja) |

### 2.3 Like via hashtag (butuh proxy hidup + persenjataan)

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T2.7 | Persona minat kuliner, proxy HP hidup → Warming → "Persenjatai klik beneran" → "Jalankan sekarang" | Like dilakukan di halaman `#kulinerindonesia` dst, laporan `like-hashtag:N` |
| T2.8 | Akun tanpa persona dijalankan bersamaan | Like di feed seperti lama, laporan `like:N` |
| T2.9 | Cek kuota warming tidak dilewati | Jumlah like/follow tidak melebihi jatah tahap (mis. stage1: like 5/hari) |

## 3. Uji daily life generator (nomor 3)

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T3.1 | Halaman Persona → persona yang sudah menempati akun → klik "Tes hari ini" | Pesan hijau berisi daftar aksi + detail "dry-run: ..."; state harian TIDAK bertambah (tes ulang masih menghasilkan aksi) |
| T3.2 | Klik "Jalankan" → dialog konfirmasi → "Ya, jalankan" (tanpa proxy) | Aksi gagal dengan detail jelas (browser gagal buka karena proxy mati), tidak menjatuhkan seluruh run |
| T3.3 | Klik "Jalankan" pada persona yang BELUM menempati akun | Tombol disabled, tidak bisa diklik |
| T3.4 | Jalankan "Tes hari ini" 2x untuk persona yang sama | Kedua kali menghasilkan aksi (dry-run tidak menghabiskan jatah) |
| T3.5 | Jalankan "Jalankan" 2x untuk persona yang sama di hari yang sama | Kedua kali: aksi kedua menghasilkan lebih sedikit / kosong (jatah harian terpakai) — cek `logs/daily-life-state.json` |

### 3.1 Story beneran (butuh proxy hidup)

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T3.6 | Isi bank konten persona (lihat 4.1) → persona jam aktif → "Jalankan" | Aksi `story: ok — story terpasang (...)`, story terlihat di akun IG |
| T3.7 | Akun masih warming stage1-2 → "Jalankan" sampai aksi story terpilih | Ditolak: `kuota warming stageX belum membuka post, story ditahan` |
| T3.8 | Kuota post hari ini sudah habis → jalankan story | Ditolak: `kuota post hari ini habis (N/M)` |
| T3.9 | Bank kosong + AVATARITY_API_KEY tidak diisi → story | Ditolak: `bank kosong dan media AI gagal, story dilewati` |

## 4. Uji bank konten + otomatis (nomor 4)

### 4.1 Bank konten

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T4.1 | Klik "Bank" pada persona → modal terbuka | Modal menampilkan "Bank kosong" bila belum ada isi |
| T4.2 | "Unggah media" → pilih gambar dari komputer | Pesan "Media masuk bank.", thumbnail muncul dengan label "tersedia" |
| T4.3 | Unggah file non-media (mis. .pdf) lewat input | Ditolak (filter multer image/video saja) |
| T4.4 | Klik "Generate AI" (AVATARITY_API_KEY terisi) | Konten AI masuk bank, caption terisi |
| T4.5 | Klik "Generate AI" tanpa API key | Pesan merah 502 "gambar AI gagal (cek AVATARITY_API_KEY / kuota)" |
| T4.6 | Klik "Hapus" pada satu konten → konfirmasi | Konten hilang dari grid |
| T4.7 | Tutup modal (klik backdrop / tombol Tutup) | Modal tertutup, tidak ada error konsol |

### 4.2 Pola pemakaian bank

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T4.8 | Isi bank 2 media → jalankan story 2x (hari berbeda atau kuota post terpisah) | Story ke-1 pakai media pertama, ke-2 pakai media kedua (FIFO) |
| T4.9 | Jalankan story ke-3 saat bank habis | Media pertama dipakai lagi (daur ulang), label di bank kembali "tersedia" lalu "sudah dipakai" |

### 4.3 Daily life otomatis

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T4.10 | Toggle "Daily life otomatis" di kanan atas → nyala | Pesan "Daily life: OTOMATIS (cron 20 menit)", `config/daily-life.json` berisi `{"enabled":true,"mode":"auto"}` |
| T4.11 | Tunggu 20 menit pada jam aktif persona, persona belum punya aksi hari ini | Log server: `[daily-life] auto <nama>: ...` dan aksi dieksekusi |
| T4.12 | Tunggu 20 menit pada jam NON-aktif persona | Tidak ada eksekusi (di-skip jam aktif) |
| T4.13 | Persona sudah punya aksi hari ini → tunggu cron | Tidak ada eksekusi ganda |
| T4.14 | Toggle dimatikan | Cron berhenti mengeksekusi (config enabled=false) |

## 4b. Uji adopsi akun lama (nomor 5)

Untuk akun IG yang lahir SEBELUM fitur persona. Arah: persona mengikuti akun, bukan sebaliknya. Username TIDAK diganti.

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T5.1 | Halaman Persona → tombol "Adopsi Akun Lama" | Modal berisi daftar akun IG yang belum punya persona (username + email) |
| T5.2 | Semua akun sudah punya persona → buka modal | Pesan "Semua akun IG sudah punya persona." |
| T5.3 | Pilih satu akun → "Buat persona" | Modal preview: usulan persona (nama, gender, usia, bio, minat, kota, tone). Sumber "dari AI" bila AI hidup, "fallback" bila tidak |
| T5.4 | Klik "Generate semua" | Usulan persona dibuat ulang (nama/bio/minat bisa berubah), form terisi ulang otomatis |
| T5.5 | Ubah salah satu field manual (mis. kota) → "Adopsi" | Persona tersimpan sesuai form, terikat ke akun, pesan konfirmasi |
| T5.6 | Centang "Pasang bio ini ke profil IG" → "Adopsi" (proxy + sesi login akun hidup) | Pesan "Bio terpasang ke profil IG." — cek profil IG dari browser, bio sesuai |
| T5.7 | Sama seperti T5.6 tapi proxy mati | Pesan "Bio gagal: ... (pasang manual)" — persona tetap tersimpan, bio gagal tidak membatalkan adopsi |
| T5.8 | Adopsi akun yang SUDAH punya persona | Ditolak: "akun sudah punya persona: ..." |
| T5.9 | Adopsi akun non-IG | Tidak muncul di daftar kandidat (hanya IG) |
| T5.10 | Username akun maskulin (mis. `budi_otomotif`) | Usulan persona laki-laki / nama netral-maskulin, bukan "Rina" |
| T5.11 | Cek profil IG setelah adopsi | Username TIDAK berubah, hanya bio yang terpasang |

### 4c. Adopsi massal (semua akun sekaligus)

| ID | Langkah | Hasil diharapkan |
|---|---|---|
| T5.12 | Modal Adopsi → tombol "Adopsi Semua (N)" muncul saat ada kandidat | N = jumlah kandidat |
| T5.13 | Klik "Adopsi Semua" → konfirmasi → "Ya, adopsi semua" | Pesan berisi hasil per akun: `username: NamaPersona` satu baris per akun |
| T5.14 | Cek tabel Persona setelahnya | Semua kandidat jadi persona, masing-masing terikat ke akunnya, jam aktif berbeda-beda |
| T5.15 | Perhatikan jam aktif antar persona | Tidak seragam (acak 06:00-09:45 mulai, 20:00-23:30 selesai) |
| T5.16 | Bio terpasang? (proxy + sesi hidup) | Pesan per akun: "bio terpasang" / "bio gagal: ..." (persona tetap tersimpan walau bio gagal) |
| T5.17 | Buka modal Adopsi lagi setelah massal | "Semua akun IG sudah punya persona." |

## 5. Uji non-fungsional

| ID | Aspek | Langkah | Hasil diharapkan |
|---|---|---|---|
| N1 | Mobile | Buka halaman Persona di lebar 390px | Tidak ada overflow horizontal, tombol tetap bisa diklik (min 44px), tabel scroll di dalam kartu |
| N2 | Keyboard | Tab melewati semua tombol form + tabel | Fokus terlihat jelas, Enter mengaktifkan tombol, Escape menutup modal |
| N3 | Konsol | Buka halaman Persona, buka modal Bank, jalankan dry-run | Tidak ada error/warning merah di console browser |
| N4 | Server log | Jalankan semua di atas sambil pantau log server | Tidak ada unhandled rejection; error per-akun tidak menjatuhkan proses |
| N5 | Stateless restart | Restart server di tengah sesi | Persona, bank, dan state harian tetap (data di SQLite + JSON file, bukan memori) |

## 6. Urutan uji yang disarankan (40-55 menit)

1. Prasyarat P1-P3 (5 menit)
2. Blok 1.1-1.3: buat/edit/hapus/ikat persona (10 menit, aman tanpa proxy)
3. Blok 2.1-2.2: dry-run warming + jam aktif (10 menit, aman tanpa proxy)
4. Blok 3 T3.1-T3.5: daily life dry-run + jatah harian (5 menit, aman)
5. Blok 4.1-4.2: bank konten (10 menit, aman; T4.4-T4.5 butuh API key)
6. Blok 4b: adopsi akun lama (5 menit; T5.6 butuh proxy hidup)
7. Blok 2.3 + 3.1 + 4.3: eksekusi beneran (butuh proxy hidup + persenjataan; lakukan terakhir)

## Lampiran A — Yang sudah diuji otomatis (26 Des 2026)

| Uji | Hasil |
|---|---|
| `persona.create` valid / nama kosong / usia 9 | PASS: ok id=1 / error "nama persona wajib" / error "usia harus 13-70" |
| `persona.update` ubah nama+kota | PASS |
| `persona.bind` ok / ganda akun / ganda persona | PASS: ok / "akun sudah punya persona lain" / "persona sudah dipakai akun lain" |
| `persona.unbind` lalu bind ulang | PASS |
| `persona.list` bentuk data (interests array, activeHours objek, activeNow bool) | PASS |
| API HTTP: GET/POST/PUT/DELETE + bind/unbind (dengan API key) | PASS (bind ditolak benar saat akun kosong) |
| `personaTargets`: minat kuliner+kucing → 10 follow + 8 hashtag gabungan | PASS |
| `personaTargets`: minat asing diabaikan, minat kosong fallback default | PASS |
| `personaActiveNow`: 00:00-23:59 aktif; 01:00-02:00 non-aktif siang; lintas malam bool | PASS |
| Executor dry-run dengan persona terikat | PASS: laporan memuat `persona` + `targets` |
| Bank: path luar ditolak; FIFO pertama dulu; daur ulang; persona kosong null; hapus | PASS |
| Daily-life generator: 1-3 aksi; tidak mengulang hari yang sama; dry-run tak konsumsi state | PASS |
| Adopsi: nameFromEmail (budi.santoso92 → Budi Santoso, rina_kuliner24 → Rina Kuliner) | PASS |
| Adopsi: guessGender (budi → laki-laki, rina → perempuan, xyz → default perempuan) | PASS |
| Adopsi preview fallback (AI tak terkonfigurasi): persona cocok username maskulin | PASS: "Budi Santoso", laki-laki, source fallback |
| Adopsi apply: persona dibuat + terikat ke akun | PASS |
| Adopsi preview ulang / apply ganda / non-IG | PASS: ditolak dengan alasan jelas |
| Adopsi massal (dry-run + beneran): 3 kandidat -> 3 persona dari identitas masing-masing | PASS: rina_kulinerbdg->Rina Sari, budi_otomotif->Budi Santoso, putri_traveling->Putri Maya |
| Jam aktif acak antar persona (bervariasi, format HH:MM benar) | PASS |
| Bulk ulang setelah semua teradopsi: total 0 | PASS |
| `npm run build` frontend | PASS (chunk Persona ~18 kB) |
| Boot server penuh | PASS (boot test gagal EADDRINUSE karena server produksi sudah jalan di port 3000, bukan error kode) |

## Lampiran B — Bug yang ditemukan & diperbaiki saat pengembangan

| Bug | Dampak | Status |
|---|---|---|
| `node_modules/multer/node_modules/mime-types/package.json` berisi binary korup | Server gagal boot (ERR_INVALID_PACKAGE_CONFIG) | Diperbaiki: folder nested dihapus, multer memakai mime-types root yang sehat |
| server.js tertimpa isi salah saat pengembangan (salah tool) | Seluruh server.js hilang sementara | Diperbaiki: restore dari git + Persona API ditulis ulang, diverifikasi syntax + boot |
| Deklarasi ganda `openAdopt`/`previewAdopt`/`regenerateAdopt`/`applyAdopt` di Persona.jsx | Build gagal (esbuild duplicate symbol) | Diperbaiki: blok duplikat dihapus, build sukses |
