'use strict';
// Adopsi akun lama ke persona: akun yang lahir sebelum fitur persona punya
// username, email, dan profil yang sudah ada. Arah pemetaan: persona mengikuti
// akun, bukan akun dipaksa mengikuti persona (ganti username = sinyal besar ke IG).
//
// Alur:
// - preview(accountId): kumpulkan bahan (username, email, platform, proxy, status)
//   dan minta AI menyusun persona yang cocok. AI gagal → fallback deterministik
//   dari nama email (mis. budi.santoso → Budi Santoso, gender netral default).
// - apply(accountId, personaFields): buat persona + ikat ke akun.
// - setInstagramBio(accountId, bio): sekali saja saat adopsi, pasang bio persona
//   ke profil IG via browser. Username TIDAK diganti (sengaja, lihat komentar).

const db = require('./db');

// Nama layak dari lokal email: "budi.santoso92" → "Budi Santoso" (angka dibuang).
function nameFromEmail(email) {
  const local = String(email || '').split('@')[0];
  const clean = local.replace(/[0-9]+/g, '').replace(/[._-]+/g, ' ').trim();
  if (!clean) return '';
  return clean.split(' ')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

// Dugaan gender dari nama Indonesia umum. Netral → default 'perempuan'
// (akun IG farm mayoritas perempuan; lebih aman dari data signup Gmail).
const NAMA_PEREMPUAN = ['putri', 'sari', 'rina', 'dewi', 'ayu', 'ratna', 'intan', 'melati', 'siti', 'ani', 'wati', 'nur', 'fitri', 'lina', 'maya', 'citra', 'indah', 'puspa', 'aster', 'lia'];
const NAMA_LAKI = ['budi', 'agus', 'bambang', 'joko', 'andi', 'rizky', 'dedi', 'gunawan', 'hadi', 'wahyu', 'fajar', 'bayu', 'bagus', 'dimas', 'adi', 'yoga', 'arta', 'gilang', 'reza', 'farhan'];

function guessGender(nama) {
  const n = String(nama || '').toLowerCase();
  if (NAMA_PEREMPUAN.some((k) => n.includes(k))) return 'perempuan';
  if (NAMA_LAKI.some((k) => n.includes(k))) return 'laki-laki';
  return 'perempuan';
}

async function preview(accountId) {
  const rows = await db.rawAll('SELECT * FROM accounts WHERE id = ?', [accountId]);
  if (!rows.length) return { error: 'akun tidak ditemukan' };
  const account = rows[0];
  if (account.platform !== 'ig') return { error: 'adopsi hanya untuk akun Instagram' };
  const existing = await db.getPersonaByAccount(accountId);
  if (existing) return { error: `akun sudah punya persona: ${existing.name}` };

  const nama = nameFromEmail(account.email);
  const hint = {
    username: account.name,
    email: account.email,
    namaTebakan: nama || account.name,
    genderTebakan: guessGender(nama || account.name),
    kotaTebakan: '', // AI mengisi dari bio lama bila ada; kosong = biarkan operator
    platform: account.platform,
    status: account.status,
  };

  // AI menyusun persona; gagal → fallback deterministik tanpa minat (operator isi manual).
  let persona = null;
  try {
    const { generateContent } = require('./ai');
    const prompt = `Susun identitas persona Instagram untuk akun lama berikut.

Username IG: ${account.name}
Email pendaftaran: ${account.email}
Tebakan nama dari email: ${hint.namaTebakan}

Aturan:
- Persona harus COCOK dengan username & email, jangan berlawanan (username maskulin = persona laki-laki).
- Bahasa Indonesia. Nama depan saja untuk persona (nama panggilan, bukan nama resmi).
- Usia 18-35. Kota: kota besar Indonesia.
- Minat: 2-3 minat yang wajar untuk persona ini (dari daftar: kuliner, kucing, otomotif, sepeda, fashion, kecantikan, travel, olahraga, game, tanaman, musik, film, buku, teknologi, keuangan).
- Bio: maksimal 100 karakter, gaya akun IG Indonesia asli, tanpa hashtag.
- Gaya bahasa: santai | ceria | profesional | lucu (pilih satu yang cocok).

Balas HANYA JSON valid tanpa penjelasan, format:
{"name":"","gender":"perempuan|laki-laki","age":24,"bio":"","interests":["",""],"tone":"santai","city":""}`;
    const out = await generateContent(prompt, { maxTokens: 600 });
    const m = /\{[\s\S]*\}/.exec(String(out || ''));
    if (!m) throw new Error('AI tidak mengembalikan JSON');
    const j = JSON.parse(m[0]);
    persona = {
      name: String(j.name || hint.namaTebakan).trim().slice(0, 60),
      gender: j.gender === 'laki-laki' ? 'laki-laki' : hint.genderTebakan,
      age: Number(j.age) || 24,
      bio: String(j.bio || '').trim().slice(0, 150),
      interests: Array.isArray(j.interests) ? j.interests.map((x) => String(x).toLowerCase().trim()).filter(Boolean).slice(0, 3) : [],
      tone: ['santai', 'ceria', 'profesional', 'lucu'].includes(j.tone) ? j.tone : 'santai',
      city: String(j.city || '').trim().slice(0, 40),
      source: 'ai',
    };
  } catch (e) {
    console.warn('[adopt] AI gagal, fallback deterministik:', e.message);
    persona = {
      name: hint.namaTebakan,
      gender: hint.genderTebakan,
      age: 24,
      bio: '',
      interests: [],
      tone: 'santai',
      city: hint.kotaTebakan,
      source: 'fallback',
    };
  }
  return { ok: true, account: { id: account.id, name: account.name, email: account.email, platform: account.platform }, persona };
}

async function apply(accountId, fields) {
  const rows = await db.rawAll('SELECT * FROM accounts WHERE id = ?', [accountId]);
  if (!rows.length) return { error: 'akun tidak ditemukan' };
  const account = rows[0];
  if (account.platform !== 'ig') return { error: 'adopsi hanya untuk akun Instagram' };
  const existing = await db.getPersonaByAccount(accountId);
  if (existing) return { error: `akun sudah punya persona: ${existing.name}` };

  const pid = await db.createPersona({
    name: fields.name,
    gender: fields.gender,
    age: fields.age,
    bio: fields.bio,
    interests: fields.interests,
    tone: fields.tone,
    activeHours: fields.activeHours,
    city: fields.city,
    accountId,
  });
  return { ok: true, personaId: pid };
}

// Jam aktif acak yang manusiawi: mulai 06:00-10:00, selesai 20:00-23:30,
// tiap persona beda supaya ritme antar-akun tidak seragam.
function randomActiveHours() {
  const pad = (n) => String(n).padStart(2, '0');
  const startH = 6 + Math.floor(Math.random() * 4);   // 06-09
  const startM = Math.floor(Math.random() * 4) * 15;  // 00/15/30/45
  const endH = 20 + Math.floor(Math.random() * 4);    // 20-23
  const endM = Math.floor(Math.random() * 2) * 30;    // 00/30
  return { start: `${pad(startH)}:${pad(startM)}`, end: `${pad(endH)}:${pad(endM)}` };
}

// Adopsi massal: semua akun IG yang belum punya persona langsung diproses.
// Tiap akun tetap dapat persona dari identitasnya sendiri (preview -> apply),
// bukan persona salinan. Hasil per akun dilaporkan agar operator bisa pantau.
// setBio bila true: bio langsung dipasang ke IG per akun (butuh sesi + proxy).
async function bulk({ setBio = false, dryRun = true } = {}) {
  const candidates = await db.rawAll(`
    SELECT a.id, a.name, a.email
    FROM accounts a
    LEFT JOIN personas p ON p.account_id = a.id
    WHERE a.platform = 'ig' AND p.id IS NULL
    ORDER BY a.id
  `);
  const results = [];
  for (const c of candidates) {
    const prev = await preview(c.id);
    if (prev.error) { results.push({ account: c.name, error: prev.error }); continue; }
    const p = prev.persona;
    if (dryRun) {
      results.push({ account: c.name, persona: p.name, gender: p.gender, age: p.age, bio: p.bio, interests: p.interests, source: p.source, dryRun: true });
      continue;
    }
    const ap = await apply(c.id, {
      name: p.name, gender: p.gender, age: p.age, bio: p.bio,
      interests: p.interests, tone: p.tone, city: p.city,
      activeHours: randomActiveHours(),
    });
    if (ap.error) { results.push({ account: c.name, error: ap.error }); continue; }
    let bioNote = setBio ? '' : 'bio tidak dipasang (setBio nonaktif)';
    if (setBio && p.bio) {
      const b = await setInstagramBio(c.id, p.bio);
      bioNote = b.ok ? 'bio terpasang' : `bio gagal: ${b.reason || b.error}`;
    }
    results.push({ account: c.name, persona: p.name, personaId: ap.personaId, bio: bioNote, source: p.source });
    // Jeda antar akun saat set bio (browser berat, jangan serentak)
    if (setBio) await new Promise((r) => setTimeout(r, 2000 + Math.random() * 3000));
  }
  return { ok: true, dryRun, total: candidates.length, results };
}

// Pasang bio persona ke profil IG. Sekali saat adopsi — username & foto profil
// tidak disentuh di langkah ini (ganti username = sinyal besar; foto opsional manual).
async function setInstagramBio(accountId, bio) {
  const { getAccountForAction } = require('./actions');
  const { openAccountBrowser, humanDelay } = require('./browser');
  const account = await getAccountForAction(accountId);
  if (!account) return { ok: false, reason: 'akun tidak ditemukan' };
  // openAccountBrowser balik { context, browser } — page dibuat dari context.
  const { browser, context } = await openAccountBrowser(account, { headless: true });
  const page = await context.newPage();
  try {
    // Buka langsung halaman edit profil (lebih deterministik daripada klik
    // link "Edit profile" yang teksnya berubah antar rollout).
    await page.goto('https://www.instagram.com/accounts/edit/', { timeout: 45000, waitUntil: 'domcontentloaded' }).catch(() => {});
    await humanDelay(4000, 7000);
    if (/login/i.test(page.url())) return { ok: false, reason: 'not_logged_in' };

    // Textarea bio: WAJIB keyboard.type (bukan fill) — handler React IG baru
    // mengaktifkan tombol Kirim setelah event ketik asli; fill() tidak memicunya
    // sehingga tombol tetap aria-disabled dan bio tidak tersimpan.
    // click() biasa ditutup nav overlay IG = timeout, pakai force.
    const bioBox = page.locator('textarea[name="bio"], textarea[aria-label*="Bio" i], textarea').first();
    if (!(await bioBox.count().catch(() => 0))) return { ok: false, reason: 'kolom bio tidak ditemukan' };
    await bioBox.click({ force: true, timeout: 8000 }).catch(() => {});
    await bioBox.fill('').catch(() => {});
    await page.keyboard.type(String(bio || '').slice(0, 150), { delay: 25 });
    await humanDelay(1500, 3000);

    // Tombol simpan di IG beragam: "Kirim" (ID), "Done"/"Submit"/"Save" (EN),
    // berupa div[role="button"] yang TERTUTUP nav/overlay (pointer events
    // di-intercept). Klik biasa Playwright selalu timeout, jadi klik via JS DOM.
    // Verifikasi keberhasilan: textarea kembali kosong / halaman keluar dialog.
    const bioSebelum = String(bio || '').slice(0, 150);
    const klikHasil = await page.evaluate((teks) => {
      const kandidat = [...document.querySelectorAll('button, div[role="button"]')];
      const tombol = kandidat.find((e) => /^(done|selesai|submit|kirim|simpan|save)$/i.test(e.textContent.trim()));
      if (!tombol) return { found: false };
      if (tombol.getAttribute('aria-disabled') === 'true') return { found: true, disabled: true };
      tombol.click();
      return { found: true, disabled: false };
    }, bioSebelum);
    if (!klikHasil.found) return { ok: false, reason: 'tombol simpan tidak ditemukan' };
    if (klikHasil.disabled) return { ok: false, reason: 'tombol simpan masih disabled (bio tidak berubah?)' };
    await humanDelay(4000, 7000);
    // Verifikasi: IG modern TIDAK menutup dialog setelah simpan dan textarea
    // tetap berisi bio baru — itu tanda berhasil. Gagal = textarea kembali kosong
    // (nilai tidak tersimpan) atau muncul pesan error di dialog.
    const bioSetelah = await page.locator('textarea').first().inputValue().catch(() => null);
    const adaError = await page.locator('text=/gagal|error|try again|coba lagi/i').count().catch(() => 0);
    if (adaError > 0) return { ok: false, reason: 'IG menampilkan pesan error saat simpan' };
    if (!bioSetelah || bioSetelah.trim() === '') return { ok: false, reason: 'bio kosong setelah simpan, kemungkinan gagal' };
    return { ok: true, detail: 'bio terpasang' };
  } catch (e) {
    return { ok: false, reason: String(e.message || e).slice(0, 150) };
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { preview, apply, bulk, setInstagramBio, nameFromEmail, guessGender, randomActiveHours };
