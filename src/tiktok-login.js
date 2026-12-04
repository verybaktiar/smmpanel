'use strict';

/**
 * Login otomatis TikTok untuk 1 akun lalu simpan session cookies (kanonik + tt-<alias>.json).
 * Run: node src/tiktok-login.js <email> <password> [proxy] [--keep-open]
 *      node src/tiktok-login.js --google <email-google> [proxy] [--keep-open]
 *      --google             : login lewat tombol "Continue with Google" di TikTok.
 *                             Sandi Google dibaca dari env GOOGLE_PASSWORD, bukan argumen.
 *                             Bila TikTok meminta OTP, isi dari env TIKTOK_OTP atau ketik di terminal.
 *      --desktop            : paksa viewport/UA desktop walau bukan mode Google.
 *      --profile <dir>      : bila diisi, browser jalan persistent-context dgn profil itu
 *                             (cookies yang sudah ada ikut dipakai — login biasanya instan)
 *      --manual             : tunggu verifikasi/2FA manual di Chrome sampai 5 menit
 *      --keep-open          : browser dibiarkan terbuka setelah login sukses
 * Keluar: print "HASIL: LOGIN OK" / "HASIL: LOGIN GAGAL" (create-runner membaca lebih detail via file cookies).
 */
require('dotenv').config();
const { chromium } = require('patchright');
const path = require('path');
const fs = require('fs');
const readline = require('readline');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

function parseProxy(str) {
  if (!str || str === 'direct') return undefined;
  const p = String(str).trim().split(':');
  const proxy = { server: `http://${p[0]}:${p[1]}` };
  if (p[2]) { proxy.username = p[2]; proxy.password = p.slice(3).join(':'); }
  return proxy;
}

/** Coba login via cookie session yang sudah ada (profil persisten) — cek ke tiktok.com/prefetch atau /foryou */
async function hasActiveSession(context) {
  try {
    const cookies = await context.cookies('https://www.tiktok.com');
    if (!cookies.some((c) => /^sessionid(_ss)?/.test(c.name))) return false;
    const page = await context.newPage();
    await page.goto('https://www.tiktok.com/foryou', { timeout: 45000, waitUntil: 'domcontentloaded' }).catch(() => null);
    for (let i = 0; i < 10; i++) {
      await sleep(2500);
      const t = (await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '')) || '';
      if (/foryou|following/i.test(page.url()) && !/log ?in|daftar|sign ?up/i.test(t.slice(0, 400))) return true;
    }
    return false;
  } catch (e) { return false; }
}

// Klik Next/Berikutnya di halaman Google. ID identifierNext/passwordNext paling
// stabil; teks dipakai sebagai cadangan untuk halaman consent.
async function klikGoogleNext(p) {
  const btn = p.locator('#identifierNext, #passwordNext, button:has-text("Berikutnya"), button:has-text("Next")').first();
  if (await btn.count()) { await btn.click({ timeout: 6000 }).catch(() => {}); return true; }
  return false;
}

function tanyaOtp(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (jawab) => {
      rl.close();
      resolve(String(jawab || '').replace(/\D/g, '').slice(0, 6));
    });
  });
}

// TikTok kerap meminta verifikasi identitas setelah OAuth Google di perangkat
// baru. Pilih jalur Telepon (email domain ini bisa saja tanpa inbox), minta
// kode, lalu isi. Kode bisa dari env TIKTOK_OTP atau terminal.
async function tanganiVerifikasiTikTok(page) {
  const modal = page.getByText(/verifikasi identitas|verifikasi bahwa ini memang anda/i).first();
  if (!(await modal.count()) || !(await modal.isVisible().catch(() => false))) return false;
  console.log('[tt] verifikasi identitas diminta');

  const telepon = page.getByText(/^Telepon/).first();
  if (await telepon.count() && await telepon.isVisible().catch(() => false)) {
    console.log('[tt] pilih verifikasi lewat Telepon');
    await telepon.click().catch(() => {});
    await sleep(2000);
  }

  // Tombol kirim kode bisa berlabel "Kirim kode", "Lanjutkan", atau "Berikutnya".
  for (const re of [/kirim kode/i, /kirim/i, /lanjutkan/i, /berikutnya/i]) {
    const b = page.getByRole('button', { name: re }).first();
    if (await b.count() && await b.isVisible().catch(() => false)) {
      await b.click().catch(() => {});
      await sleep(2500);
      break;
    }
  }

  const inp = page.locator('input[placeholder*="kode" i], input[inputmode="numeric"], input[autocomplete="one-time-code"]').first();
  await inp.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  if (!(await inp.count()) || !(await inp.isVisible().catch(() => false))) {
    console.log('[tt] layar input kode tidak muncul — cek tt-verif-otp.png');
    await page.screenshot({ path: 'tt-verif-otp.png' }).catch(() => {});
    return false;
  }

  let code = String(process.env.TIKTOK_OTP || '').replace(/\D/g, '').slice(0, 6);
  if (!code) {
    console.log('[OTP_REQUIRED] Kode verifikasi TikTok dikirim ke nomor terdaftar. Ketik 6 digit lalu Enter.');
    code = await tanyaOtp('Kode OTP: ');
  }
  if (!code) return false;
  await inp.fill(code);
  const next = page.getByRole('button', { name: /berikutnya|lanjutkan|verifikasi/i }).first();
  if (await next.count() && await next.isVisible().catch(() => false)) await next.click().catch(() => {});
  await sleep(5000);
  return true;
}

// Login TikTok lewat tombol "Continue with Google". Google bisa membuka popup
// atau redirect di tab yang sama; keduanya ditangani. Kalau Google meminta
// verifikasi tambahan, hentikan dengan pesan jelas, jangan menebak.
async function loginGoogle(page, context, email, password) {
  // TikTok merender tombol ini sebagai div[role="link"], bukan button.
  let tombol = page.locator('button, a, div[role="button"], div[role="link"]')
    .filter({ hasText: /continue with google|lanjutkan dengan google|sign in with google/i }).first();
  if (!(await tombol.count())) {
    tombol = page.getByText(/continue with google|lanjutkan dengan google|sign in with google/i).first();
  }
  if (!(await tombol.count())) throw new Error('Tombol "Continue with Google" tak ada di halaman login TikTok');
  await tombol.waitFor({ state: 'visible', timeout: 30000 });
  console.log('[google] klik Continue with Google');
  const popupP = context.waitForEvent('page', { timeout: 20000 }).catch(() => null);
  await tombol.click({ timeout: 10000 }).catch(() => {});
  let gp = await popupP;
  if (!gp) {
    await page.waitForURL(/accounts\.google\.com/, { timeout: 20000 }).catch(() => {});
    gp = page;
  }
  await gp.waitForLoadState('domcontentloaded').catch(() => {});
  await sleep(rand(1500, 2500));
  console.log('[google] halaman:', gp.url().slice(0, 140));

  // Pemilih akun: klik email yang cocok bila Google menampilkannya.
  const akun = gp.getByText(email, { exact: false }).first();
  const akunN = await akun.count();
  console.log('[google] kandidat akun:', akunN, akunN ? await akun.isVisible().catch(() => false) : '-');
  if (akunN && await akun.isVisible().catch(() => false)) {
    await akun.click({ timeout: 5000 }).catch(() => {});
    await sleep(2500);
  }

  // Email, bila Google meminta ulang.
  const emailBox = gp.locator('input[type="email"], input[name="identifier"]').first();
  const emailN = await emailBox.count();
  console.log('[google] input email:', emailN, emailN ? await emailBox.isVisible().catch(() => false) : '-');
  if (emailN && await emailBox.isVisible().catch(() => false)) {
    await emailBox.fill(email, { timeout: 5000 }).catch(() => {});
    await klikGoogleNext(gp);
    await sleep(2500);
    console.log('[google] email terkirim, url:', gp.url().slice(0, 100));
  }

  // Sandi Google. Tidak pernah dicetak ke log.
  const passBox = gp.locator('input[type="password"]').first();
  await passBox.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  const passN = await passBox.count();
  console.log('[google] input sandi:', passN, passN ? await passBox.isVisible().catch(() => false) : '-');
  if (passN && await passBox.isVisible().catch(() => false)) {
    await passBox.fill(password, { timeout: 5000 }).catch(() => {});
    await klikGoogleNext(gp);
    console.log('[google] sandi terkirim');
    await sleep(3000);
  }

  // Consent/allow, maksimal 6 layar.
  for (let i = 0; i < 6; i++) {
    const t = await gp.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '');
    console.log('[google] consent', i, gp.url().slice(0, 80), t.replace(/\s+/g, ' ').slice(0, 100));
    if (/verify it.s you|verifikasi|2-step|2 langkah|captcha|unusual traffic|tidak biasa/i.test(t)) {
      console.log('[google] perlu verifikasi manual:', t.replace(/\s+/g, ' ').slice(0, 180));
      break;
    }
    const lanjut = gp.locator('button, div[role="button"]')
      .filter({ hasText: /^(continue|lanjutkan|allow|izinkan|accept|terima|i agree|saya setuju)$/i }).first();
    if (await lanjut.count() && await lanjut.isVisible().catch(() => false)) {
      await lanjut.click().catch(() => {});
      await sleep(2500);
    } else break;
  }

  // Tunggu TikTok memasang sessionid; kalau muncul layar verifikasi, tangani dulu.
  let settled = '';
  let verifDitangani = false;
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const cs = await context.cookies('https://www.tiktok.com').catch(() => []);
    if (cs.some((c) => /^sessionid(_ss)?/.test(c.name))) { settled = 'sessionid-ada'; break; }
    if (!verifDitangani && i >= 2) {
      verifDitangani = await tanganiVerifikasiTikTok(page);
    }
    if (i % 5 === 0) console.log('[google] tunggu session', i, page.url().slice(0, 80));
  }
  if (!settled) {
    await page.screenshot({ path: 'tt-login-google-fail.png' }).catch(() => {});
    throw new Error('sessionid TikTok belum muncul setelah Google login. Cek tt-login-google-fail.png');
  }
  console.log('[google] sessionid TikTok diterima');
}

(async () => {
  const args = process.argv.slice(2);
  const MANUAL = args.includes('--manual');
  const KEEP_OPEN = args.includes('--keep-open') || MANUAL;
  const GOOGLE = args.includes('--google');
  const DESKTOP = GOOGLE || args.includes('--desktop');
  const PROF = args.includes('--profile') ? args[args.indexOf('--profile') + 1] : null;
  // Hapus nilai --profile <val> dari sisa arg supaya tidak salah baca sbg email/password.
  const profIdx = args.indexOf('--profile');
  const profVal = profIdx !== -1 ? args[profIdx + 1] : null;
  const rest = args.filter((a, i) => a !== '--keep-open' && a !== '--manual' && a !== '--google' && a !== '--desktop'
    && a !== '--profile' && i !== profIdx + 1);
  const pos = rest.filter(Boolean);
  const email = pos[0] || '';
  // Mode Google: sandi TikTok tidak ada, yang dipakai sandi akun Google dari env.
  // Mode biasa: utamakan argumen, lalu env TIKTOK_PASSWORD agar sandi tak tampil di proses.
  const password = GOOGLE
    ? String(process.env.GOOGLE_PASSWORD || '')
    : (pos[1] || String(process.env.TIKTOK_PASSWORD || ''));
  const proxyStr = GOOGLE ? pos[1] : pos[2];
  if (!email || !password) {
    console.error('Pemakaian: node src/tiktok-login.js <email> [pass] [proxy] [--manual] [--profile <dir>] [--keep-open]');
    console.error('        Sandi boleh dari env TIKTOK_PASSWORD (lebih aman, tidak tampil di process list).');
    console.error('        node src/tiktok-login.js --google <email-google> [proxy] [--keep-open]  (GOOGLE_PASSWORD dari env)');
    process.exit(1);
  }

  const stealth = require('./stealth');
  const UA = DESKTOP
    ? stealth.alignUaVersion('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', process.env.TT_UA_VERSION || '131.0.0.0')
    : stealth.alignUaVersion('Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36', process.env.TT_UA_VERSION || '131.0.0.0');

  let browser = null;
  const launchOpts = { headless: false, args: stealth.launchArgs(), proxy: parseProxy(proxyStr) };
  // Profil persisten punya launch sendiri — jangan buka browser kosong kedua.
  if (!PROF) {
    try { browser = await chromium.launch({ ...launchOpts, channel: 'chrome' }); console.log('Chrome asli dipakai'); }
    catch (e) { browser = await chromium.launch(launchOpts); console.log('Chromium fallback'); }
  }

  let context = null;
  let ok = false;
  try {
    if (PROF) fs.mkdirSync(PROF, { recursive: true });
    const ctxView = DESKTOP
      ? { viewport: { width: 1366, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }
      : { viewport: { width: 412, height: 896 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
    context = PROF
      ? await chromium.launchPersistentContext(PROF, { ...launchOpts, ...ctxView, locale: 'id-ID', timezoneId: 'Asia/Jakarta', userAgent: UA })
      : await (await browser.newContext({ ...ctxView, locale: 'id-ID', timezoneId: 'Asia/Jakarta', userAgent: UA }));
    const FP = { userAgent: UA, languages: ['id-ID', 'id', 'en-US', 'en'] };
    context.on('page', (pg) => stealth.attachPageHardening(context, pg, FP, { langOnly: true }).catch(() => {}));
    // Paritas openAccountBrowser (browser.js): konfig spoof akun di accounts.fingerprint_json untuk attack surface identik dgn Buka.
    try {
      const db = require('./db');
      await db.waitReady();
      const rows = await db.rawAll('SELECT id, fingerprint_json FROM accounts WHERE email = ?', [email]);
      if (rows[0] && rows[0].fingerprint_json) {
        await context.addInitScript(stealth.spoofInitScript(JSON.parse(rows[0].fingerprint_json)));
        console.log('Spoof fingerprint akun diterapkan (dari fingerprint_json)');
      } else if (rows[0]) {
        const cfg = await require('./stealth').ensureSpoofConfig({ id: rows[0].id, name: (email || '').split('@')[0], email, fingerprint_json: null });
        await context.addInitScript(stealth.spoofInitScript(cfg));
        console.log('Spoof fingerprint baru dibuat + disimpan');
      }
    } catch (e) { console.log('Spoof fingerprint dilewati:', e.message.slice(0, 80)); }

    const page = await context.newPage();
    // Track: langsung ke login page, bukan signup — supaya hash TikTok utk si mendaftar tidak dipakai.
    await page.goto(GOOGLE ? 'https://www.tiktok.com/login' : 'https://www.tiktok.com/login/phone-or-email/email', { timeout: 60000, waitUntil: 'domcontentloaded' });
    await sleep(rand(3000, 5000));

    // Sudah login di profil persistent? Cukup konfirmasi, no reauth needed.
    if (await hasActiveSession(context)) {
      ok = true;
      console.log('Session profil masih aktif — login tanpa isi form ulang.');
    } else if (GOOGLE) {
      await loginGoogle(page, context, email, password);
      ok = true;
    } else {
      for (const name of [/decline/i, /reject/i, /tolak/i, /nanti saja/i, /not now/i]) {
        const b = page.getByRole('button', { name }).first();
        if ((await b.count()) > 0) { await b.click().catch(() => {}); await sleep(1500); break; }
      }

      // isi email & password seperti manusia
      const emailBox = page.locator('input[name="username"], input[type="email"], input[placeholder*="email" i]').first();
      const passBox = page.locator('input[type="password"]').first();
      await emailBox.waitFor({ state: 'visible', timeout: 20000 });
      await emailBox.click(); await sleep(rand(400, 900));
      await emailBox.type(email, { delay: rand(60, 160) });
      await sleep(rand(500, 1100));
      await passBox.click(); await sleep(rand(300, 700));
      await passBox.type(password, { delay: rand(60, 160) });
      console.log('Kredensial terisi, klik Masuk...');
      // Tombol "Log in"/"Masuk" versi div-role-button di UI TikTok mobile kadang menyatu dgn form action,
      // jadi fokus + Enter dulu, klik tombol actual bila ada (paritas actions.js)
      const submit = page.locator('button[type="submit"], button[data-e2e="login-button"], form button').first();
      if ((await submit.count()) > 0) { await submit.click().catch(() => {}); }
      else { await passBox.press('Enter').catch(() => {}); }

      // Poll: 40 detik normal, 5 menit di mode --manual (2FA/verifikasi).
      let settled = '';
      let totpDiisi = false;
      const maxPoll = MANUAL ? 150 : 20;
      for (let i = 0; i < maxPoll; i++) {
        await sleep(2000);
        const cs = await context.cookies('https://www.tiktok.com');
        if (cs.some((c) => /^sessionid(_ss)?/.test(c.name))) { settled = 'sessionid-ada'; break; }
        const t = (await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '')) || '';
        if (MANUAL && i % 5 === 0) {
          console.log(`[manual] menunggu verifikasi/session (${i * 2}s) — selesaikan di jendela Chrome bila diminta`);
        }
        const errM = /password.*incorrect|kata sandi.*salah|tidak cocok|max.*attempts|terlalu.*percobaan|disabled|dinonaktifkan|suspend/i.exec(t);
        if (errM) { settled = 'tiktok-menolak: ' + errM[0].slice(0, 90); break; }
        // Challenge 2FA TOTP (paritas ig-relogin.js): kunci tersimpan di accounts.totp_secret_enc,
        // kode dihitung panel (bot jadi Google Authenticator-nya). Tanpa kunci, tetap manual.
        if (!totpDiisi && /(verifikasi dua langkah|2-step verification|two.?factor|enter.*code|kode verifikasi|security check|verification code)/i.test(t)) {
          totpDiisi = true;
          console.log('[tt] challenge 2FA terdeteksi, coba isi kode dari kunci tersimpan...');
          try {
            const db = require('./db'); await db.waitReady();
            const acc = (await db.rawAll('SELECT id FROM accounts WHERE email = ?', [email]))[0];
            if (acc && acc.id) {
              const tc = await db.accountTotpCode(acc.id);
              const box = page.locator('input[type="text"], input[inputmode="numeric"], input[name*="code" i], input[placeholder*="code" i], input[placeholder*="kode" i]').first();
              if (tc && tc.code && await box.count()) {
                await box.click().catch(() => {});
                await box.type(String(tc.code), { delay: rand(80, 180) }).catch(() => {});
                await sleep(800);
                page.locator('button[type="submit"], button[data-e2e="verify-button"], form button').first().click().catch(() => {});
                console.log('[tt] kode 2FA dikirim:', tc.code);
              } else if (!tc || !tc.code) console.log('[tt] kunci 2FA tidak terbaca: ' + ((tc && tc.error) || 'tanpa_totp') + ' — isi manual di jendela Chrome');
              else console.log('[tt] kolom kode tidak ditemukan — isi manual di jendela Chrome');
            }
          } catch (e) { console.log('[tt] baca kunci 2FA gagal: ' + e.message); }
        }
      }
      console.log('Status submit:', settled || 'belum jelas');
      if (!settled || !/sessionid-ada/.test(settled)) {
        await page.screenshot({ path: `tt-login-fail.png` }).catch(() => {});
        throw new Error(settled || `TikTok tak merespons ${MANUAL ? '5 menit' : '40 detik'} — cek tt-login-fail.png`);
      }
      ok = true;
    }

    if (ok) {
      const cookies = await context.cookies('https://www.tiktok.com');
      const sessionDir = path.join(__dirname, '..', 'sessions');
      fs.mkdirSync(sessionDir, { recursive: true });
      const alias = String(email || '').split('@')[0];
      const sessPath = path.join(sessionDir, `tt-${alias}.json`);
      const existing = fs.existsSync(sessPath) ? JSON.parse(fs.readFileSync(sessPath, 'utf8')) : {};
      fs.writeFileSync(sessPath, JSON.stringify({
        ...existing, platform: 'tiktok', email, password: GOOGLE ? null : password,
        cookies, created_at: existing.created_at || new Date().toISOString(),
        login_at: new Date().toISOString(), proxy: proxyStr || existing.proxy || null,
      }, null, 2));
      console.log('Session cookies disimpan:', sessPath, `(${cookies.length} cookies)`);
      // kanonik sessions/<nama>/cookies.json — paritas sinkronisasi kanonik dari ig-relogin.js.
      // Ini dipakai tombol Buka (server.js /api/accounts/:id/open) utk awetkan login saat membuka browser.
      try {
        const db = require('./db');
        await db.waitReady();
        const rows = await db.rawAll('SELECT id, name FROM accounts WHERE email = ?', [email]);
        const accName = (rows[0] && rows[0].name) || alias;
        const canonDir = path.join(sessionDir, accName);
        fs.mkdirSync(canonDir, { recursive: true });
        fs.writeFileSync(path.join(canonDir, 'cookies.json'), JSON.stringify({
          platform: 'tiktok', username: accName, email, password: GOOGLE ? null : password, proxy: proxyStr || existing.proxy || null,
          cookies, login_at: new Date().toISOString(), updated_from: 'tiktok-login',
        }, null, 2));
      } catch (e) { console.log('Sinkron kanon gagal (non-fatal):', e.message.slice(0, 80)); }
    }
  } catch (e) {
    console.log('GAGAL:', e.message.split('\n')[0]);
  } finally {
    if (!(KEEP_OPEN && ok)) {
      // Persistent context menutup browser-nya sendiri; standalone context butuh browser.close() ikut.
      if (context) await context.close().catch(() => {});
      else if (browser) await browser.close().catch(() => {});
    }
  }
  console.log(ok ? '\nHASIL: LOGIN OK \u2705' : '\nHASIL: LOGIN GAGAL \u274c');
  if (KEEP_OPEN && ok) {
    console.log('\n*** BROWSER DIBIARKAN TERBUKA — lanjut pakai akun di sana. Ctrl+C utk tutup. ***');
    process.on('SIGINT', async () => {
      if (context) await context.close().catch(() => {});
      else if (browser) await browser.close().catch(() => {});
      process.exit(0);
    });
    await new Promise(() => {});
  }
  process.exit(ok ? 0 : 1);
})();
