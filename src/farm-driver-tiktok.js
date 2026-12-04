'use strict';
// Sopir HP TikTok: aplikasi asli → layar "Masukkan kode".
//
// Batas tugas: berhenti di gerbang kode. Dua sumber email:
//   1. tmailor (payload.tempMail): sopir membuat inbox baru dan membaca kodenya
//      sendiri dari inbox itu.
//   2. email operator (payload.email): kode diisi di panel (job.payload.otp),
//      karena inbox Gmail pribadi tidak bisa dibaca bot.
// Panel tetap jadi cadangan di kedua jalur. Setelah kode diterima, sopir
// melaporkan layar berikutnya lalu selesai. Sandi/ultah/username belum disentuh
// supaya akun setengah jadi tidak tertinggal tanpa jejak.
//
// Jalur dibaca dari HP nyata (2 Nov):
//   Beranda → Profil → "Buat akun" → "Gunakan metode lain" →
//   "Lanjutkan dengan Email" → isi "Alamat email" → "Lanjutkan" → "Masukkan kode".
//
// Email: `input text` mengubah spasi jadi %s dan TikTok menolak alamat berspasi.
// Semua spasi dibuang SEBELUM mengetik (bukan cuma ujung, tempelan dari
// spreadsheet sering membawa spasi di tengah), lalu isi kolom dibaca ulang dari
// dump. Kalau tidak sama persis, sopir berhenti tanpa submit.
//
// Pakai: node src/farm-driver-tiktok.js <jobId> [--go]
const fs = require('fs');
const farm = require('./adb-farm');
const rooms = require('./adb-rooms');
const hpIp = require('./hp-ip');
// Modul IP dipisah agar IG/FB memakai pembacaan + rotasi yang sama; nama ini
// tetap diekspor supaya pemanggil lama tidak pecah.
const { parseIpHp, ipHpSekarang } = hpIp;
const orchestra = require('./farm-orchestra');
const { pesanIpNotAllowed, isIpNotAllowed } = require('../lib/mail-worker/tmailor');
const { createTmailorClient } = require('../lib/mail-worker/tmailor-client');
const { extractOtp } = require('../lib/mail-worker/otp');

try { require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') }); } catch (e) { /* OTP manual tetap jalan */ }

const TT = farm.APPS.tiktok;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const human = (a, b) => sleep(a + Math.random() * (b - a));

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

const RE = {
  kode: /masukkan kode|verification code|enter (the )?code|periksa email anda|check your email/i,
  emailForm: /alamat email|email address/i,
  emailMethod: /lanjutkan dengan email|continue with email/i,
  // Opsi daftar/login memakai akun Google di lembar "Masuk/Mendaftar TikTok".
  google: /google/i,
  otherMethod: /gunakan metode lain|use another method/i,
  signupLink: /belum memiliki akun|don't have an account/i,
  lanjut: /^lanjutkan$|^lanjut$|^next$|^continue$/i,
  // Layar persetujuan akun baru ("Selamat datang di TikTok ... Setuju dan
  // lanjutkan") menghalangi feed; job mw94f9/mw98lag berhenti di sini.
  setuju: /setuju dan lanjutkan|^setuju$|saya setuju|^setujui$|agree and continue/i,
  masukSheet: /lanjutkan dengan email\/nama pengguna|continue with email\/username/i,
  nomor: /nomor telepon|phone number/i,
  tabProfil: /^profil$|^profile$/i,
  feed: /^beranda$|^toko$|^kotak masuk$/i,
  // Hanya penanda profil MILIK SENDIRI: "pengikut" bisa muncul di caption video
  // beranda, jadi jangan dipakai, itu dulu membuat sopir berhenti palsu.
  sudahLogin: /edit profil|edit profile/i,
  kodeSalah: /kode (salah|tidak valid|kedaluwarsa)|kode yang (dimasukkan|kamu masukkan) (salah|tidak)|invalid code|wrong code|expired code/i,
};

/**
 * Bersihkan email dari spasi. Charset dibatasi ke yang aman untuk `input text`
 * (persen, plus, titik, garis) supaya karakter yang tidak bisa diketik ADB tidak
 * lolos lalu diam-diam hilang saat mengetik.
 */
function normalizeEmail(raw) {
  const asli = String(raw == null ? '' : raw);
  const bersih = asli.replace(/\s+/g, '');
  if (!bersih) throw new Error('email kosong, jalur TikTok wajib email');
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(bersih)) {
    throw new Error(`email tidak valid untuk TikTok: "${asli}" → "${bersih}"`);
  }
  return { email: bersih, asli, dirapikan: bersih !== asli };
}

/**
 * Tempel ulang ke mailbox tmailor yang alamatnya sudah tercatat di job (job
 * diulang atau proses mati). Token tidak disimpan di payload karena payload
 * ikut terbaca panel; token diambil dari daftar mailbox akun saat dibutuhkan.
 */
async function tempelInboxTmailor(email) {
  const client = createTmailorClient();
  // Jalur web tidak punya token mailbox, jadi alamat lama tidak bisa ditempel
  // ulang; sopir memakai panel untuk mengisi kode (jalur cadangan yang sama).
  if (!client.configured || !client.supportsApi) return null;
  // IpNotAllowed tmailor kadang muncul sesaat walau IP sama (allowlist mereka
  // belum konsisten). Satu percobaan ulang cukup; kalau tetap gagal, sopir
  // memakai panel sebagai cadangan, bukan menghentikan job.
  for (let coba = 1; coba <= 2; coba++) {
    try {
      const page = await client._client().mailboxes.listPage({ pageSize: 100 });
      const hit = (page.items || []).find((b) => String(b.email || '').toLowerCase() === String(email).toLowerCase());
      if (!hit || !hit.token) return null;
      const box = client._client().mailbox(hit.token);
      client._boxes.set(hit.email, { box, createdAt: Date.now() - 3600000 });
      return client;
    } catch (e) {
      if (coba === 2) return null;
      await sleep(3000);
    }
  }
  return null;
}

// Siapkan alamat: pakai email yang sudah tercatat, atau bikin inbox tmailor baru
// bila job meminta temp-mail (payload.tempMail).
async function siapkanEmail(job) {
  const p = job.payload || {};
  if (p.email) {
    const norma = normalizeEmail(p.email);
    return { ...norma, client: p.tempMail ? await tempelInboxTmailor(norma.email) : null, baru: false };
  }
  if (!p.tempMail) throw new Error('email kosong, jalur TikTok wajib email atau temp-mail tmailor');
  const client = createTmailorClient();
  if (!client.configured) throw new Error('tmailor belum dikonfigurasi (TMAILOR_API_KEY)');
  let box;
  try {
    box = await client.createInbox();
  } catch (e) {
    const msg = String(e.message || e);
    if (isIpNotAllowed(e)) {
      throw new Error(await pesanIpNotAllowed('pilih "Email saya sendiri" di panel'));
    }
    throw new Error('gagal membuat inbox tmailor: ' + msg.split('\n')[0].slice(0, 140));
  }
  const email = String(box.email || '').toLowerCase();
  if (!email) throw new Error('tmailor tidak mengembalikan alamat email');
  // Alamat ditulis ke job supaya panel, riwayat, dan run ulang memakai alamat
  // yang sama, bukan membuat inbox baru di tengah jalan.
  const fresh = orchestra.getJob(job.id);
  // saveJob menulis seluruh objek: jangan menimpa status cancel yang masuk
  // saat inbox sedang dibuat.
  if (!fresh || fresh.status === 'cancelled') throw new Error('job dibatalkan operator');
  fresh.payload = { ...(fresh.payload || {}), email };
  orchestra.saveJob(fresh);
  return { email, asli: email, dirapikan: false, client, baru: true };
}

// Baca kode dari inbox tmailor. Hanya pesan yang tiba setelah kode diminta yang
// dipakai, dan pesan yang sudah pernah dipakai dicatat di `dipakai` supaya
// percobaan kedua tidak mengulang kode yang sama.
async function bacaOtpTmailor(client, email, sejak, dipakai) {
  if (!client) return '';
  const msgs = await client.listMessages(email);
  for (const m of (msgs || []).slice(0, 6)) {
    if (dipakai && dipakai.has(m.id)) continue;
    // SDK memakai detik Unix untuk receivedAt, bukan milidetik. Salah satuan di
    // sini membuat semua pesan baru dianggap tua dan kode tidak pernah terbaca.
    const t = m && m.receivedAt
      ? (typeof m.receivedAt === 'number' ? m.receivedAt * 1000 : new Date(m.receivedAt).getTime())
      : 0;
    if (t && t < sejak - 60000) continue;
    const full = await client.getMessage(m.id).catch(() => null);
    if (!full) continue;
    const f = extractOtp(full.text || full.body || '', full.html || '', full.subject || '');
    if (f.code) {
      if (dipakai) dipakai.add(m.id);
      return String(f.code).replace(/\D/g, '').slice(0, 8);
    }
  }
  return '';
}

function find(nodes, re) {
  const r = new RegExp(re.source, re.flags.includes('i') ? re.flags : re.flags + 'i');
  return (nodes || []).find((n) => r.test(String(n.text || '').trim())) || null;
}

// Fokus activity via dumpsys (VERIFIKASI 13/11: setelah tap Profil sheet
// "Masuk ke TikTok" SUDAH terbuka (I18nSignUpActivity resumed) tapi dump
// ronde berikutnya masih membaca rail feed — uiautomator membaca window
// basi. Jadi keputusan layar sheet login wajib lewat fokus activity).
async function fokusApp(id) {
  try {
    const out = await farm.shell(id, ['shell', 'dumpsys', 'activity', 'activities']);
    const m = /topResumedActivity=ActivityRecord\{[^ ]*\s+u0\s+(\S+)\s+t\d+\}/.exec(String(out || ''));
    return m ? m[1] : '';
  } catch (e) { return ''; }
}

// True bila dump memuat rail feed video ("Sukai video ... suka" dsb.).
function railVideoTeks(nodes) {
  return !!find(nodes, /sukai video|\d[\d.,]*[km]?\s*suka|baca atau tambahkan komentar/i);
}

// Bilah tab bawah hanya ada di layar utama. Di detail video / profil orang,
// "Profil" bisa muncul sebagai nama pembuat video, dan tap koordinat tab jatuh
// ke tombol lain (job mwhxlt berputar 10+ ronde). Kenali dari id wadah tab
// (onv/esk/onr/onw/onx, logs/ui-video.xml) atau teks tab di y > 2000.
function tabBawahAda(nodes) {
  // Id wadah tab berubah antar versi TikTok: onv/esk/onr/onw/onx (dump lama)
  // dan opf/esp/opb/opg/oph (dump 15/11). Teks tab di y > 2000 jadi cadangan.
  return (nodes || []).some((n) => /:id\/(onv|esk|onr|onw|onx|opf|esp|opb|opg|oph)$/i.test(String(n.id || ''))
    || (/^(beranda|toko|kotak masuk|profil)$/i.test(String(n.text || '').trim()) && n.y > 2000));
}

function layar(nodes) {
  const isi = (nodes || []).map((n) => String(n.text || '').trim()).filter(Boolean).slice(0, 14);
  return isi.join(' | ') || 'kosong';
}

function emailDariLayar(nodes) {
  for (const n of nodes || []) {
    const m = EMAIL_RE.exec(String(n.text || ''));
    if (m) return m[0].toLowerCase();
  }
  return '';
}

// Teks yang menandakan sopir tidak boleh meneruskan (batas TikTok, bukan bug kita).
function deteksiHambatan(nodes) {
  const t = (nodes || []).map((n) => n.text).filter(Boolean).join(' ').toLowerCase();
  if (/kunjungan (kamu )?terlalu sering|terlalu banyak percobaan|too many (attempts|visits)|coba lagi nanti|try again later/.test(t)) {
    return 'TikTok menolak: "kunjungan terlalu sering". IP/HP ini kena batas. Tunggu, ganti jaringan (mode pesawat 10 dtk), lalu ulang dengan email lain.';
  }
  // Verifikasi identitas: TikTok meminta selfie/video. Ini bukan captcha yang
  // bisa dilewati bot dan bukan bug sopir — HP/akun ini sudah ditandai mesin
  // risiko. Hentikan lebih awal supaya job tidak berputar 18 ronde.
  if (/orang nyata|video selfie|konfirmasikan bahwa anda|verify(ing)? (that )?you('| a)?re (a )?real|selfie|verifikasi identitas|identity verification/i.test(t)) {
    return 'TikTok meminta verifikasi selfie ("konfirmasikan Anda orang nyata"). HP/akun ini sudah ditandai TikTok. Selesaikan selfie manual di HP atau pakai HP+IP lain; jangan ulangi daftar di HP ini.';
  }
  if (/captcha|puzzle|geser untuk|slide to verify|verifikasi keamanan|security check/.test(t)) {
    return 'TikTok minta verifikasi geser/captcha, tidak bisa diselesaikan ADB. Selesaikan di HP, lalu ulangi.';
  }
  if (/(email|alamat).{0,40}(tidak valid|invalid)|sudah terdaftar|already (registered|in use)|sudah digunakan/.test(t)) {
    return 'email ditolak TikTok (tidak valid atau sudah terdaftar)';
  }
  return null;
}

// ── Splash tertahan ──────────────────────────────────────────────────────────
// `mCurrentFocus` bisa menunjuk SplashActivity yang tetap milik paket TikTok.
// Memeriksa paket saja (perilaku lama) membuat sopir mengira aplikasi sudah
// siap, lalu semua tap hilang ke splash yang tidak menggambar apa pun. Karena
// itu fokus dibaca sebagai "paket/activity", dan splash yang bertahan dilepas
// dengan mendorong activity utama ke depan.
const MAIN_ACTIVITY = `${TT}/com.ss.android.ugc.aweme.main.MainActivity`;
const SPLASH_ACTIVITY = `${TT}/com.ss.android.ugc.aweme.splash.SplashActivity`;

/**
 * "paket/activity" dari `dumpsys window`; '' kalau tidak ada activity.
 * mCurrentFocus didahulukan, mFocusedApp jadi cadangan: sebagian window
 * (NotificationShade) memegang fokus tanpa activity, sehingga app yang
 * sebenarnya di depan hanya terlihat di mFocusedApp.
 */
function komponenFokus(dumpsysWindow) {
  const teks = String(dumpsysWindow || '');
  const KOMPONEN = /^[\w.]+\/[\w.$]+$/;
  const ambil = (re) => {
    const m = re.exec(teks);
    if (!m) return '';
    // Window mencantumkan id lalu u<user> sebelum komponen; ActivityRecord
    // menambah task "t<id>" di belakang. Cari token yang memang pkg/activity.
    return m[1].trim().split(/\s+/).find((t) => KOMPONEN.test(t)) || '';
  };
  return ambil(/mCurrentFocus=Window\{([^}]*)\}/) || ambil(/mFocusedApp=ActivityRecord\{([^}]*)\}/);
}

async function fokusSekarang(id) {
  const f = await farm.shell(id, ['shell', 'dumpsys', 'window']).catch(() => '');
  return komponenFokus(f);
}

async function userAktif(id) {
  const r = await farm.shell(id, ['shell', 'am', 'get-current-user']).catch(() => '');
  const m = /(\d+)/.exec(String(r));
  return m ? Number(m[1]) : 0;
}

/**
 * Dorong activity utama ke depan. Inilah yang benar-benar melepas splash:
 * menunggu splash selesai sendiri tidak berhasil saat ia tertahan. `paksa`
 * menambah force-stop dan hanya dipakai saat peluncuran, ketika belum ada
 * isian wizard yang bisa hilang.
 */
async function dorongActivityUtama(id, u, { paksa = false } = {}) {
  if (paksa) {
    await farm.shell(id, ['shell', 'am', 'force-stop', '--user', String(u), TT]).catch(() => {});
    await sleep(1500);
  }
  await farm.shell(id, ['shell', 'am', 'start', '--user', String(u), '-n', MAIN_ACTIVITY]).catch(() => {});
  await sleep(1200);
}

// Splash singkat saat cold start itu normal; baru setelah dua pembacaan berturut
// dianggap macet.
let splashBeruntun = 0;

/**
 * Lepas splash yang tertahan. Mode ringan (tanpa force-stop) supaya isian di
 * tengah wizard tidak hilang. Mengembalikan true kalau layar depan memang
 * splash, jadi pemanggil sebaiknya membaca layar ulang.
 */
async function lepasSplash(id, { paksa = false } = {}) {
  const fokus = await fokusSekarang(id);
  if (!fokus.startsWith(TT) || !/splash/i.test(fokus)) { splashBeruntun = 0; return false; }
  splashBeruntun++;
  if (splashBeruntun >= 2) {
    await dorongActivityUtama(id, await userAktif(id), { paksa });
    splashBeruntun = 0;
  }
  return true;
}

// Dialog izin Android memakai paketnya sendiri, bukan paket TikTok. Tanpa
// ditangani, fokus terbaca "bukan TikTok" lalu sopir meluncurkan ulang app
// terus-menerus sementara dialog tetap menutupi layar dan semua tap hilang.
const IZIN_PKG = /permissioncontroller|permission\.ui|com\.lbe\.security|com\.android\.packageinstaller/i;
// Izinkan didahulukan supaya permintaan yang sama tidak muncul lagi di job
// berikutnya; tolak hanya kalau dialog tidak menyediakan tombol izin.
const IZIN_SETUJU = /^(izinkan|allow|saat menggunakan aplikasi|hanya saat ini|selalu izinkan|while using the app|only this time|allow all the time)$/i;
const IZIN_TOLAK = /^(jangan izinkan|tolak|deny|don't allow|tidak, terima kasih|no thanks)$/i;

/** Tombol yang akan ditekan pada dialog izin (izin dulu, tolak sebagai cadangan). */
function pilihTombolIzin(nodes) {
  const cari = (re) => (nodes || []).find((n) => re.test(String(n.text || '').trim()));
  return cari(IZIN_SETUJU) || cari(IZIN_TOLAK) || null;
}

/** Tutup dialog izin: tekan tombolnya, atau BACK kalau tidak ada tombol terbaca. */
async function tutupDialogIzin(id, nodes) {
  const isi = nodes && nodes.length ? nodes : await farm.uiDump(id).catch(() => []);
  const tombol = pilihTombolIzin(isi);
  if (tombol) {
    await farm.tap(id, tombol.x, tombol.y);
    await sleep(1500);
    return `tap:${tombol.text}`;
  }
  await farm.keyEvent(id, 4).catch(() => {});
  await sleep(1200);
  return 'back';
}

async function dump(id) {
  for (let i = 0; i < 4; i++) {
    try {
      const nodes = await farm.uiDump(id);
      if (nodes && nodes.length) {
        // Dialog mode USB (kabel goyang) menutupi layar: pilih daya-saja sekali.
        const usb = nodes.find((n) => /gunakan usb untuk/i.test(n.text || ''));
        if (usb) {
          const calm = nodes.find((n) => /tidak ada transfer data|hanya isi daya|charging only/i.test(n.text || ''))
            || nodes.find((n) => /^batalkan$|^cancel$/i.test(n.text || ''));
          if (calm) { await farm.tap(id, calm.x, calm.y); await sleep(2500); continue; }
        }
        // Dialog izin Android menutupi TikTok: tutup dulu, lalu baca layar di baliknya.
        // uiDump tidak membawa nama paket, jadi dialog juga dikenali dari tombolnya
        // (uji 9/11: "Izinkan TikTok mengirim notifikasi?" lolos dan job berhenti).
        const dialogIzin = nodes.some((n) => IZIN_SETUJU.test(String(n.text || '').trim())
          || IZIN_TOLAK.test(String(n.text || '').trim()));
        if (IZIN_PKG.test(String((nodes[0] && nodes[0].pkg) || '')) || dialogIzin) {
          await tutupDialogIzin(id, nodes);
          continue;
        }
        return nodes;
      }
    } catch (e) { /* layar beranimasi: ulang */ }
    // Splash tertahan juga membuat dump kosong walau paket TikTok di depan.
    if (await lepasSplash(id)) continue;
    await sleep(2000);
  }
  return [];
}

async function tapText(d, re, label) {
  const nodes = await dump(d.deviceId);
  const n = find(nodes, re);
  if (!n) throw new Error(`tombol "${label || re}" tak ketemu. Layar: ${layar(nodes)}`);
  await farm.tap(d.deviceId, n.x, n.y);
  await human(2200, 4000);
  return n;
}

// Tap kolom isian, bukan labelnya. Verifikasi fokus tidak mematikan langkah:
// sebagian versi TikTok tidak menandai focused walau keyboard sudah terbuka.
async function tapInput(d, re) {
  let nodes = await dump(d.deviceId);
  const edits = (nodes || []).filter((n) => /edittext/i.test(n.cls || ''));
  const field = edits.find((n) => re && re.test(String(n.text || ''))) || edits[0];
  if (!field) throw new Error(`kolom isian tak ketemu. Layar: ${layar(nodes)}`);
  await farm.tap(d.deviceId, field.x, field.y);
  await human(900, 1600);
  nodes = await dump(d.deviceId);
  if (!(nodes || []).some((n) => /edittext/i.test(n.cls || '') && n.focused)) {
    await farm.tap(d.deviceId, field.x, field.y);
    await sleep(1200);
  }
  return field;
}

// Kosongkan kolom: pindah ke ujung lalu DEL berulang dalam SATU perintah adb.
// 50 panggilan `input keyevent` terpisah butuh belasan detik dan sering timeout.
async function kosongkanKolom(d) {
  const dels = Array(50).fill('67').join(' ');
  await farm.shell(d.deviceId, ['shell', `input keyevent 123; input keyevent ${dels}`]).catch(() => {});
  await sleep(700);
}

async function ketikEmail(d, email) {
  for (let coba = 1; coba <= 2; coba++) {
    await kosongkanKolom(d);
    await farm.typeText(d.deviceId, email);
    await human(1200, 2000);
    const nodes = await dump(d.deviceId);
    const field = (nodes || []).find((n) => /edittext/i.test(n.cls || ''));
    const isi = field ? String(field.text || '').trim() : '';
    if (isi === email) return true;
    if (coba === 2) {
      throw new Error(`kolom email berisi "${isi || '(kosong)'}", bukan "${email}". Tidak dikirim.`);
    }
  }
  return false;
}

async function tutupKeyboard(d) {
  const r = await farm.shell(d.deviceId, ['shell', 'dumpsys', 'input_method']).catch(() => '');
  if (/mInputShown=true|isInputViewShown=true/i.test(String(r))) {
    await farm.keyEvent(d.deviceId, 4);
    await sleep(1200);
  }
}

// HP di farm sering ditinggal sampai layar mati. Tanpa bangun dulu, launch
// "berhasil" tetapi fokus tetap di NotificationShade/layar kunci dan sopir
// berhenti dengan pesan yang tidak menjelaskan apa pun.
async function bangunkanLayar(d) {
  const p = await farm.shell(d.deviceId, ['shell', 'dumpsys', 'power']).catch(() => '');
  if (/mWakefulness=Asleep|mWakefulness=Dozing/i.test(String(p))) {
    await farm.keyEvent(d.deviceId, 224).catch(() => {}); // WAKEUP
    await sleep(1500);
  }
  const out = await farm.shell(d.deviceId, ['shell', 'wm', 'size']).catch(() => '');
  const m = /(\d+)x(\d+)/.exec(String(out));
  const w = m ? Number(m[1]) : 1080;
  const h = m ? Number(m[2]) : 2340;
  // Layar kunci tanpa PIN: geser ke atas. Kalau HP ber-PIN, langkah ini berhenti
  // di layar PIN dan pesan gagal di bawah yang memberi tahu operator.
  await farm.swipe(d.deviceId, Math.round(w / 2), Math.round(h * 0.82), Math.round(w / 2), Math.round(h * 0.25), 320).catch(() => {});
  await sleep(1200);
  await farm.keyEvent(d.deviceId, 3).catch(() => {}); // HOME: tutup shade / layar kunci
  await sleep(800);
}

async function bukaTikTok(d, user = 0) {
  const u = Number(user) > 0 ? Number(user) : 0;
  await bangunkanLayar(d);
  await farm.shell(d.deviceId, ['shell', 'am', 'force-stop', '--user', String(u), TT]).catch(() => {});
  await human(1200, 2200);
  splashBeruntun = 0;
  let pernahTikTok = false;
  let lepas = 0;
  for (let i = 0; i < 12; i++) {
    // Monkey per-user cukup di user 0; di room MIUI kadang tidak membawa app
    // ke depan, jadi selang-seling dengan am start activity splash.
    if (i % 4 === 0) {
      if (u > 0 && i % 8 === 4) {
        await farm.shell(d.deviceId, ['shell', 'am', 'start', '--user', String(u), '-n', SPLASH_ACTIVITY]).catch(() => {});
      } else {
        await farm.openApp(d.deviceId, TT, u).catch(() => {});
      }
    }
    await sleep(3500);
    const fokus = await fokusSekarang(d.deviceId);
    if (!fokus.startsWith(TT)) {
      splashBeruntun = 0;
      // Dialog izin Android menyela di depan TikTok; tutup lalu lanjut memantau.
      if (IZIN_PKG.test(fokus)) {
        const cara = await tutupDialogIzin(d.deviceId);
        orchestra.reportStep(d.jobId, 1, 7, 'dialog-izin', `dialog izin Android ditutup (${cara})`);
        continue;
      }
      // Dialog GMS "Masuk dengan Google" bisa menutupi TikTok setelah update.
      if (/gms|assistedsignin/i.test(fokus)) {
        const nodes = await farm.uiDump(d.deviceId).catch(() => []);
        const batal = nodes.find((n) => /^batal$|^cancel$/i.test(n.text || ''));
        if (batal) await farm.tap(d.deviceId, batal.x, batal.y);
        else await farm.keyEvent(d.deviceId, 4);
        await human(1200, 2200);
      }
      continue;
    }
    pernahTikTok = true;
    if (/splash/i.test(fokus)) {
      // Splash bertahan >7 dtk: activity utama didorong. Percobaan kedua ikut
      // force-stop karena splash tidak selalu mau menyingkir dengan cara halus.
      splashBeruntun++;
      if (splashBeruntun >= 2) {
        lepas++;
        await dorongActivityUtama(d.deviceId, u, { paksa: lepas >= 2 });
        splashBeruntun = 0;
        orchestra.reportStep(d.jobId, 1, 7, 'splash-dilepas',
          `SplashActivity tertahan, activity utama didorong ke depan${lepas >= 2 ? ' (force-stop)' : ''}`);
      }
      continue;
    }
    splashBeruntun = 0;
    await human(3500, 6000);
    return fokus;
  }
  throw new Error(pernahTikTok
    ? 'TikTok tertahan di SplashActivity: activity utama tidak muncul walau sudah didorong. Tutup TikTok dari daftar recent di HP lalu ulangi'
    : 'TikTok tidak bisa dibuka ke depan. Pastikan layar HP menyala dan kuncinya sudah dibuka, lalu ulangi');
}

// Layar tanggal lahir TikTok. Nilai diambil dari payload.bday supaya akun punya
// tanggal konsisten; UI bisa berupa tiga kolom teks atau tiga spinner seperti
// wizard IG. Return false bila layar tidak bisa diisi (jangan menebak).
async function isiTanggalLahir(d) {
  const bday = Object.assign({ day: 15, month: 6, year: 1998 }, d.payload.bday || {});
  const BULAN = ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember'];
  const LAHIR = /tanggal lahir|kapan kamu lahir|kapan anda lahir|date of birth|birthday/i;
  for (let ronde = 1; ronde <= 5; ronde++) {
    const nodes = await dump(d.deviceId);
    if (!find(nodes, LAHIR)) return true;
    const edits = nodes.filter((n) => /edittext/i.test(n.cls || ''));
    const spins = nodes.filter((n) => n.clickable && !n.text);
    if (edits.length >= 3) {
      const nilai = [String(bday.day), String(bday.month), String(bday.year)];
      for (let i = 0; i < 3; i++) {
        await farm.tap(d.deviceId, edits[i].x, edits[i].y).catch(() => {});
        await sleep(600);
        await farm.typeText(d.deviceId, nilai[i]).catch(() => {});
        await sleep(400);
      }
    } else if (spins.length >= 3) {
      const target = [String(bday.month), String(bday.day), String(bday.year)];
      for (let i = 0; i < 3; i++) {
        await farm.tap(d.deviceId, spins[i].x, spins[i].y).catch(() => {});
        await sleep(1800);
        const opts = await dump(d.deviceId);
        const namaBulan = BULAN[Number(bday.month) - 1] || '';
        const hit = opts.find((n) => n.clickable && String(n.text || '').trim().toLowerCase() === target[i].toLowerCase())
          || (i === 0 ? opts.find((n) => n.clickable && String(n.text || '').trim().toLowerCase().startsWith(namaBulan.slice(0, 3))) : null);
        if (hit) await farm.tap(d.deviceId, hit.x, hit.y).catch(() => {});
        else await farm.keyEvent(d.deviceId, 4).catch(() => {});
        await sleep(1200);
      }
    } else {
      return false;
    }
    const sesudah = await dump(d.deviceId);
    const lanjut = find(sesudah, /lanjut|next|berikutnya|selesai|done|kirim/i);
    if (lanjut) await farm.tap(d.deviceId, lanjut.x, lanjut.y).catch(() => {});
    await human(1500, 2500);
  }
  return true;
}

// Isi email di layar Login Google lalu tekan "Berikutnya". Berhenti di layar
// sandi: sandi TIDAK diisi sopir (batas keamanan akun Google operator).
async function isiEmailGoogle(d, email) {
  // Tanpa email dari operator, berhenti di layar Google (perilaku lama).
  if (!email) return { layar: 'google', nodes: await dump(d.deviceId), email: '', fokus: await fokusApp(d.deviceId).catch(() => '') };
  // Sandi TIDAK disimpan di job/payload (payload ikut terbaca panel): dikirim
  // lewat environment proses sopir. Tanpa sandi, sopir tetap berhenti di layar
  // sandi seperti langkah sebelumnya.
  const sandi = String((d.payload && d.payload.googlePassword) || process.env.GOOGLE_PASSWORD || '');
  let sudahEmail = false;
  let sudahSandi = false;
  for (let ronde = 1; ronde <= 14; ronde++) {
    const nodes = await dump(d.deviceId);
    const teks = (nodes || []).map((n) => String(n.text || '')).join(' ');
    if (/akun tidak ditemukan|couldn.t find your (google )?account|tidak dapat menemukan akun/i.test(teks)) {
      throw new Error(`Google tidak mengenali email ${email} (akun tidak ditemukan). Pakai email Google yang benar`);
    }
    const field = (nodes || []).find((n) => /edittext/i.test(n.cls || ''));
    const next = (nodes || []).find((n) => /^berikutnya$|^next$/i.test(String(n.text || '').trim()) && n.clickable)
      || (nodes || []).find((n) => /^berikutnya$|^next$/i.test(String(n.text || '').trim()));
    const diLayarSandi = /masukkan sandi|enter your password|your password/i.test(teks);

    if (!diLayarSandi) {
      if (!sudahEmail) {
        const kolom = field || (nodes || []).find((n) => /email atau nomor telepon|email or phone/i.test(String(n.text || '')));
        if (kolom) {
          await farm.tap(d.deviceId, kolom.x, kolom.y).catch(() => {});
          await human(700, 1200);
          await farm.typeText(d.deviceId, email);
          sudahEmail = true;
          await human(1000, 1600);
          continue;
        }
      } else {
        // "Berikutnya" baru aktif setelah kolom terisi; kalau tertutup keyboard,
        // Enter pada kolom juga mengirim formulir.
        if (next) await farm.tap(d.deviceId, next.x, next.y).catch(() => {});
        else await farm.keyEvent(d.deviceId, 66).catch(() => {});
        await human(2500, 3500);
        continue;
      }
    } else {
      if (!sandi) return { layar: 'sandi', nodes, email, fokus: await fokusApp(d.deviceId).catch(() => '') };
      if (!sudahSandi) {
        if (!field) throw new Error('kolom sandi Google tak terbaca. Layar: ' + layar(nodes));
        // Dump kadang mengembalikan koordinat default (540,1170) untuk kolom
        // sandi Google, sehingga ketukan jatuh di tengah layar dan teks tidak
        // masuk (job mwinkt, mwio5k). Kolom sandi ada di y≈820 pada layar ini.
        const defaultXY = field.x === 540 && field.y === 1170;
        await farm.tap(d.deviceId, defaultXY ? 540 : field.x, defaultXY ? 820 : field.y).catch(() => {});
        await human(900, 1400);
        // Bersihkan isi lama dulu: percobaan berulang bisa menumpuk teks dan
        // Google menolaknya sebagai "Sandi salah".
        for (let del = 0; del < 24; del++) await farm.keyEvent(d.deviceId, 67).catch(() => {});
        await human(400, 700);
        await farm.typeText(d.deviceId, sandi);
        sudahSandi = true;
        await human(1200, 1800);
        // Verifikasi isi kolom. Job mwinkt: ketikan tidak masuk, kolom kosong,
        // lalu Google menolak dengan "Masukkan sandi" dan sopir menekan
        // Berikutnya berulang tanpa hasil. Ketik ulang sekali bila kosong.
        const cek = await dump(d.deviceId);
        const kolomSandi = (cek || []).find((n) => /edittext/i.test(n.cls || ''));
        if (kolomSandi && !String(kolomSandi.text || '').trim()) {
          const def = kolomSandi.x === 540 && kolomSandi.y === 1170;
          await farm.tap(d.deviceId, def ? 540 : kolomSandi.x, def ? 820 : kolomSandi.y).catch(() => {});
          await human(1400, 2000);
          for (let del = 0; del < 24; del++) await farm.keyEvent(d.deviceId, 67).catch(() => {});
          await farm.typeText(d.deviceId, sandi);
          await human(1400, 2000);
        }
        continue;
      }
      if (next) await farm.tap(d.deviceId, next.x, next.y).catch(() => {});
      else await farm.keyEvent(d.deviceId, 66).catch(() => {});
      // Berhenti di layar setelah sandi (2FA, persetujuan, atau balik ke TikTok).
      // Sopir hanya melaporkan layarnya; tidak menebak langkah berikutnya.
      await human(6000, 8000);
      return await sambutanGoogle(d, email);
    }
    await human(1200, 1800);
  }
  throw new Error('layar sandi Google tak muncul setelah email diisi. Layar: ' + layar(await dump(d.deviceId)));
}

// Halaman sambutan Google Workspace setelah sandi benar ("Selamat datang di
// akun baru Anda …"). Tekan tombol lanjut/terima sampai TikTok kembali ke
// depan; berhenti kalau layarnya tidak dikenali supaya tidak menebak.
async function sambutanGoogle(d, email) {
  // Keyboard kolom sandi masih terbuka dan menutupi tombol "Saya mengerti"
  // (bukti logs/google-sambutan.png) — tutup dulu sebelum mencari tombol.
  await tutupKeyboard(d);
  let nodes = await dump(d.deviceId);
  const TOMBOL = /^(terima|terima dan lanjutkan|setuju|setuju dan lanjutkan|saya setuju|lanjutkan|berikutnya|mulai|selesai|mengerti|saya mengerti|^ok$|accept|accept and continue|continue|i agree|got it|done|next|start)$/i;
  let disimpan = false;
  for (let ronde = 1; ronde <= 10; ronde++) {
    // fokusSekarang membaca mCurrentFocus (dumpsys window). fokusApp() memakai
    // topResumedActivity yang SELALU kosong di HP ini — dulu pembaca yang salah
    // membuat handler menggeser halaman sambutan sampai 10 ronde.
    const fokus = await fokusSekarang(d.deviceId).catch(() => '');
    if (fokus.startsWith(TT + '/')) {
      return { layar: 'tiktok-kembali', nodes, email, fokus };
    }
    // Diagnosa sekali pakai: simpan layar tambah akun Google (XML + PNG)
    // supaya penanganannya dibuat dari layar nyata, bukan tebakan.
    if (process.env.GOOGLE_CAPTURE === '1' && /PreAddAccount|MinuteMaid|AccountIntro/i.test(fokus)
      && !fs.existsSync('logs/google-tambah-akun.json')) {
      try {
        fs.writeFileSync('logs/google-tambah-akun.json', JSON.stringify({ fokus, nodes }, null, 1));
        const { spawn } = require('child_process');
        await new Promise((res) => {
          const c = spawn(farm.adbPath(), ['-s', d.deviceId, 'exec-out', 'screencap', '-p']);
          const ws = fs.createWriteStream('logs/google-tambah-akun.png');
          c.stdout.pipe(ws);
          c.on('close', () => res());
          c.on('error', () => res());
        });
        orchestra.reportStep(d.jobId, 2, 7, 'google-capture', 'layar tambah akun disimpan: logs/google-tambah-akun.json');
      } catch (e) { /* bukti saja */ }
    }
    // Setelah login Google selesai, TikTok langsung membuka modal "Tambahkan
    // tanggal lahir" — bukti akun sudah tertaut walau fokus activity belum
    // terbaca TikTok. Anggap sudah kembali.
    if (/tambahkan tanggal lahir|add your birthday|kapan tanggal lahir anda/i.test(layar(nodes))) {
      return { layar: 'tiktok-kembali', nodes, email, fokus };
    }
    // Masih di halaman sandi dengan pesan galat: jangan menekan Berikutnya
    // berulang, laporkan supaya penyebabnya terlihat (job mwinkt).
    // Halaman sambutan Google tidak punya kolom isian. Kehadiran EditText
    // berarti masih di layar sandi (baik kosong maupun berisi galat), jadi
    // jangan menekan Berikutnya berulang (job mwj3yo1). Pengecualian: halaman
    // "Akun akan ditambahkan ke perangkat ini" juga memuat kolom isian dan
    // harus diteruskan, bukan dianggap sandi ditolak (job mwj4ff).
    const teksGoogle = layar(nodes);
    const halamanTambahAkun = /akun akan ditambahkan|added to this device|add this account/i.test(teksGoogle);
    if (!halamanTambahAkun && (nodes || []).some((n) => /edittext/i.test(n.cls || ''))) {
      return { layar: 'sandi-gagal', nodes, email, fokus };
    }
    if (!disimpan && /selamat datang di akun baru|welcome to your (new )?account|administrator .*anda/i.test(layar(nodes))) {
      disimpan = true;
      try {
        const { spawn } = require('child_process');
        await new Promise((res) => {
          const c = spawn(farm.adbPath(), ['-s', d.deviceId, 'exec-out', 'screencap', '-p']);
          const ws = fs.createWriteStream('logs/google-sambutan.png');
          c.stdout.pipe(ws);
          c.on('close', () => res());
          c.on('error', () => res());
        });
      } catch (e) { /* bukti saja */ }
    }
    const tombol = (nodes || []).find((n) => n.clickable && TOMBOL.test(String(n.text || '').trim()))
      || (nodes || []).find((n) => TOMBOL.test(String(n.text || '').trim()));
    if (tombol) {
      orchestra.reportStep(d.jobId, 2, 7, 'google-sambutan', `tekan "${String(tombol.text || '').trim()}" di halaman sambutan Google`);
      await farm.tap(d.deviceId, tombol.x, tombol.y);
      await human(3000, 4500);
      // Tombol kadang harus digulir dulu (teks sambutan panjang): kalau layar
      // belum berubah, geser ke bawah lalu ronde berikut menekan ulang.
      nodes = await dump(d.deviceId);
      if (/selamat datang di akun baru|welcome to your (new )?account/i.test(layar(nodes))) {
        await farm.swipe(d.deviceId, 540, 1700, 540, 900, 250).catch(() => {});
        await human(1800, 2600);
      }
    } else {
      await tutupKeyboard(d);
      // Tombol mungkin di bawah lipatan: geser sekali ke atas, lalu baca ulang.
      orchestra.reportStep(d.jobId, 2, 7, 'google-sambutan', 'tombol sambutan tak terlihat, geser halaman');
      await farm.swipe(d.deviceId, 540, 1700, 540, 900, 250).catch(() => {});
      await human(2000, 3000);
    }
    nodes = await dump(d.deviceId);
    if (disimpan && /^COM\.SS\.ANDROID\.UGC\.TRILL\//i.test(fokus)) break;
  }
  return { layar: 'setelah-sandi', nodes, email, fokus: await fokusApp(d.deviceId).catch(() => '') };
}

// Setelah akun Google tertaut, TikTok meminta tanggal lahir (dialog lalu form).
// Sopir mengisi DOB dari payload.bday, lalu meneruskan langkah yang jelas
// (lanjut/berikutnya/lewati). Berhenti kalau muncul permintaan yang tak boleh
// ditebak (username) atau sudah sampai feed/profil.
async function lanjutSetelahGoogle(d) {
  // Mode uji --dob berjalan tanpa job: langkah tetap dicatat ke layar kalau
  // DOB_VERBOSE=1, dan tidak menyentuh orchestra saat jobId kosong.
  const lapor = (tahap, catatan) => {
    if (d.jobId) orchestra.reportStep(d.jobId, 2, 7, tahap, catatan);
    if (process.env.DOB_VERBOSE === '1') console.log('[dob] ' + tahap + ': ' + catatan);
  };
  for (let ronde = 1; ronde <= 12; ronde++) {
    const nodes = await dump(d.deviceId);
    const teks = (nodes || []).map((n) => String(n.text || '').trim()).filter(Boolean).join(' | ');
    // Feed beranimasi membuat dump kosong: beri waktu, jangan langsung menyerah.
    if (!teks) { await human(1800, 2600); continue; }

    // Dialog pengingat DOB: tombol utamanya "Tambahkan tanggal lahir".
    if (/tambahkan tanggal lahir untuk menikmati tiktok|add your birthday/i.test(teks)) {
      const buka = (nodes || []).find((n) => n.clickable && /^tambahkan tanggal lahir$|^add birthday$/i.test(String(n.text || '').trim()))
        || (nodes || []).find((n) => /^tambahkan tanggal lahir$|^add birthday$/i.test(String(n.text || '').trim()));
      if (buka) {
        lapor('dob-dialog', 'dialog tanggal lahir dibuka');
        await farm.tap(d.deviceId, buka.x, buka.y).catch(() => {});
        await human(2500, 3500);
        continue;
      }
    }

    // Form tanggal lahir (3 kolom isian atau 3 spinner).
    const editLahir = (nodes || []).filter((n) => /edittext/i.test(n.cls || ''));
    const spinLahir = (nodes || []).filter((n) => n.clickable && !String(n.text || '').trim());
    if (/tanggal lahir|date of birth|birthday/i.test(teks) && (editLahir.length >= 3 || spinLahir.length >= 3)) {
      lapor('dob-form', 'isi tanggal lahir lalu lanjutkan');
      const terisi = await isiTanggalLahir(d);
      if (!terisi) return { layar: 'dob-gagal', nodes: await dump(d.deviceId) };
      const next = find(await dump(d.deviceId), /lanjutkan|berikutnya|next/i);
      if (next) await farm.tap(d.deviceId, next.x, next.y).catch(() => {});
      await human(2500, 3500);
      continue;
    }

    // Jangan menebak username: laporkan supaya operator yang menentukan.
    if (/nama pengguna|username/i.test(teks)) return { layar: 'username', nodes };

    // Selesai: sudah di feed/profil.
    if (/^(beranda|profil)$/im.test(teks) || /edit profil|sukai video|untuk anda/i.test(teks)) {
      return { layar: 'selesai', nodes };
    }

    // Langkah lain yang punya tombol jelas (minat, bahasa, lanjutkan, lewati).
    const lanjut = (nodes || []).find((n) => n.clickable && /^(lanjutkan|berikutnya|lewati|skip|next|selesai|done)$/i.test(String(n.text || '').trim()));
    if (lanjut) {
      lapor('tiktok-lanjut', `tekan "${String(lanjut.text || '').trim()}"`);
      await farm.tap(d.deviceId, lanjut.x, lanjut.y).catch(() => {});
      await human(2200, 3200);
      continue;
    }

    return { layar: 'berhenti', nodes };
  }
  return { layar: 'berhenti', nodes: await dump(d.deviceId) };
}

// Navigasi adaptif: layar awal bisa feed, lembar masuk, layar nomor, atau form email
// (tergantung sisa sesi percobaan sebelumnya). Tiap ronde hanya satu aksi, lalu
// layar dibaca ulang, tidak ada urutan buta.
async function keFormEmail(d, jobId) {
  let tapProfil = 0;
  let docPrivasi = 0;
  // Jalur Google dipilih operator lewat payload.daftarVia = "google"
  // (payload.google = true juga diterima).
  const viaGoogle = /google/i.test(String((d.payload && d.payload.daftarVia) || ''))
    || (d.payload && d.payload.google) === true;
  // Setelah onboarding (layar bahasa) feed TikTok beranimasi sehingga
  // uiautomator dump sering gagal. Di titik itu navigasi Google dipandu fokus
  // activity + koordinat tetap, bukan dump.
  let lewatBahasa = false;
  let tapGoogle = 0;
  // Diagnosa: fokus activity dicatat hanya saat berubah, supaya macet di feed
  // bisa dibedakan dari macet karena lembar Google tak terbaca.
  let fokusTerakhir = '';
  // Popup sistem yang sempat memblokir job di onboarding: Play Protect saat
  // Appium/izin dipasang, dan dialog izin notifikasi TikTok. Dihitung supaya
  // driver tidak menekan tombol yang sama selamanya.
  let tapPlay = 0;
  let tapNotif = 0;
  // SplashActivity bisa tertahan setelah onboarding (job mwj3jqt, mwj15n):
  // dump kosong berulang dan job diam. Tahap buka-app sudah punya pemulihan,
  // tahap navigasi belum.
  let splashNavigasi = 0;
  for (let ronde = 1; ronde <= 18; ronde++) {
    const j = orchestra.getJob(jobId);
    if (!j || j.status === 'cancelled') throw new Error('job dibatalkan operator');

    // Pemulihan SplashActivity di tahap navigasi: splash tertahan membuat
    // dump tidak pernah berisi, jadi dirawat sebelum menunggu dump.
    const fokusAwal = await fokusSekarang(d.deviceId).catch(() => '');
    if (/splash/i.test(fokusAwal) && splashNavigasi < 4) {
      splashNavigasi++;
      const u = Number((d.payload && d.payload.deviceUser) || 0);
      await dorongActivityUtama(d.deviceId, u, { paksa: splashNavigasi >= 2 });
      orchestra.reportStep(jobId, 2, 7, 'splash-dilepas',
        `SplashActivity tertahan di navigasi, activity utama didorong${splashNavigasi >= 2 ? ' (force-stop)' : ''}`);
      await human(2200, 3200);
      continue;
    }
    if (!/splash/i.test(fokusAwal)) splashNavigasi = 0;

    // Jalur Google: fokus activity menentukan layar. Tidak bergantung pada
    // layar bahasa — onboarding bisa melewatinya (job mwikst), dan tanpa
    // pintasan ini driver berputar di feed yang dump-nya gagal.
    if (viaGoogle) {
      const fokus = fokusAwal;
      if (fokus && fokus !== fokusTerakhir) {
        fokusTerakhir = fokus;
        orchestra.reportStep(jobId, 2, 7, 'fokus', fokus);
      }
      if (/google\.android\.gms/i.test(fokus)) {
        return await isiEmailGoogle(d, String((d.payload && d.payload.googleEmail) || '').trim());
      }
      if (/I18nSignUpActivity|SignUpOrLoginActivity|SignInHubActivity/i.test(fokus) && tapGoogle < 3) {
        tapGoogle++;
        await farm.tap(d.deviceId, 548, 1129).catch(() => {});
        await human(2800, 4000);
        continue;
      }
    }

    const nodes = await dump(d.deviceId);
    const teksKini = (nodes || []).map((n) => String(n.text || '')).join(' ');
    const klikTeks = (re) => (nodes || []).find((n) => n.clickable && re.test(String(n.text || '').trim()))
      || (nodes || []).find((n) => re.test(String(n.text || '').trim()));

    // Play Protect: "Aplikasi yang tidak aman diblokir" + tombol Oke. Pilih Oke
    // (bukan "Tetap install") supaya komponen yang ditandai tidak dipasang
    // ulang di tengah job.
    if (tapPlay < 3 && /play protect/i.test(teksKini)
      && /tidak aman diblokir|unsafe app blocked|diblokir/i.test(teksKini)) {
      const oke = klikTeks(/^oke$|^ok$/i);
      if (oke) {
        tapPlay++;
        orchestra.reportStep(jobId, 2, 7, 'play-protect', 'popup Play Protect ditutup');
        await farm.tap(d.deviceId, oke.x, oke.y).catch(() => {});
        await human(1500, 2500);
        continue;
      }
    }

    // Dialog izin notifikasi TikTok. Tolak dulu supaya tidak ada notifikasi
    // masuk saat job; kalau tombol tolak tak terbaca, pakai Izinkan.
    if (tapNotif < 3 && /mengirim notifikasi|send you notifications/i.test(teksKini)
      && /izinkan|allow/i.test(teksKini)) {
      const pilih = klikTeks(/^jangan izinkan$|^don.t allow$/i) || klikTeks(/^izinkan$|^allow$/i);
      if (pilih) {
        tapNotif++;
        orchestra.reportStep(jobId, 2, 7, 'izin-notifikasi', `dialog izin notifikasi ditutup (${String(pilih.text || '').trim()})`);
        await farm.tap(d.deviceId, pilih.x, pilih.y).catch(() => {});
        await human(1500, 2500);
        continue;
      }
    }

    // VERIFIKASI 13/11 (job mwf25): setelah cabang railVideo men-tap Profil,
    // sheet "Masuk ke TikTok" (I18nSignUpActivity) SUDAH terbuka tapi
    // uiautomator tetap membaca rail feed — window basi. Cek fokus activity:
    // kalau signup/login aktif, paksa re-dump (activity baru perlu waktu).
    const railBasi = railVideoTeks(nodes) && /I18nSignUpActivity|login\.auth/.test((await fokusApp(d.deviceId)) || '');
    if (railBasi) {
      let ulang = null;
      for (let i = 0; i < 3 && !ulang; i++) {
        await human(2500, 3500);
        const re = await dump(d.deviceId);
        if (re.some((n) => /masuk ke tiktok|mendaftar tiktok|belum memiliki akun|lanjutkan dengan/i.test(String(n.text || '')))) ulang = re;
      }
      if (ulang) { nodes.length = 0; nodes.push(...ulang); }
    }
    // Layar onboarding kadang setengah jadi: node ada tapi belum ada teks.
    // Tunggu, jangan langsung menyimpulkan "layar tak dikenali".
    if (!nodes.length || !nodes.some((n) => String(n.text || '').trim())) {
      // Layar mati membuat dump kosong; bangunkan dulu sebelum menilai layar.
      await farm.keyEvent(d.deviceId, 224).catch(() => {});
      await human(1500, 2500);
      // Feed video yang beranimasi membuat uiautomator gagal ("could not get
      // idle state") sehingga dump kosong terus (job mwedl8uq/mwedzbt: ronde
      // 5-18 kosong). Tap tab Profil buta tetap bekerja di feed (VERIFIKASI
      // 15/11: tab bawah ada di y≈2140 — tap 2241 jatuh di tombol navigasi
      // sistem dan app keluar/splash. Max 3x; kalau
      // masih kosong juga, biarkan ronde berikut (mungkin layar lain).
      if (nodes.length === 0 && tapProfil < 3) {
        tapProfil++;
        // VERIFIKASI 15/11: video yang terus berjalan membuat uiautomator
        // "could not get idle state" (dump selalu kosong). Ketuk tengah video
        // untuk PAUSE — layar diam membuat dump berikutnya berhasil (5,3 dtk
        // vs gagal total). Baru setelah itu ketuk Profil di y=2140 (2241 = bar
        // navigasi sistem, bikin app keluar/splash).
        await farm.tap(d.deviceId, 540, 1170).catch(() => {});
        await human(1400, 2000);
        await farm.tap(d.deviceId, 972, 2140).catch(() => {});
        await human(2200, 3200);
      }
      continue;
    }
    // Layar KUNCI menghasilkan dump berisi teks (jam, "Peringatan kuota",
    // "Buka kunci") sehingga cabang kosong di atas tidak menyala, tapi semua
    // tap hilang dan job macet diam-diam (uji 11/11: stuck 10 menit di ronde
    // bahasa postingan). Bangunkan + swipe, lalu ulangi ronde ini.
    {
      const txtAll = nodes.map((n) => String(n.text || '')).join(' ').toLowerCase();
      if (/buka kunci|peringatan kuota|kunci layar|keyguard/.test(txtAll) && !/pilih konten|bahasa postingan|lanjutkan dengan email/i.test(txtAll)) {
        await farm.keyEvent(d.deviceId, 224).catch(() => {});
        await human(600, 1000);
        await farm.shell(d.deviceId, ['shell', 'input', 'swipe', '540', '1900', '540', '600', '250']).catch(() => {});
        await human(1500, 2500);
        continue;
      }
    }
    // Jejak layar per ronde: kalau macet, panel menunjukkan layar mana yang
    // berulang tanpa perlu menebak dari pesan akhir.
    if (ronde > 1) orchestra.reportStep(d.jobId, 2, 7, 'layar', `ronde ${ronde}: ${layar(nodes).slice(0, 400)}`);

    // Dialog persetujuan akun baru (UniversalPopupActivity). Tekan tombolnya,
    // jangan teks bodinya: di job mwindkn teks itu membuka Kebijakan Privasi.
    const tombolSetuju = (nodes || []).find((n) => /^setuju dan lanjutkan$|^agree and continue$/i.test(String(n.text || '').trim()));
    if (tombolSetuju) {
      orchestra.reportStep(d.jobId, 2, 7, 'setuju', 'dialog persetujuan ditutup');
      await farm.tap(d.deviceId, tombolSetuju.x, tombolSetuju.y).catch(() => {});
      await human(2500, 3500);
      continue;
    }

    if (find(nodes, RE.kode)) return { layar: 'kode', nodes };
    if (find(nodes, RE.sudahLogin) && !find(nodes, RE.metodeLain)) {
      throw new Error('HP sudah login TikTok. Pakai HP bersih atau hapus data TikTok dulu');
    }

    const edits = nodes.filter((n) => /edittext/i.test(n.cls || ''));
    const tombolLanjut = find(nodes, RE.lanjut);
    if (edits.length === 1 && tombolLanjut && !find(nodes, RE.nomor)
      && (find(nodes, RE.emailForm) || String(edits[0].text || '').trim())) {
      return { layar: 'email', nodes };
    }

    // Jalur Google: opsi "Lanjutkan dengan Google" ada di lembar
    // "Masuk/Mendaftar TikTok". Setelah diketuk sopir berhenti — akun Google
    // diisi operator, bukan ditebak bot (permintaan 15/11).
    if (viaGoogle) {
      const opsiGoogle = (nodes || []).find((n) => RE.google.test(String(n.text || ''))
        && /lanjutkan|continue|daftar|sign ?up|masuk|log ?in|with|dengan/i.test(String(n.text || '')));
      if (opsiGoogle) {
        await farm.tap(d.deviceId, opsiGoogle.x, opsiGoogle.y);
        await human(2500, 4000);
        // Bukti tujuan: aktivitas Google Sign-In (MinuteMaidActivity), bukan
        // sekadar dump TikTok yang mungkin masih basi.
        const fokus = await fokusApp(d.deviceId).catch(() => '');
        orchestra.reportStep(d.jobId, 2, 7, 'google', `opsi "${opsiGoogle.text}" diketuk`);
        const emailGoogle = String((d.payload && d.payload.googleEmail) || '').trim();
        if (emailGoogle) {
          orchestra.reportStep(d.jobId, 2, 7, 'google-email', `isi email Google ${emailGoogle} lalu Berikutnya`);
          return await isiEmailGoogle(d, emailGoogle);
        }
        return { layar: 'google', nodes: await dump(d.deviceId), fokus };
      }
    }
    if (find(nodes, RE.emailMethod)) {
      await tapText(d, RE.emailMethod, 'Lanjutkan dengan Email');
      continue;
    }
    if (find(nodes, RE.otherMethod)) {
      await tapText(d, RE.otherMethod, 'Gunakan metode lain');
      continue;
    }
    // Sheet "Mendaftar TikTok" (daftar metode: telepon/email, Google,
    // Facebook). VERIFIKASI 12/11: dump berisi "Mendaftar TikTok" +
    // "Gunakan nomor telepon/email/nama pengguna". Node opsi kadang tidak
    // clickable (parent-nya yang clickable), jadi tap koordinatnya langsung.
    if (find(nodes, /mendaftar tiktok|sign up for tiktok/i)) {
      const opsi = nodes.find((n) => /nomor telepon/i.test(String(n.text || '')) && /atau email|email/i.test(String(n.text || '')) && !/laporkan/i.test(String(n.text || '')));
      if (opsi) {
        console.log(`[${d.deviceId}] mendaftar-sheet: tap opsi (${opsi.x},${opsi.y}) t="${opsi.text}"`);
        await farm.tap(d.deviceId, opsi.x, opsi.y);
        await human(2200, 3200);
        continue;
      }
      console.log(`[${d.deviceId}] mendaftar-sheet: nodes=` + nodes.map((n) => n.text).filter(Boolean).join('§').slice(0, 400));
    }
    if (find(nodes, RE.signupLink)) {
      await tapText(d, RE.signupLink, 'Mendaftar');
      continue;
    }
    if (find(nodes, RE.masukSheet) || (find(nodes, /^masuk$/i) && find(nodes, /^buat akun$/i))) {
      await tapText(d, /^buat akun$/i, 'Buat akun');
      continue;
    }
    // Layar sambutan: tombol sahnya node clickable "Setuju dan lanjutkan".
    // Paragraf di atasnya memuat kalimat yang sama ("Dengan mengetuk “Setuju
    // dan lanjutkan”, Anda setuju …") dan dulu ikut terpilih oleh tapText —
    // akibatnya dokumen kebijakan terbuka, bukan persetujuan (job mw99w7: 17
    // ronde berputar di dokumen). Hanya node clickable yang boleh ditekan.
    const setujuKlik = nodes.find((n) => n.clickable && RE.setuju.test(String(n.text || '').trim()));
    if (setujuKlik) {
      await farm.tap(d.deviceId, setujuKlik.x, setujuKlik.y);
      await human(2500, 4000);
      continue;
    }
    // Dokumen kebijakan privasi tidak punya tombol setuju; tutup dengan BACK dan
    // ronde berikutnya mengetuk tombol sambutan yang asli.
    if (find(nodes, /terakhir diperbarui|informasi yang kami kumpulkan|last updated|wilayah lainnya/i)) {
      if (++docPrivasi > 6) {
        throw new Error('dokumen kebijakan privasi TikTok tidak bisa ditutup dengan BACK (ronde ' + ronde + '). Layar: ' + layar(nodes));
      }
      await farm.keyEvent(d.deviceId, 4).catch(() => {});
      await human(1500, 2500);
      continue;
    }
    // Survei pendaftaran TikTok: identitas (laki-laki/perempuan/lainnya), lalu
    // tanggal lahir. Tanpa ini job berhenti sebelum form email.
    if (find(nodes, /ceritakan lebih lanjut tentang dirimu|bagaimana kamu menggambarkan identitas dirimu|describe your identity/i)) {
      const pilih = find(nodes, /^(laki-laki|pria|male)$/i)
        || find(nodes, /^(perempuan|wanita|female)$/i)
        || find(nodes, /^lainnya$|^other$|^lebih suka tidak mengatakan$/i);
      if (pilih) { await farm.tap(d.deviceId, pilih.x, pilih.y); await human(900, 1500); }
      const lanjut = find(nodes, RE.lanjut) || find(nodes, /berikutnya|^next$/i);
      if (lanjut) { await farm.tap(d.deviceId, lanjut.x, lanjut.y); await human(1200, 2000); }
      continue;
    }
    // Langkah onboarding terakhir sebelum form email: pilih minat konten. Pilih
    // beberapa kategori supaya tombol Lanjutkan aktif, lalu lanjut.
    if (find(nodes, /pilih konten yang anda suka|choose (the )?content you (like|enjoy)|feed anda akan disesuaikan/i)) {
      // Jangan ketuk chip "Tambah": di HP uji chip membuka halaman kategori dan
      // sopir berputar di layar yang sama. Cukup tombol lanjut/lewati; kalau tidak
      // terbaca, ketuk area tombol tetap di dasar layar.
      const lanjut = find(nodes, /lanjutkan|berikutnya|lewati|skip|^next$/i);
      if (lanjut) await farm.tap(d.deviceId, lanjut.x, lanjut.y).catch(() => {});
      else await farm.keyEvent(d.deviceId, 4).catch(() => {}); // lembar onboarding, bukan tombol: tutup
      await human(1500, 2500);
      continue;
    }
    // Onboarding lanjutan sebelum form email, mis. "Pilih bahasa postingan":
    // Satu tombol lanjut di dasar layar. Tanpa cabang ini job berhenti tepat
    // sebelum form email (job mw9aoz ronde 4).
    // Dump asli 11/11: TIDAK ada tombol close dan BUKAN bottom-sheet. Layar
    // penuh dengan daftar bahasa + tombol "Lewati" (klikable, [44,2043][529,2186])
    // dan "Berikutnya" (disabled sampai bahasa dipilih). BACK dan swipe-down
    // tidak menutup layar ini (job mwbzs2/mwc026 berputar 14 ronde). Solusinya
    // adalah mengetuk "Lewati" — yang justru meneruskan ke langkah signup.
    if (find(nodes, /pilih bahasa postingan|choose a posting language|bahasa postingan/i)) {
      lewatBahasa = true;
      // Uji 11/11: tombol "Lewati" TIDAK bereaksi (tap koordinat tepat, layar
      // tidak berubah). Yang bekerja: pilih bahasa lalu "Berikutnya".
      // Pilih bahasa Indonesia (butir pertama daftar) ...
      const bahasa = (nodes || []).find((n) => /^indonesia$/i.test(String(n.text || '').trim()) && !n.clickable);
      if (bahasa) {
        await farm.tap(d.deviceId, bahasa.x, bahasa.y).catch(() => {});
        await human(1200, 1800);
        // ... dump ulang: tombol Berikutnya baru aktif setelah bahasa dipilih
        const ns2 = await dump(d.deviceId);
        const next = (ns2 || []).find((n) => n.clickable && /^berikutnya$|^next$/i.test(String(n.text || '').trim()));
        if (next) { await farm.tap(d.deviceId, next.x, next.y).catch(() => {}); }
        await human(1800, 2800);
        continue;
      }
      // Cadangan bila daftar bahasa tak terbaca: ketuk "Lewati".
      const lewati = (nodes || []).find((n) => n.clickable && /^lewati$|^skip$/i.test(String(n.text || '').trim()));
      if (lewati) {
        await farm.tap(d.deviceId, lewati.x, lewati.y).catch(() => {});
        await human(1800, 2800);
        continue;
      }
      await human(1800, 2800);
      continue;
    }
    // Feed video tamu: "Geser ke atas untuk lainnya" (hint overlay di feed).
    // VERIFIKASI 13/11 room 18: tap di layar hint TIDAK bekerja; SWIPE dulu
    // yang mengaktifkan feed, baru tap Profil di ronde berikutnya.
    if (find(nodes, /geser ke atas untuk lainnya|geser ke atas untuk mulai menonton|swipe up/i)) {
      await farm.swipe(d.deviceId, 540, 1500, 540, 800).catch(() => {});
      await human(2200, 3200);
      continue;
    }
    // Onboarding tamu selesai → feed kosong "Geser ke atas untuk mulai
    // menonton". JANGAN swipe-up: swipe membuka video feed dan video pertama
    // membuat driver terjebak di profil orang (job mwcag1sg2wr8m ronde 4→5).
    // Di layar ini bar navigasi bawah masih tampil: langsung ketuk tab Profil.
    if (find(nodes, /geser ke atas untuk mulai menonton|swipe up to (start|watch)/i)) {
      // Layar hint feed: ketukan tab DIABAIKAN sebelum video jalan. Geser
      // sekali untuk memulai feed, lalu ketuk Profil di y=2140.
      await farm.swipe(d.deviceId, 540, 1600, 540, 800, 250).catch(() => {});
      await human(2200, 3200);
      await farm.tap(d.deviceId, 972, 2140).catch(() => {});
      await human(2000, 3000);
      continue;
    }
    // "Tanggal lahir" juga muncul di teks kebijakan privasi, jadi layar ini baru
    // dianggap form tanggal bila memang ada tiga kontrol isian/spinner.
    const editLahir = nodes.filter((n) => /edittext/i.test(n.cls || ''));
    const spinLahir = nodes.filter((n) => n.clickable && !n.text);
    if (find(nodes, /tanggal lahir|kapan kamu lahir|kapan anda lahir|date of birth|birthday/i)
      && (editLahir.length >= 3 || spinLahir.length >= 3)) {
      const terisi = await isiTanggalLahir(d);
      if (!terisi) throw new Error('layar tanggal lahir tidak bisa diisi otomatis. Layar: ' + layar(nodes));
      continue;
    }
    // Setelah layar bahasa postingan, TikTok membuka profil orang lain (dump
    // 11/11 ronde 5: "Laporkan | Profil ... | Ikuti"). Teks "Profil" di bio
    // berada di y>2000 juga, sehingga driver salah mengira itu tab bawah.
    // Jangan mengecualikan kata "suka" — dump memuat "Sukai video"/"suka"
    // di profil orang (job mwc9pvon55645). BACK TIDAK keluar dari profil
    // orang (job mwca9cq: 18 ronde tetap di profil yang sama). Bar navigasi
    // tetap terbaca di profil orang (logs/ui-profil.xml), jadi ketuk
    // "Beranda" langsung (job mwca9cq ronde 6–18).
    // PENTING: rail kanan feed TikTok juga punya label "Laporkan" (flag) dan
    // "Ikuti" (tombol +), jadi kehadiran keduanya TIDAK cukup untuk menyimpulkan
    // profil orang (bug job mwcag1/mwcazwg: driver BACK terus-menerus di feed).
    // Syarat profil orang: ada "Laporkan"+"Ikuti" DAN tidak ada tab feed.
    const railVideo = find(nodes, /sukai video|\d[\d.,]*[km]?\s*suka/i);
    // Job mwel7 (13/11): feed nyata MEMBACA tab atas "Mengikuti"/"Saran"
    // (Drama/Komunitas/Teman/Mengikuti/Saran), sehingga !tabFeed false,
    // cabang railVideo di atas skip, dan driver jatuh ke cabang profilTab
    // yang mengetuk y-50 ≈ 2190 (system gesture) → tap hilang 18 ronde.
    // Rail video ("Sukai video ... suka") = feed, apa pun tab atasnya:
    // langsung ketuk tab Profil (972,2140).
    // AKAR MASALAH (verifikasi live 13/11, room 18): di feed tamu baru
    // ("Geser ke atas untuk lainnya", video BELUM autoplay) TikTok MENGABAIKAN
    // semua tap di nav bar. Tap Profil hanya bekerja SETELAH video feed
    // berjalan (swipe pertama). Jadi: kalau dump masih memuat teks itu,
    // swipe dulu, baru ronde berikutnya tap Profil.
    if (railVideo) {
      // Tab "Saran" menyembunyikan/menutup bilah tab saat video berjalan, jadi
      // ketukan (972,2140) di sana jatuh ke halaman pembuat video (job mwil75,
      // mwim7u, mwimhu). Di tab "Mengikuti" bilah tab terbaca dan ketukan yang
      // sama membuka lembar masuk (verifikasi live 16/11). Pindah dulu ke sana.
      const tabIkuti = find(nodes, /^(mengikuti|following)$/i);
      const tabSaran = find(nodes, /^(saran|untuk anda|for you)$/i);
      const halamanIkuti = /kreator yang sedang tren|ikuti akun untuk melihat/i.test(layar(nodes));
      if (tabSaran && tabIkuti && !halamanIkuti) {
        orchestra.reportStep(d.jobId, 2, 7, 'tab-mengikuti', 'pindah ke tab Mengikuti, bilah tab terbaca di sini');
        await farm.tap(d.deviceId, tabIkuti.x, tabIkuti.y).catch(() => {});
        await human(2500, 3500);
        await farm.tap(d.deviceId, 972, 2140).catch(() => {});
        await human(2500, 3500);
        continue;
      }
      // Profil ORANG LAIN: tanpa bilah tab dan tombolnya "Ikuti <nama>". BACK
      // adalah satu-satunya jalan keluar (tap tab di layar ini tidak ada).
      // Feed biasa tetap JANGAN di-BACK: BACK di feed keluar ke splash.
      // Feed hanya punya tombol "Ikuti" polos; "Ikuti <nama>" khas halaman
      // profil orang — di sana tab bawah kadang tetap terbaca, jadi jangan
      // mensyaratkan tabBawahAda false (job mwil75 berputar di profil Oka).
      const profilOrang = !!(nodes || []).find((n) => /^ikuti\s+\S/i.test(String(n.text || '').trim()));
      if (profilOrang) {
        await farm.keyEvent(d.deviceId, 4).catch(() => {});
        await human(1800, 2600);
        continue;
      }
      // Pause video dulu supaya dump berikutnya bersih, baru ketuk Profil.
      // VERIFIKASI 13/11 (room 22): uiautomator dump TETAP BERHASIL walau
      // layar doze/mati, tapi input tap saat layar mati DITELAN. Job
      // mwf4tb/mwf57: dump rail feed terbaca tiap ronde (layar ternyata
      // sudah doze) → tap tidak berefek 18 ronde. Solusi: bangunkan layar
      // dulu di SETIAP ronde feed, baru tap Profil.
      const belumJalan = find(nodes, /geser ke atas|swipe up|geser ke atas untuk/i);
      if (belumJalan) {
        await farm.keyEvent(d.deviceId, 224).catch(() => {});
        await farm.swipe(d.deviceId, 540, 1900, 540, 700, 200).catch(() => {});
        await human(2400, 3400);
        continue;
      }
      await farm.keyEvent(d.deviceId, 224).catch(() => {});
      await human(600, 1000);
      await farm.tap(d.deviceId, 972, 2140).catch(() => {});
      await human(2400, 3400);
      continue;
    }
    const tabFeed = find(nodes, /^saran$/i) || find(nodes, /^mengikuti$/i) || find(nodes, /^untuk anda$/i) || find(nodes, /^following$/i);
    // Job mwedl8uq (12/11): feed dengan video berjalan hanya menyisakan rail
    // "Laporkan | Profil ... | Ikuti | Sukai video ..." — tanpa tab
    // Saran/Mengikuti, jadi guard di bawah menangkapnya dan BACK berulang
    // 18 ronde. Rail video selalu memuat "Sukai video"/"suka": perlakukan
    // sebagai feed dan ketuk tab Profil.
    if (!tabFeed && railVideo && (find(nodes, /^laporkan$|^report$/i) && find(nodes, /^ikuti\b|^follow$/i))) {
      await farm.tap(d.deviceId, 972, 2140).catch(() => {});
      await human(2200, 3200);
      continue;
    }
    if (!tabFeed && (find(nodes, /^laporkan$|^report$/i) && find(nodes, /^ikuti\b|^follow$/i))) {
      // Uji 11/11: bar navigasi TIDAK terbaca di profil orang (uiautomator
      // hanya menangkap konten video, "Beranda"/"Profil" tak ada di XML), dan
      // tap koordinat tetap y>2150 menekan gesture sistem → keluar aplikasi
      // (buka Chrome). Satu-satunya jalan aman dari dump: BACK.
      await farm.keyEvent(d.deviceId, 4).catch(() => {});
      await human(1800, 2600);
      continue;
    }
    // Tab Profil di bilah bawah. Bukti dump logs/ui-video.xml: teks "Profil"
    // ada di TextView child (klik=false, y 2157–2193) sedangkan wadahnya
    // clickable ber-id ...:id/onx (bounds 864,2073–1080,2208). Halaman feed
    // berisi "Laporkan"/"Ikuti" juga, jadi JANGAN dianggap modal: dulu cabang
    // itu menelan semua ronde dan tab Profil tak pernah diketuk (job mw9bk5).
    // Teks "Profil" di tengah layar bisa nama pembuat video → wajib y > 2000.
    const profilTab = nodes.find((n) => /:id\/onx$/i.test(String(n.id || '')) && n.clickable && n.y > 2000)
      || nodes.find((n) => /^profil$|^profile$/i.test(String(n.text || '').trim()) && n.y > 2000);
    if (profilTab) {
      if (tapProfil >= 3) {
        throw new Error('tab Profil bawah tidak membuka profil setelah 3 ketukan. Bukti: logs/ui-profil.png. Layar: ' + layar(nodes));
      }
      tapProfil++;
      // VERIFIKASI 15/11 (screenshot logs/kondisi2.png): tab bawah ada di
      // y≈2140 (node clickable opf/esp/opb/opg/oph). Tap (972,2140) membuka
      // lembar "Masuk ke TikTok"; tap 2241 jatuh di tombol navigasi sistem.
      const ys = [2140, profilTab.y, 2175];
      await farm.tap(d.deviceId, profilTab.x, ys[tapProfil - 1] || 2140);
      await human(2200, 3200);
      if (tapProfil === 1) {
        // Bukti visual + dump sesaat setelah ketukan pertama: memastikan tab
        // benar-benar diketuk dan layar berganti, bukan dump yang basi.
        try {
          const { spawn } = require('child_process');
          await new Promise((res) => {
            const c = spawn(farm.adbPath(), ['-s', d.deviceId, 'exec-out', 'screencap', '-p']);
            const ws = fs.createWriteStream('logs/ui-profil.png');
            c.stdout.pipe(ws);
            c.on('close', () => res());
            c.on('error', () => res());
          });
          const xml = await farm.shell(d.deviceId, ['shell', 'cat', '/sdcard/hermes-ui.xml']).catch(() => '');
          fs.writeFileSync('logs/ui-profil.xml', String(xml || ''));
        } catch (e) { /* diagnosa saja */ }
      }
      continue;
    }
    // Layar izin DI DALAM aplikasi ("Berikan izin" — notifikasi). Ini bukan
    // dialog Android, jadi tidak tertangkap tutupDialogIzin; tombolnya juga
    // tidak selalu berlabel "Izinkan". Pilih tombol izin, kalau tidak ada
    // pilih lewati, terakhir ketuk area tombol bawah.
    if (find(nodes, /berikan izin|beri izin|izinkan tiktok|allow notifications?/i)) {
      const izin = nodes.find((n) => n.clickable
        && /^(izinkan|berikan izin|allow|allow notifications?|saat menggunakan aplikasi)$/i.test(String(n.text || '').trim()));
      const nanti = nodes.find((n) => n.clickable
        && /^(nanti|jangan izinkan|tidak sekarang|not now|don't allow|lewati|skip)$/i.test(String(n.text || '').trim()));
      const pilih = izin || nanti;
      if (pilih) await farm.tap(d.deviceId, pilih.x, pilih.y).catch(() => {});
      else await farm.tap(d.deviceId, 540, 2150).catch(() => {});
      await human(1500, 2500);
      continue;
    }
    throw new Error(`layar tak dikenali saat mencari form email (ronde ${ronde}). Layar: ${layar(nodes)}`);
  }
  throw new Error('form email TikTok tak tercapai setelah 18 ronde');
}

async function tungguKode(d, email) {
  for (let i = 0; i < 20; i++) {
    await sleep(2500);
    const nodes = await dump(d.deviceId);
    if (find(nodes, RE.kode)) {
      const nyata = emailDariLayar(nodes);
      if (nyata && email && nyata !== email.toLowerCase()) {
        throw new Error(`layar kode menunjuk ${nyata}, bukan ${email}. Hentikan supaya kode tidak tertukar`);
      }
      orchestra.reportStep(d.jobId, 5, 7, 'kode-muncul', `layar kode muncul (dikirim ke ${nyata || email || '?'})`);
      return nodes;
    }
    const hambat = deteksiHambatan(nodes);
    if (hambat) throw new Error(hambat);
  }
  const akhir = await dump(d.deviceId);
  throw new Error('layar kode tak muncul ~50 detik setelah Lanjutkan. Layar: ' + layar(akhir));
}

async function tungguOtp(d, job, temp, sejak) {
  let autoErr = '';
  for (let i = 0; i < 20; i++) {
    await sleep(15000);
    const fresh = orchestra.getJob(job.id);
    if (!fresh) throw new Error('job hilang dari papan');
    if (fresh.status === 'cancelled') throw new Error('job dibatalkan operator');

    const panel = String((fresh.payload && fresh.payload.otp) || '').replace(/\D/g, '');
    if (panel.length >= 4) return { kode: panel.slice(0, 8), sumber: 'panel' };

    if (temp && temp.client) {
      try {
        const auto = await bacaOtpTmailor(temp.client, temp.email, sejak, temp.dipakai);
        if (auto) {
          orchestra.appendOtp(job.id, auto);
          orchestra.reportStep(job.id, 6, 7, 'otp-auto', `kode dibaca otomatis dari inbox tmailor ${temp.email}`);
          return { kode: auto, sumber: 'tmailor' };
        }
      } catch (e) {
        if (!autoErr) {
          autoErr = String(e.message || e).slice(0, 120);
          orchestra.reportStep(job.id, 6, 7, 'otp-auto-gagal', 'baca inbox tmailor gagal: ' + autoErr + ', menunggu panel');
        }
      }
    }
    if (i % 4 === 3) {
      const sumber = temp && temp.client ? 'inbox tmailor / panel' : 'panel';
      orchestra.reportStep(job.id, 6, 7, 'tunggu-otp', `masih menunggu kode dari ${sumber} (${i + 1}/20)...`);
    }
  }
  throw new Error('kode OTP tidak masuk dalam 5 menit' + (temp && temp.client
    ? ' (inbox tmailor dan panel kosong). Batalkan, lalu mulai job baru'
    : ' dari panel. Berhenti, minta kode baru'));
}

async function isiKode(d, kode) {
  const nodes = await dump(d.deviceId);
  const field = (nodes || []).find((n) => /edittext/i.test(n.cls || ''));
  if (!field) throw new Error('kolom kode tak ketemu. Layar: ' + layar(nodes));
  await farm.tap(d.deviceId, field.x, field.y);
  await human(800, 1500);
  await farm.typeText(d.deviceId, String(kode).replace(/\D/g, '').slice(0, 8));
  await human(1200, 2000);
}

async function tungguLewatKode(d) {
  for (let i = 0; i < 12; i++) {
    await sleep(2500);
    const nodes = await dump(d.deviceId);
    if (find(nodes, RE.kodeSalah)) return { lewat: false, nodes };
    if (!find(nodes, RE.kode)) return { lewat: true, nodes };
    // Sebagian versi butuh Enter/konfirmasi walau kode sudah 6 digit.
    if (i === 4) await farm.keyEvent(d.deviceId, 66).catch(() => {});
  }
  return { lewat: false, nodes: await dump(d.deviceId) };
}

// Skala animasi sistem: uiautomator menunggu layar "idle", dan animasi TikTok
// (feed, lembar masuk) membuat dump menggantung 10+ detik per ronde. Sopir
// mematikannya selama job lalu mengembalikan nilai asli di akhir — setelan HP
// tidak boleh berubah permanen gara-gara job.
const SKALA_ANIMASI = ['animator_duration_scale', 'window_animation_scale', 'transition_animation_scale'];

async function matikanAnimasi(d) {
  const asli = {};
  for (const k of SKALA_ANIMASI) {
    const v = String(await farm.shell(d.deviceId, ['shell', 'settings', 'get', 'global', k]).catch(() => '') || '').trim();
    asli[k] = v && v !== 'null' ? v : null;
    await farm.shell(d.deviceId, ['shell', 'settings', 'put', 'global', k, '0']).catch(() => {});
  }
  return asli;
}

async function pulihkanAnimasi(d, asli) {
  if (!asli) return;
  for (const k of SKALA_ANIMASI) {
    // Android memakai 1 sebagai nilai normal skala animasi. Nilai 0 TIDAK
    // dianggap asli: job sebelumnya bisa meninggalkan 0 di HP, dan menulis
    // balik 0 membuat animasi mati selamanya (job mwik98b).
    const nilai = asli[k] && !/^0(\.0+)?$/.test(String(asli[k]).trim()) ? asli[k] : '1';
    await farm.shell(d.deviceId, ['shell', 'settings', 'put', 'global', k, nilai]).catch(() => {});
  }
}

async function step(d, n, total, status, note) {
  orchestra.reportStep(d.jobId, n, total, status, note);
  console.log(`[${d.deviceId}] langkah ${n}/${total}: ${note}`);
}

// Uji cepat langkah setelah akun Google tertaut, pada layar yang sedang
// terbuka. Tidak membuat room, tidak membuka TikTok, tidak mengubah setelan HP.
// Pakai: DOB_DEVICE=<serial> node src/farm-driver-tiktok.js --dob
//        node src/farm-driver-tiktok.js --dob <serial>
// Bila layar awal bukan layar tanggal lahir, mode ini berhenti tanpa aksi.
async function mainDob() {
  const i = process.argv.indexOf('--dob');
  const argSerial = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : '';
  const deviceId = process.env.DOB_DEVICE || argSerial;
  if (!deviceId) {
    console.log('Pakai: DOB_DEVICE=<serial> node src/farm-driver-tiktok.js --dob');
    process.exit(1);
  }
  const bday = {};
  if (process.env.DOB_DAY) bday.day = Number(process.env.DOB_DAY);
  if (process.env.DOB_MONTH) bday.month = Number(process.env.DOB_MONTH);
  if (process.env.DOB_YEAR) bday.year = Number(process.env.DOB_YEAR);
  const d = { deviceId, jobId: process.env.DOB_JOB || null, payload: { bday } };

  const awal = await dump(deviceId);
  const teksAwal = layar(awal);
  console.log('HP:', deviceId);
  console.log('layar awal:', teksAwal.slice(0, 240) || 'kosong');
  if (!/tambahkan tanggal lahir|tanggal lahir|date of birth|birthday/i.test(teksAwal)) {
    console.log('Bukan layar tanggal lahir. Tidak ada aksi dijalankan.');
    process.exit(0);
  }
  const hasil = await lanjutSetelahGoogle(d);
  console.log('hasil:', hasil.layar);
  console.log('layar akhir:', layar(hasil.nodes).slice(0, 300));
  process.exit(0);
}

async function main() {
  if (process.argv.includes('--dob')) { await mainDob(); return; }
  const jobId = process.argv[2];
  const go = process.argv.includes('--go');
  if (!jobId) { console.log('Pakai: node src/farm-driver-tiktok.js <jobId> [--go] | --dob'); process.exit(1); }
  const job = orchestra.getJob(jobId);
  if (!job) { console.log('Job tak ketemu:', jobId); process.exit(1); }
  if (job.platform !== 'tiktok') { console.log('Sopir ini khusus TikTok, job:', job.platform); process.exit(1); }

  const d = { deviceId: job.deviceId, jobId: job.id, payload: job.payload || {} };
  const u = Number((job.payload || {}).deviceUser) > 0 ? Number(job.payload.deviceUser) : 0;
  const TOTAL = 7;
  // Room yang dibuat otomatis oleh panel (tamu-tt-*) harus dipulangkan dan
  // dihapus setelah job: kalau tidak, HP tertinggal di user tamu (memicu putus
  // adb) dan slot user (maks 4) habis. Room milik operator hanya dipulangkan.
  let roomAsal = null;
  let animasiAsli = null;
  const pulangRoom = async () => {
    try {
      if (!(u > 0) || roomAsal === null) return;
      const r = d.payload.roomSementara
        ? await rooms.homeRoom(d.deviceId, u, roomAsal)
        : await rooms.enterRoom(d.deviceId, roomAsal);
      if (d.payload.roomSementara && !(r && r.ok)) console.log('room ' + u + ' belum bersih, user aktif ' + (r && r.current));
    } catch (e) { console.log('pulang dari room ' + u + ' gagal: ' + String(e.message || e).slice(0, 120)); }
    finally { await pulihkanAnimasi(d, animasiAsli).catch(() => {}); }
  };

  // Daftarkan diri sebagai sopir job ini: PID + denyut tiap 15 dtk. Kalau proses
  // ini berhenti tanpa menulis status (dibunuh, OOM, terminal ditutup), penjaga
  // di orkestra menutupnya sebagai gagal — HP tidak terkunci "working" selamanya.
  orchestra.attachRunner(job.id, process.pid);
  const denyut = setInterval(() => {
    try { orchestra.heartbeat(job.id, process.pid); } catch (e) { /* tulis gagal sementara: biarkan denyut berikutnya */ }
  }, 15000);
  denyut.unref();
  const tutupTakTerduga = (alasan, kode) => {
    // Proses mati mendadak (OOM/kill): kembalikan skala animasi dulu supaya
    // setelan HP tidak tertinggal di 0.
    pulihkanAnimasi(d, animasiAsli).catch(() => {});
    const j = orchestra.getJob(job.id);
    if (j && j.status !== 'done' && j.status !== 'failed' && j.status !== 'cancelled') {
      orchestra.finishJob(job.id, false, `sopir berhenti tanpa status: ${String(alasan || '').slice(0, 160)}`);
    }
    console.log('HASIL: gagal:', alasan);
    process.exit(kode);
  };
  process.on('uncaughtException', (e) => tutupTakTerduga(e && (e.message || e), 3));
  process.on('unhandledRejection', (e) => tutupTakTerduga(e && (e.message || e), 3));
  // Jalur terakhir: exit normal (atau setelah handler di atas) saat job masih
  // berjalan berarti sopir berhenti tanpa pernah menyimpulkan apa pun.
  process.on('exit', () => {
    const j = orchestra.getJob(job.id);
    if (j && (j.status === 'queued' || j.status === 'working')) {
      orchestra.finishJob(job.id, false, 'sopir berhenti tanpa status (proses keluar sendiri)');
    }
  });

  // Aturan besi: create beneran hanya bila cooldown 24 jam device sudah lewat.
  if (go) {
    const last = orchestra.lastCreate(job.deviceId);
    if (last && last.at && Date.now() - last.at < orchestra.COOLDOWN_MS) {
      const sisa = Math.ceil((orchestra.COOLDOWN_MS - (Date.now() - last.at)) / 3600000);
      const msg = `cooldown create device ini belum lewat (sisa ~${sisa} jam), tidak jalan`;
      orchestra.reportStep(job.id, -1, TOTAL, 'gagal', msg);
      orchestra.finishJob(job.id, false, msg);
      console.log('HASIL: gagal:', msg);
      process.exit(2);
    }
  }

  try {
    const namaRoom = d.payload.deviceUserName ? ` (${d.payload.deviceUserName})` : '';
    await step(d, 1, TOTAL, 'masuk-room', u > 0
      ? `masuk room ${u}${namaRoom} lalu siapkan TikTok`
      : 'kembali ke room Pemilik (0)');
    if (u > 0) await rooms.installForUser(d.deviceId, u, TT);
    // Dibaca & dimatikan dari room Pemilik SEBELUM pindah user: `settings global`
    // ikut namespace user aktif, jadi membaca di room tamu membuat "nilai asli"
    // yang dipulihkan salah (job mwi0k: skala tertinggal 0 setelah job selesai).
    animasiAsli = await matikanAnimasi(d);
    orchestra.reportStep(job.id, 1, TOTAL, 'animasi', 'skala animasi HP dimatikan selama job (dipulihkan di akhir)');
    const masuk = await rooms.enterRoom(d.deviceId, u);
    roomAsal = masuk && masuk.origin !== undefined ? masuk.origin : 0;
    await step(d, 1, TOTAL, 'buka-app', `buka TikTok dan tunggu aplikasi benar-benar di depan${u > 0 ? ` (room ${u})` : ''}`);
    await bukaTikTok(d, u);

    // Catat IP kartu SIM sebelum satu pun data pendaftaran dikirim; IP yang
    // masih sama dengan percobaan sebelumnya di HP ini diputar via mode pesawat.
    await hpIp.catatIpHp(job.id, d.deviceId, { langkah: 1, total: TOTAL });

    await step(d, 2, TOTAL, 'navigasi', 'Profil → Buat akun → Gunakan metode lain → Lanjutkan dengan Email');
    const daftarGoogle = /google/i.test(String((job.payload && job.payload.daftarVia) || ''))
      || (job.payload && job.payload.google) === true;
    const tujuan = await keFormEmail(d, job.id);
    // Jalur Google berhenti di layar sandi (email sudah diisi) atau di lembar
    // Google saat operator belum memberi email. Sandi tidak pernah diketik bot.
    if (['google', 'sandi', 'setelah-sandi', 'sandi-gagal', 'tiktok-kembali'].includes(tujuan.layar)) {
      // TikTok sudah di depan: lanjutkan pendaftaran (tanggal lahir dst.).
      let lanjut = null;
      if (tujuan.layar === 'tiktok-kembali') {
        lanjut = await lanjutSetelahGoogle(d);
        orchestra.reportStep(job.id, 2, TOTAL, 'tiktok-lanjut', `lanjut setelah Google: ${lanjut.layar} | ${layar(lanjut.nodes).slice(0, 140)}`);
      }
      const ket = tujuan.layar === 'tiktok-kembali'
        ? `google: email ${tujuan.email} + sandi terisi, TikTok kembali (${lanjut.layar})`
        : tujuan.layar === 'sandi-gagal'
        ? `google: email ${tujuan.email} terisi, sandi ditolak Google`
        : tujuan.layar === 'setelah-sandi'
        ? `google: email ${tujuan.email} + sandi terisi, berhenti di layar berikut`
        : tujuan.layar === 'sandi'
          ? `google: email ${tujuan.email} terisi, berhenti di layar sandi`
          : 'google: opsi "Lanjutkan dengan Google" diketuk, berhenti sebelum isi akun';
      orchestra.reportStep(job.id, 2, TOTAL, tujuan.layar === 'tiktok-kembali' ? 'google-tiktok-kembali' : tujuan.layar === 'sandi-gagal' ? 'google-sandi-gagal' : tujuan.layar === 'setelah-sandi' ? 'google-setelah-sandi' : tujuan.layar === 'sandi' ? 'google-sandi' : 'google-terbuka', ket);
      // Hanya "TikTok kembali" yang berarti akun tertaut. Layar sandi atau
      // sambutan yang tak dikenali adalah kegagalan, jangan ditandai done.
      orchestra.finishJob(job.id, tujuan.layar === 'tiktok-kembali', ket + ' | fokus: ' + (tujuan.fokus || 'layar Google')
        + ' | layar: ' + layar((lanjut && lanjut.nodes) || tujuan.nodes).slice(0, 160));
      await pulangRoom();
      console.log('HASIL:', ket, '— berhenti di sini');
      return;
    }
    // Job Google yang malah mendarat di form email TikTok berarti alur Google
    // putus. Jangan diam-diam bikin inbox dan lanjut daftar email.
    if (daftarGoogle) {
      throw new Error('daftarVia google tidak mencapai akun tertaut. Berhenti di layar: '
        + layar(tujuan.nodes).slice(0, 140));
    }
    // Layar kode tanpa email di job berarti sisa percobaan lain: jangan bikin
    // inbox baru untuk alamat yang tidak mungkin cocok dengan layar itu.
    if (tujuan.layar === 'kode' && !(job.payload && job.payload.email)) {
      throw new Error('HP sudah di layar kode tetapi job tidak punya email. Batalkan, mulai job baru dari beranda');
    }
    const norma = await siapkanEmail(job);

    if (tujuan.layar === 'kode') {
      const nyata = emailDariLayar(tujuan.nodes);
      if (nyata && nyata !== norma.email.toLowerCase()) {
        throw new Error(`layar kode menunjuk ${nyata}, bukan ${norma.email}. Hentikan supaya kode tidak tertukar`);
      }
      await step(d, 5, TOTAL, 'lompat-kode', `sudah di layar kode (${nyata || 'email tak terbaca'}), lewati isi email`);
    } else {
      await step(d, 3, TOTAL, 'form-email', 'kolom "Alamat email" terlihat');
      if (norma.baru) {
        orchestra.reportStep(job.id, 3, TOTAL, 'inbox-tmailor', `alamat tmailor dibuat: ${norma.email}`);
      }
      if (norma.dirapikan) {
        orchestra.reportStep(job.id, 4, TOTAL, 'email-spasi', `spasi dibuang: "${norma.asli}" → "${norma.email}"`);
      }
      await step(d, 4, TOTAL, 'isi-email', `ketik ${norma.email} lalu baca ulang kolom`);
      await tapInput(d, RE.emailForm);
      await ketikEmail(d, norma.email);

      if (!go) {
        await step(d, 4, TOTAL, 'nav-ok', `NAV-ONLY: "${norma.email}" terisi & terbaca ulang, tanpa kirim kode`);
        orchestra.finishJob(job.id, true, `nav-only OK: email "${norma.email}" terisi, belum submit`);
        await pulangRoom();
        console.log('HASIL: nav-ok, jalur dan isi email terbukti, tanpa kirim kode');
        return;
      }

      await step(d, 5, TOTAL, 'kirim-email', 'tekan Lanjutkan, tunggu layar "Masukkan kode"');
      await tutupKeyboard(d);
      await tapText(d, RE.lanjut, 'Lanjutkan');
      await tungguKode(d, norma.email);
    }

    const temp = norma.client ? { client: norma.client, email: norma.email, dipakai: new Set() } : null;
    await step(d, 6, TOTAL, 'tunggu-otp', temp
      ? `menunggu kode di inbox tmailor ${norma.email} (cadangan: panel, maks 5 menit)`
      : 'menunggu kode dari panel (tempel di kartu job, maks 5 menit)');
    let hasil = null;
    let sejakOtp = Date.now();
    for (let coba = 1; coba <= 2 && !hasil; coba++) {
      const otp = await tungguOtp(d, job, temp, sejakOtp);
      await step(d, 7, TOTAL, 'isi-otp', `ketik kode (${otp.sumber}, percobaan ${coba}/2)`);
      await isiKode(d, otp.kode);
      const r = await tungguLewatKode(d);
      if (r.lewat) { hasil = r; break; }
      // Kode lama sudah dipakai. Kosongkan supaya sopir tidak mengulang kode yang sama.
      orchestra.appendOtp(job.id, '');
      sejakOtp = Date.now();
      orchestra.reportStep(job.id, 7, TOTAL, 'kode-ditolak', 'kode tidak diterima. Minta kode baru dari panel. Layar: ' + layar(r.nodes).slice(0, 120));
    }
    if (!hasil) throw new Error('kode ditolak dua kali. Berhenti, jangan menebak kode');

    const berikut = layar(hasil.nodes);
    orchestra.reportStep(job.id, 7, TOTAL, 'kode-diterima', 'layar berikut: ' + berikut.slice(0, 160));
    orchestra.finishJob(job.id, true, `kode diterima, berhenti di batas sopir. Layar berikut: ${berikut}`);
    await pulangRoom();
    console.log('HASIL: done. Kode diterima. Layar berikut:', berikut);
  } catch (e) {
    const msg = String(e.message || e).slice(0, 200);
    orchestra.reportStep(job.id, -1, TOTAL, 'gagal', msg);
    orchestra.finishJob(job.id, false, msg);
    await pulangRoom();
    console.log('HASIL: gagal:', msg);
    process.exit(2);
  }
}

if (require.main === module) main();

module.exports = { normalizeEmail, deteksiHambatan, emailDariLayar, bacaOtpTmailor, tempelInboxTmailor, komponenFokus, bukaTikTok, pilihTombolIzin, tutupDialogIzin, parseIpHp, ipHpSekarang };
