// Jendela tmailor TERLIHAT untuk pemantauan operator (jalur scraping/web,
// bukan jalur API). Membuka homepage, menampilkan alamat aktif, lalu diam
// terbuka sampai proses dimatikan. Jangan tutup browsernya.
const { TmailorWebClient } = require('./lib/mail-worker/tmailor-web');

(async () => {
  const c = new TmailorWebClient({ headless: false, timeoutMs: 60000 });
  const page = await c._ensurePage();
  const box = await c.createInbox().catch(() => null);
  console.log('TMAILOR-TERBUKA alamat=' + ((box && box.email) || '(belum terbaca)'));
  await page.screenshot({ path: 'sessions/tmailor-pantau.png' }).catch(() => {});
  console.log('TMAILOR-TERBUKA siap-dipantau (jangan tutup jendela browser)');
  setInterval(() => {}, 60000); // diam terbuka
})().catch((e) => { console.error('TMAILOR-GAGAL:', e.message); process.exit(1); });
