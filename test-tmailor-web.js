'use strict';
// Probe jalur web tmailor tanpa menyentuh server: buka halaman, buat alamat,
// lalu (opsional) tunggu pesan masuk dan cetak hasil tangkapan jaringannya.
//
//   node test-tmailor-web.js            -> alamat saja
//   node test-tmailor-web.js 120        -> tunggu 120 detik, kirim email ke alamat itu
//   TMAILOR_WEB_HEADFUL=1 node test-tmailor-web.js 120   -> browser terlihat
//
// Kalau pesan masuk tapi OTP tidak terdeteksi, keluaran "endpoint terekam" dan
// "pesan tertangkap" menunjukkan bentuk data yang dikirim halaman, sehingga
// pembacaan bisa disesuaikan tanpa menebak.
require('dotenv').config();
const { TmailorWebClient } = require('./lib/mail-worker/tmailor-web');

(async () => {
  const tungguDetik = Number(process.argv[2] || 0);
  const client = new TmailorWebClient();
  try {
    // Di mode headed, tantangan verifikasi diselesaikan manusia di jendela
    // browser: tunggu sampai hilang lalu coba lagi, tanpa menutup sesi.
    let box = null;
    const batasVerifikasi = Date.now() + 240000;
    for (;;) {
      try {
        box = await client.createInbox();
        break;
      } catch (e) {
        const verifikasi = /verifikasi manusia/.test(String((e && e.message) || ''));
        if (verifikasi && process.env.TMAILOR_WEB_HEADFUL === '1' && Date.now() < batasVerifikasi) {
          console.log('VERIFIKASI: selesaikan tantangan di jendela browser yang terbuka, skrip mencoba lagi tiap 8 detik...');
          await new Promise((r) => setTimeout(r, 8000));
          continue;
        }
        throw e;
      }
    }
    console.log('alamat:', box.email);
    if (tungguDetik > 0) {
      console.log(`menunggu pesan sampai ${tungguDetik} detik — kirim email ke ${box.email} sekarang...`);
      const otp = await client.waitForOtp(box.email, tungguDetik / 60, 3000);
      console.log('otp:', otp ? JSON.stringify({ code: otp.code, subject: otp.message && otp.message.subject }) : 'tidak ada');
    }
    const d = await client.debug();
    console.log('baris terbaca:', JSON.stringify(d.rows || []));
    console.log('panel:', JSON.stringify(String(d.panel || '').slice(0, 200)));
  } finally {
    await client.close();
  }
})().catch((e) => {
  console.error('GAGAL:', (e && e.message) || e);
  process.exit(1);
});
