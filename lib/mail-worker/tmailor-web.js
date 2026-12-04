'use strict';
// Jalur WEB tmailor: memakai halaman tmailor.com seperti operator memakainya.
// Dipakai saat API key belum bisa dipakai (plan Free menolak IP mesin dengan
// IpNotAllowed) atau saat IP keluar sering berubah dan allowlist tidak sempat
// diperbarui. Kontraknya sama dengan TmailorClient supaya sopir tidak perlu tahu
// jalur mana yang aktif: createInbox, listMessages, getMessage, waitForOtp.
//
// Kenapa browser, bukan HTTP biasa: alamat dibuat lewat /api/webapp-listinbox
// yang menolak body kosong, dan pesan masuk dikirim lewat WebSocket
// (`new WebSocket(...)` di home-page.min), bukan endpoint yang bisa dipanggil.
// Browser sungguhan sudah memegang sesi/tokennya, jadi halaman yang bekerja dan
// kita membaca hasil render-nya.
//
// Pembacaan memakai id yang memang ada di halaman (bukan kelas gaya Tailwind
// yang paling mudah berubah): #inboxs untuk daftar pesan, li.template sebagai
// baris contoh yang harus dilewati, #inboxsDetail untuk isi pesan yang dibuka.
const { extractOtp } = require('./otp');

const BASE = () => String(process.env.TMAILOR_WEB_URL || 'https://tmailor.com/');

// Iklan hanya menambah puluhan request dan waktu tunggu. Pola dibatasi ke domain
// iklan saja: route `**/*` menutupi jalur suntik init script browser, jadi
// halaman bisa kehilangan perilaku aslinya.
const IKLAN = /googlesyndication|doubleclick|adtrafficquality|googleadservices|pagead2|fundingchoicesmessages|google-analytics|googletagmanager/i;

class TmailorWebClient {
  constructor(opts) {
    opts = opts || {};
    this.timeoutMs = Number(opts.timeoutMs || 45000);
    this.headless = opts.headless === undefined ? process.env.TMAILOR_WEB_HEADFUL !== '1' : !!opts.headless;
    this.supportsApi = false; // tidak ada _client()/_boxes seperti jalur API
    this._ctx = null;
    this._page = null;
    this._email = '';
  }

  get configured() { return true; }

  // Profil browser disimpan di disk supaya cookie hasil verifikasi manusia yang
  // pernah diselesaikan operator tetap terpakai di run berikutnya.
  _dir() {
    const path = require('path');
    return String(process.env.TMAILOR_WEB_PROFILE || path.join(__dirname, '..', '..', 'sessions', 'tmailor-web'));
  }

  async _luncurkan(headless) {
    const { chromium } = require('patchright');
    const fs = require('fs');
    const dir = this._dir();
    fs.mkdirSync(dir, { recursive: true });
    this._ctx = await chromium.launchPersistentContext(dir, {
      headless,
      viewport: { width: 1280, height: 900 },
      locale: 'en-US',
      timezoneId: 'Asia/Jakarta',
      args: ['--no-first-run', '--no-default-browser-check', '--no-sandbox', '--disable-dev-shm-usage'],
    });
    await this._ctx.route(IKLAN, (route) => route.abort());
  }

  async _tutup() {
    if (this._ctx) await this._ctx.close().catch(() => {});
    this._ctx = null;
    this._page = null;
  }

  async _halamanBaru() {
    const ctx = this._ctx;
    const terbuka = ctx.pages().filter((p) => !p.isClosed());
    const page = terbuka[0] || (await ctx.newPage());
    await page.goto(BASE(), { waitUntil: 'domcontentloaded', timeout: this.timeoutMs });
    const adaAlamat = async () => page
      .waitForFunction(() => [...document.querySelectorAll('input')].some((i) => /@/.test(i.value || '')), { timeout: this.timeoutMs })
      .then(() => true)
      .catch(() => false);
    // Sehabis challenge lolos halaman kadang butuh satu reload agar kotak alamat tampil.
    if (!(await adaAlamat())) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: this.timeoutMs }).catch(() => {});
      await adaAlamat();
    }
    return page;
  }

  // true bila halaman menantang verifikasi manusia (bukan halaman inbox).
  // Hanya widget yang TERLIHAT yang dihitung: tmailor menanam reCAPTCHA
  // tak-terlihat (skor latar) di halaman normal, itu bukan tantangan.
  async _tantangan(page) {
    return page
      .evaluate(() => {
        const terlihat = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const teks = (document.body && document.body.innerText) || '';
        const robot = /verify that you are not a robot|verify you are human|not a robot/i.test(teks);
        const widget = [...document.querySelectorAll(
          'iframe[src*="turnstile"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], .cf-turnstile'
        )].some(terlihat);
        return robot || widget;
      })
      .catch(() => false);
  }

  _pesanVerifikasi() {
    return (
      `tmailor meminta verifikasi manusia (${this.headless ? 'headless' : 'headed'}). ` +
      `Jalankan sekali dengan TMAILOR_WEB_HEADFUL=1 lalu selesaikan verifikasinya; sesinya disimpan di ${this._dir()} dan dipakai ulang run berikutnya.`
    );
  }

  // Jalur headless yang ditantang dialihkan otomatis ke jendela terlihat:
  // operator menyelesaikan captcha sekali, cookie lolos tersimpan di profil,
  // lalu sesi kembali headless. Tanpa ini setiap run headless mati di sini.
  async _lewatVerifikasi() {
    await this._tutup();
    await this._luncurkan(false);
    let page = await this._halamanBaru();
    this._page = page;
    console.log('[tmailor-web] tmailor meminta verifikasi manusia — selesaikan di jendela browser yang terbuka, bot menunggu...');
    const tunggu = Number(process.env.TMAILOR_WEB_VERIFY_WAIT || 240) * 1000;
    const mulai = Date.now();
    // Polling lembut: managed challenge butuh waktu tanpa reload. Reload tiap
    // 5 detik justru me-reset tantangannya, jadi cek tiap 10 detik dan reload
    // hanya tiap ~60 detik.
    let lolos = !(await this._tantangan(page));
    let cek = 0;
    while (!lolos && Date.now() - mulai < tunggu) {
      await new Promise((r) => setTimeout(r, 10000));
      cek += 1;
      if (cek % 6 === 0) {
        await page.goto(BASE(), { waitUntil: 'domcontentloaded', timeout: this.timeoutMs }).catch(() => {});
      }
      lolos = !(await this._tantangan(page));
    }
    if (!lolos) {
      await this._tutup();
      throw new Error('verifikasi manusia tmailor tidak diselesaikan (batas tunggu habis).');
    }
    // Tetap di sesi terlihat: sesi headless ditantang lagi walau cookie sudah
    // lolos, jadi jendela ini dipakai sampai proses selesai. Jangan ditutup.
    console.log('[tmailor-web] verifikasi lolos — lanjut di jendela ini (jangan ditutup).');
  }

  async _ensurePage() {
    if (this._page && !this._page.isClosed()) return this._page;
    if (!this._ctx) await this._luncurkan(this.headless);
    const page = await this._halamanBaru();
    // Dicatat dulu: percobaan berikutnya memakai ulang konteks dan halaman yang
    // sama, bukan meluncurkan profil yang masih terkunci oleh diri sendiri.
    this._page = page;
    if (await this._tantangan(page)) {
      if (this.headless) {
        await this._lewatVerifikasi();
        return this._page;
      }
      throw new Error(this._pesanVerifikasi());
    }
    return page;
  }


  // Alamat dibaca dari input readonly, bukan dari teks bebas: paragraf promosi
  // halaman juga memuat contoh alamat email.
  async _alamat(page) {
    const v = await page.evaluate(() => {
      const i = [...document.querySelectorAll('input')].find((x) => /@/.test(x.value || ''));
      return i ? i.value : '';
    });
    return String(v || '').trim().toLowerCase();
  }

  async _tungguAlamatBaru(page, lama) {
    await page
      .waitForFunction((l) => {
        const i = [...document.querySelectorAll('input')].find((x) => /@/.test(x.value || ''));
        return !!i && String(i.value).trim().toLowerCase() !== l;
      }, lama, { timeout: this.timeoutMs })
      .catch(() => {});
    return this._alamat(page);
  }

  async createInbox() {
    const page = await this._ensurePage();
    let email = await this._alamat(page);
    if (!email) {
      console.log('[tmailor-web] diagnosis:', JSON.stringify(await this.debug()));
      throw new Error('alamat temp-mail tmailor tidak muncul di halaman (cek koneksi atau ubah TMAILOR_WEB_URL)');
    }
    // MINTA ALAMAT BARU SETIAP createInbox: tiap job sopir = proses node baru,
    // jadi this._email kosong padahal halaman masih memegang alamat job
    // sebelumnya. Tanpa ini dua job beruntun dapat alamat yang sama persis dan
    // TikTok menolak "sudah terdaftar". Baris berikut mengganti alamat aktif
    // saat createInbox dipanggil (bukan saat waitForOtp), dan yang baru
    // diingat supaya waitForOtp tahu kapan halaman berpindah alamat.
    await page.getByRole('button', { name: /random address/i }).first().click({ timeout: this.timeoutMs }).catch(() => {});
    email = await this._tungguAlamatBaru(page, email);
    if (!email) throw new Error('alamat temp-mail tmailor tidak terbaca setelah minta alamat baru');
    this._email = email;
    return { email, id: email };
  }

  // Baris pesan di #inboxs. li.template adalah contoh tersembunyi untuk kloning,
  // bukan pesan sungguhan.
  async _baris(page) {
    return page.evaluate(() => {
      const ul = document.querySelector('#inboxs');
      if (!ul) return [];
      const q = (li, sel) => {
        const el = li.querySelector(sel);
        return el ? String(el.innerText || '').trim() : '';
      };
      return [...ul.querySelectorAll('li')]
        .filter((li) => !li.classList.contains('template'))
        .map((li, i) => ({
          id: li.getAttribute('data-id') || li.getAttribute('data-token') || String(i),
          sender: q(li, '.temp-sender'),
          subject: q(li, '.temp-subject'),
          time: q(li, '.temp-time'),
        }));
    });
  }

  async listMessages(email) {
    const page = this._page;
    if (!page || page.isClosed()) return [];
    return this._baris(page).catch(() => []);
  }

  // Membuka satu pesan lalu membaca teks panelnya. Kode OTP diambil dari panel
  // ini saja: teks halaman lain memuat angka promosi yang bisa salah dibaca
  // sebagai kode oleh pola longgar di extractOtp.
  async getMessage(id) {
    const page = this._page;
    if (!page || page.isClosed()) return {};
    const info = await page
      .evaluate((k) => {
        const ul = document.querySelector('#inboxs');
        if (!ul) return null;
        const rows = [...ul.querySelectorAll('li')].filter((li) => !li.classList.contains('template'));
        const i = rows.findIndex((li, n) => (li.getAttribute('data-id') || li.getAttribute('data-token') || String(n)) === String(k));
        if (i < 0) return null;
        const li = rows[i];
        const q = (sel) => {
          const el = li.querySelector(sel);
          return el ? String(el.innerText || '').trim() : '';
        };
        return { i, subject: q('.temp-subject'), sender: q('.temp-sender') };
      }, id)
      .catch(() => null);
    if (!info) return {};

    await page.locator('#inboxs li:not(.template)').nth(info.i).click({ timeout: this.timeoutMs }).catch(() => {});
    // Panel isi pesan diisi setelah klik (isi HTML email kadang di iframe),
    // jadi tunggu sebentar lalu baca panel utama dan semua frame anak.
    await page.waitForTimeout(1200);
    const panel = await page
      .evaluate(() => {
        const el = document.querySelector('#inboxsDetail');
        return el ? String(el.innerText || '').trim() : '';
      })
      .catch(() => '');
    let isiFrame = '';
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      try {
        const t = await f.evaluate(() => (document.body ? document.body.innerText : ''));
        if (t && t.trim()) isiFrame += '\n' + t.trim();
      } catch (e) { /* frame iklan/lintas asal: abaikan */ }
    }
    return {
      id: String(id),
      subject: info.subject,
      from: info.sender,
      text: [panel, isiFrame].filter(Boolean).join('\n').trim(),
    };
  }

  // Sama seperti TmailorClient: kode OTP atau null kalau waktu habis. Pesan yang
  // sudah dibaca tidak diulang supaya kode lama tidak dipakai untuk job baru.
  async waitForOtp(email, timeoutMin, intervalMs) {
    const batas = Date.now() + (Number(timeoutMin) || 5) * 60000;
    const jeda = Number(intervalMs) || 5000;
    const sudah = new Set();
    let putaran = 0;
    while (Date.now() < batas) {
      putaran += 1;
      // Pesan datang lewat WebSocket, tapi tombol Refresh dipakai tiap beberapa
      // putaran sebagai jaring pengaman kalau koneksi realtime terputus.
      if (putaran % 6 === 0) {
        await this._page?.click('#refresh-inboxs', { timeout: 5000 }).catch(() => {});
        // tmailor kadang memutar alamat sendiri; kalau halaman sudah menunjukkan
        // alamat lain, menunggu di sini sia-sia — laporkan agar pemanggil tahu.
        if (this._page && !this._page.isClosed() && email) {
          const kini = await this._alamat(this._page).catch(() => '');
          if (kini && kini.toLowerCase() !== String(email).toLowerCase()) {
            console.log(`[tmailor-web] alamat berubah sendiri: menunggu ${email}, halaman menunjukkan ${kini}`);
          }
        }
      }
      const daftar = await this.listMessages(email).catch(() => []);
      for (const m of daftar) {
        if (!m.id || sudah.has(m.id)) continue;
        sudah.add(m.id);
        const isi = await this.getMessage(m.id).catch(() => ({}));
        const f = extractOtp(isi.text || '', '', isi.subject || '');
        if (f.code || f.verifyUrl) return { code: f.code || '', verifyUrl: f.verifyUrl, message: isi };
      }
      await new Promise((r) => setTimeout(r, jeda));
    }
    return null;
  }

  // Bahan diagnosis saat tampilan tmailor berubah: alamat aktif, baris yang
  // terbaca, dan teks panel. Dipakai test-tmailor-web.js.
  async debug() {
    const page = this._page;
    if (!page || page.isClosed()) return { email: this._email, rows: [], panel: '' };
    const rows = await this._baris(page).catch(() => []);
    const panel = await page
      .evaluate(() => {
        const el = document.querySelector('#inboxsDetail');
        return el ? String(el.innerText || '').slice(0, 400) : '';
      })
      .catch(() => '');
    return { email: this._email, rows, panel };
  }

  async close() {
    await this._tutup();
  }
}

module.exports = { TmailorWebClient };
