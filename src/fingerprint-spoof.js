'use strict';
// FINGERPRINT SPOOF (opsi 2) — paritas ala AdsPower pada stack sendiri.
// Menutup permukaan fingerprint yang belum ditangani patchright:
//   canvas 2D + WebGL image, AudioContext, ClientRects, hardware, vendor WebGL.
// Prinsip: konfig DETERMINISTIK per akun (seed dari account.id + email), ditetapkan
// sekali lalu dipakai selamanya (konsistensi > keacakan). Noise yang dihasilkan
// stabil antar sesi, dan berbeda antar akun, sehingga akun tidak bisa ditautkan
// lewat hash canvas/audio yang identik.
//
// Ini BUKAN pengganti patchright: lapisan otomasi (webdriver, runtime CDP) tetap
// milik engine. Jangan menambahkan patch webdriver di sini (aturan patchright).
//
// Font enumeration sengaja belum di-spoof (lihat docs/skenario-fingerprint-paritas.md).

// PRNG deterministik (mulberry32) — versi Node dan versi halaman harus identik.
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 5381;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  return h >>> 0;
}

// Pool pasangan hardware. deviceMemory memang dibatasi Chrome maksimal 8.
const HWC_POOL = [4, 6, 8, 12, 16];
const DMEM_POOL = [4, 8];

// Pool daftar kamera/mikrofon fiktif (MediaDevicesMask — paritas AdsPower
// MediaDevicesMask). Tiap akun dapat satu kombinasi konsisten selamanya,
// supaya daftar perangkat tidak identik antar akun (sinyal clustering).
const CAMERA_POOL = [
  'Logitech, Inc. Webcam C920',
  'HP TrueVision HD Camera',
  'Integrated Webcam',
  'Integrated Camera',
  'Lenovo EasyCamera',
  'Chicony USB2.0 Camera',
  'Sunplus IT Co Full HD webcam',
  'Acer Crystal Eye Webcam',
];
const MIC_POOL = [
  'Microphone (Realtek(R) Audio)',
  'Microphone (Intel Smart Sound Technology)',
  'Microphone (NVIDIA High Definition Audio)',
  'Mikrofon (Conexant SmartAudio HD)',
  'Microphone (2- USB Audio Device)',
];
const SPEAKER_POOL = [
  'Speakers (Realtek(R) Audio)',
  'Headphones (Intel Smart Sound Technology)',
  'Speakers (NVIDIA High Definition Audio)',
  'Headset Earphone (Conexant SmartAudio HD)',
];

// Pasangan WebGL realistis per platform. Format Windows memakai bentuk ANGLE yang
// benar-benar dilaporkan Chrome; Mac selalu "Apple GPU"; Android sesuai GPU umum.
const WEBGL_POOL = {
  win: [
    { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00003EA0) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon(TM) Graphics (0x0000164E) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 (0x00001F82) Direct3D11 vs_5_0 ps_5_0, D3D11)' },
  ],
  mac: [{ vendor: 'Apple Inc.', renderer: 'Apple GPU' }],
  linux: [
    { vendor: 'Mesa/X.org', renderer: 'llvmpipe (LLVM 15.0.7, 256 bits)' },
    { vendor: 'Intel Open Source Technology Center', renderer: 'Mesa DRI. Intel(R) UHD Graphics 620 (Kaby Lake GT2)' },
  ],
  android: [
    { vendor: 'Qualcomm', renderer: 'Adreno (TM) 730' },
    { vendor: 'Qualcomm', renderer: 'Adreno (TM) 660' },
    { vendor: 'ARM', renderer: 'Mali-G710' },
  ],
};

function platformKeyFromUA(ua) {
  const u = String(ua || '');
  if (/Android/i.test(u)) return 'android';
  if (/Macintosh/i.test(u)) return 'mac';
  if (/Linux/i.test(u)) return 'linux';
  return 'win';
}

function pick(list, rnd) {
  return list[Math.floor(rnd() * list.length) % list.length];
}

// Konfig deterministik untuk sebuah akun. account minimal: { id, name/email, user_agent }.
function spoofConfigFor(account) {
  const id = Number(account && account.id) || 0;
  const identity = `${id}|${(account && account.name) || ''}|${(account && account.email) || ''}`;
  const rnd = mulberry32(hashString(identity));
  const ua = String((account && account.user_agent) || '');
  const key = platformKeyFromUA(ua);
  return {
    v: 1,
    hardwareConcurrency: pick(HWC_POOL, rnd),
    deviceMemory: pick(DMEM_POOL, rnd),
    webgl: pick(WEBGL_POOL[key], rnd),
    canvasSeed: Math.floor(rnd() * 0xffffffff) >>> 0,
    audioSeed: Math.floor(rnd() * 0xffffffff) >>> 0,
    rectSeed: Math.floor(rnd() * 0xffffffff) >>> 0,
    // MediaDevicesMask: kamera + mic + speaker konsisten per akun.
    camera: pick(CAMERA_POOL, rnd),
    microphone: pick(MIC_POOL, rnd),
    speaker: pick(SPEAKER_POOL, rnd),
    // Font subset mask: tentukan font mana yang "disembunyikan" (deterministik,
    // 6-12 dari 60) — hash enumerasi font beda antar akun, render tetap normal.
    fontMaskSeed: Math.floor(rnd() * 0xffffffff) >>> 0,
    // Battery mask: level/charging deterministik per akun (semua akun jangan
    // share state baterai mesin farm yang sama — sinyal clustering).
    battery: {
      level: Math.round((0.35 + rnd() * 0.6) * 100) / 100, // 0.35-0.95
      charging: rnd() < 0.5,
      // dischargeTime/chargeTime realistis (jam), untuk property non-informatif
      timeSpread: 3600 + Math.floor(rnd() * 7200),
    },
    // NetworkInformation mask: profil jaringan konsisten per akun (paritas
    // AdsPower NetworkInformation). effectiveType tetap '4g' — value eksotis
    // justru mencurigakan; yang dibedakan adalah downlink/rtt/saveData.
    network: {
      effectiveType: '4g',
      downlink: [1.5, 2.5, 4, 6, 8, 10][Math.floor(rnd() * 6)],
      rtt: [50, 50, 70, 100, 100, 150][Math.floor(rnd() * 6)],
      saveData: false,
    },
  };
}

// Jalur lama (creator IG/TikTok/FB) hanya punya fp, bukan account row:
// seed diturunkan dari UA + viewport supaya tetap stabil per fingerprint.
// UA ikut diteruskan supaya pool WebGL/platform sesuai (Android → Adreno/Mali,
// bukan GPU desktop Intel/NVIDIA — bug audit-stealth-live 2026-11-11).
function spoofFromFp(fp) {
  fp = fp || {};
  return spoofConfigFor({ id: 0, name: `${fp.userAgent || ''}|${fp.viewport || ''}`, user_agent: fp.userAgent || '' });
}

// ==== INIT SCRIPT HALAMAN ====
// Default: SKRIP LENGKAP KECUALI AUDIO (paritas AdsPower, dibedah CDP 2026-10-08:
// AdsPower membiarkan audio ASLI karena wrapper getChannelData tertangkap detektor
// GLITCH creepjs; tanpa patch audio, creepjs 0% stealth, hash sama dgn AdsPower).
// includeAudio=true memakai perilaku lama (noise audio) bila dibutuhkan jalur khusus.
// includeHardwareWebgl=false hanya utk stealth.js jalur lama: hardware + vendor
// WebGL sudah dioverride INIT_SCRIPT utamanya, jadi cukup canvas/audio/rects di sini.
const SPOOF_SCRIPT = `
(() => {
  const cfg = __SPOOF_CFG__;
  const makeNative = (fn, name) => {
    try {
      Object.defineProperty(fn, 'name', { value: name, configurable: true });
      fn.toString = () => 'function ' + name + '() { [native code] }';
    } catch (e) {}
    return fn;
  };
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    let h = 5381;
    s = String(s || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h >>> 0;
  }

  // 1) hardware
  try { Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => cfg.hardwareConcurrency, configurable: true }); } catch (e) {}
  try { Object.defineProperty(navigator, 'deviceMemory', { get: () => cfg.deviceMemory, configurable: true }); } catch (e) {}

  // 2) WebGL vendor/renderer (UNMASKED)
  try {
    const VENDOR = cfg.webgl.vendor;
    const RENDERER = cfg.webgl.renderer;
    const hookGetParameter = (proto) => {
      const orig = proto.getParameter;
      proto.getParameter = makeNative(function (param) {
        try {
          if (param === 37445) return VENDOR;
          if (param === 37446) return RENDERER;
        } catch (e) {}
        return orig.call(this, param);
      }, 'getParameter');
    };
    if (window.WebGLRenderingContext) hookGetParameter(WebGLRenderingContext.prototype);
    if (window.WebGL2RenderingContext) hookGetParameter(WebGL2RenderingContext.prototype);
  } catch (e) {}

  // 3) canvas: noise LSB channel merah, deterministik dari seed + ukuran canvas.
  // Perubahan +-1 di 6% piksel tak terlihat mata tapi mengubah hash canvas.
  try {
    const noiseImageData = (img, seedKey) => {
      try {
        const rnd = mulberry32((cfg.canvasSeed ^ (seedKey >>> 0)) >>> 0);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          if (rnd() < 0.06) d[i] = d[i] ^ 1;
        }
      } catch (e) {}
      return img;
    };
    const sizeKey = (w, h) => ((w * 3163) ^ (h * 21767)) >>> 0;
    const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = makeNative(function (sx, sy, sw, sh) {
      const img = origGetImageData.call(this, sx, sy, sw, sh);
      return noiseImageData(img, sizeKey(sw, sh));
    }, 'getImageData');

    const copy2dNoised = (canvas) => {
      const ctx = canvas.getContext('2d');
      if (!ctx || canvas.width < 1 || canvas.height < 1) return null;
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d').putImageData(img, 0, 0);
      return copy;
    };
    const glNoisedCopy = (canvas, glCtx) => {
      const w = canvas.width, h = canvas.height;
      if (w < 1 || h < 1) return null;
      const px = new Uint8Array(w * h * 4);
      glCtx.readPixels(0, 0, w, h, glCtx.RGBA, glCtx.UNSIGNED_BYTE, px);
      const img = noiseImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), sizeKey(w, h));
      const copy = document.createElement('canvas');
      copy.width = w;
      copy.height = h;
      copy.getContext('2d').putImageData(img, 0, 0);
      return copy;
    };
    const routedCanvas = (canvas) => {
      const glCtx = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (glCtx) return glNoisedCopy(canvas, glCtx);
      return copy2dNoised(canvas);
    };

    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = makeNative(function (...args) {
      try {
        const copy = routedCanvas(this);
        if (copy) return origToDataURL.apply(copy, args);
      } catch (e) {}
      return origToDataURL.apply(this, args);
    }, 'toDataURL');

    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = makeNative(function (cb, type, q) {
      try {
        const copy = routedCanvas(this);
        if (copy) return origToBlob.call(copy, cb, type, q);
      } catch (e) {}
      return origToBlob.call(this, cb, type, q);
    }, 'toBlob');
  } catch (e) {}

  // 4) AudioContext: noise kecil deterministik per buffer (cache per buffer+channel
  // supaya nilai hash stabil walau getChannelData dipanggil berulang).
  try {
    const noiseCache = new WeakMap();
    const origGetChannelData = AudioBuffer.prototype.getChannelData;
    AudioBuffer.prototype.getChannelData = makeNative(function (ch) {
      const buf = origGetChannelData.call(this, ch);
      try {
        let perBuf = noiseCache.get(this);
        if (!perBuf) { perBuf = {}; noiseCache.set(this, perBuf); }
        if (!perBuf[ch]) {
          const copy = new Float32Array(buf);
          const rnd = mulberry32((cfg.audioSeed ^ ((this.length | 0) ^ (ch * 9176)) ) >>> 0);
          for (let i = 0; i < copy.length; i += 500) copy[i] += (rnd() - 0.5) * 1e-7;
          perBuf[ch] = copy;
        }
        return perBuf[ch];
      } catch (e) { return buf; }
    }, 'getChannelData');
    const origGetFloatFreq = AnalyserNode.prototype.getFloatFrequencyData;
    AnalyserNode.prototype.getFloatFrequencyData = makeNative(function (arr) {
      origGetFloatFreq.call(this, arr);
      try {
        const rnd = mulberry32((cfg.audioSeed ^ arr.length) >>> 0);
        for (let i = 0; i < arr.length; i++) arr[i] += (rnd() - 0.5) * 0.01;
      } catch (e) {}
      return;
    }, 'getFloatFrequencyData');
  } catch (e) {}

  // 5) ClientRects: offset sub-piksel deterministik (tak mengubah klik, mengubah
  // hash geometri yang dipakai detektor font/plugin).
  try {
    const jitterRect = (r, el) => {
      const cls = el && el.className && el.className.toString ? el.className.toString() : '';
      const rnd = mulberry32((cfg.rectSeed ^ hashStr((el && el.tagName) + '|' + (el && el.id) + '|' + cls)) >>> 0);
      const j = () => (rnd() - 0.5) * 0.0002;
      return new DOMRect(r.x + j(), r.y + j(), r.width + j(), r.height + j());
    };
    const origGBCR = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = makeNative(function () {
      return jitterRect(origGBCR.call(this), this);
    }, 'getBoundingClientRect');
    const origGCRs = Element.prototype.getClientRects;
    Element.prototype.getClientRects = makeNative(function () {
      const list = origGCRs.call(this);
      try {
        const out = [];
        for (const r of list) out.push(jitterRect(r, this));
        out.item = (i) => out[i] || null;
        return out;
      } catch (e) { return list; }
    }, 'getClientRects');
  } catch (e) {}

  // 6) MediaDevicesMask: daftar kamera/mikrofon/speaker fiktif konsisten per
  // akun (paritas AdsPower MediaDevicesMask). enumerateDevices dibaca situs
  // sebagai MediaDeviceInfo; groupId dibuat stabil per pasangan perangkat.
  try {
    if (navigator.mediaDevices) {
    const mkDev = (kind, label, idx) => ({
      deviceId: 'ej0x' + ((cfg.fontMaskSeed ^ (idx * 2654435761)) >>> 0).toString(16).padStart(8, '0'),
      kind: kind,
      label: label,
      groupId: 'gr0' + ((cfg.fontMaskSeed ^ (idx * 40503)) >>> 0).toString(16).slice(0, 7),
      toJSON() { return { deviceId: this.deviceId, kind: this.kind, label: this.label, groupId: this.groupId }; },
    });
    const fakeDevices = [
      mkDev('audioinput', cfg.microphone, 1),
      mkDev('audioinput', cfg.microphone, 2),
      mkDev('audiooutput', cfg.speaker, 3),
      mkDev('audiooutput', cfg.speaker, 4),
      mkDev('videoinput', cfg.camera, 5),
    ];
    navigator.mediaDevices.enumerateDevices = makeNative(async function () {
      return fakeDevices.slice();
    }, 'enumerateDevices');
    }
  } catch (e) {}

  // 7) Font subset mask:sembunyikan subset deterministik font dari hasil
  // document.fonts.check(). Sub set font kecil dari daftar pool font umum;
  // tiap akun menyembunyikan 6-12 font berbeda. Hash enumerasi font jadi
  // beda antar akun, rendering tetap normal (font yang ada tetap ter-render).
  try {
    const FONT_POOL = ['Arial','Calibri','Cambria','Candara','Comic Sans MS','Consolas','Constantia','Corbel','Courier New','Ebrima','Franklin Gothic','Gabriola','Georgia','Impact','Ink Free','Javanese Script','Jokerman','Juice ITC','Kartika','Khmer UI','Lao UI','Leelawadee UI','Lucida Console','Lucida Sans','MS Gothic','MS PGothic','MV Boli','Malgun Gothic','Marlett','Microsoft Himalaya','Microsoft JhengHei','Microsoft New Tai Lue','Microsoft Sans Serif','Microsoft Yi B','MingLiU','Mongolian Baiti','Monotype Corsiva','Myanmar Text','NSimSun','Nirmala UI','Nyala','Palatino Linotype','Papyrus','Perpetua','PMingLiU','Plantagenet Cherokee','Raavi','Rockwell','Segoe Print','Segoe Script','Segoe UI','Segoe UI Emoji','Segoe UI Historic','Shonar Bangla','Sylfaen','SimSun','Symbol','Tahoma','Times New Roman','Traditional Arabic','Trebuchet MS','Tunga','Verdana','Vrinda','Webdings','Wingdings','Yu Gothic'];
    const rndF = mulberry32(cfg.fontMaskSeed >>> 0);
    const hiddenCount = 6 + Math.floor(rndF() * 6); // 6-11 font disembunyikan
    const hidden = new Set();
    let guard = 0;
    while (hidden.size < hiddenCount && guard++ < 50) {
      hidden.add(FONT_POOL[Math.floor(rndF() * FONT_POOL.length)].toLowerCase());
    }
    const origCheck = document.fonts.check.bind(document.fonts);
    document.fonts.check = makeNative(function (font, text) {
      try {
        // Argumen pertama adalah CSS font shorthand ("12px \"Arial\", sans-serif"),
        // bukan nama family polos. Ambil nama family: buang ukuran/gaya dulu.
        // CATATAN: di template literal, \\b adalah backspace, bukan word boundary,
        // jadi dipakai regex tanpa \\b (batas kata via spasi/awalan).
        const fam = String(font || '')
          .replace(/^[\\s]*\\d+(\\.\\d+)?(px|pt|em|rem|%)[\\s]*/, '')
          .replace(/(bold|italic|oblique|normal|small-caps)[\\s]*/gi, '')
          .split(',')[0].replace(/["']/g, '').trim().toLowerCase();
        if (fam && hidden.has(fam)) return false;
      } catch (e) {}
      return origCheck(font, text);
    }, 'check');
  } catch (e) {}

  // 7) Battery API mask: navigator.getBattery() → battery manager fiktif.
  // Semua akun farm ada di PC/laptop yang sama → laporan baterai NYATA identik.
  // Ini sinyal clustering murah: cukup block getBattery() → promise rejected
  // (tidak tersedia). Cara AdsPower: battery manager dengan nilai deterministik.
  try {
    const _bat = cfg.battery || { level: 0.8, charging: false, timeSpread: 5000 };
    const _ts = _bat.timeSpread || 5000;
    const _mkBat = () => ({
      charging: _bat.charging,
      chargingTime: _bat.charging ? _ts : Infinity,
      dischargingTime: _bat.charging ? Infinity : _ts,
      level: _bat.level,
      addEventListener: makeNative(function () {}, 'addEventListener'),
      removeEventListener: makeNative(function () {}, 'removeEventListener'),
    });
    const _batMgr = _mkBat();
    Object.defineProperty(_batMgr, 'onchargingchange',    { get: () => null, set: () => {}, configurable: true });
    Object.defineProperty(_batMgr, 'onchargingtimechange',{ get: () => null, set: () => {}, configurable: true });
    Object.defineProperty(_batMgr, 'ondischargingtimechange',{get:()=> null, set: () => {}, configurable: true });
    Object.defineProperty(_batMgr, 'onlevelchange',       { get: () => null, set: () => {}, configurable: true });
    Object.defineProperty(navigator, 'getBattery', {
      value: makeNative(function () { return Promise.resolve(_mkBat()); }, 'getBattery'),
      configurable: true, writable: true,
    });
  } catch (e) {}

  // 8) NetworkInformation API mask: navigator.connection.
  // effectiveType tetap '4g' (nilai umum, tidak mencurigakan); yang divariasikan
  // adalah downlink/rtt/saveData. Konsisten per akun, berbeda antar akun.
  try {
    const _net = cfg.network || { effectiveType: '4g', downlink: 4, rtt: 100, saveData: false };
    const _mkNet = () => {
      const o = {
        effectiveType: _net.effectiveType,
        downlink: _net.downlink,
        rtt: _net.rtt,
        saveData: _net.saveData,
        type: 'unknown',
        onchange: null,
        addEventListener: makeNative(function () {}, 'addEventListener'),
        removeEventListener: makeNative(function () {}, 'removeEventListener'),
      };
      Object.defineProperty(o, 'onchange', { get: () => null, set: () => {}, configurable: true });
      return o;
    };
    const _netInfo = _mkNet();
    Object.defineProperty(navigator, 'connection', { value: _netInfo, configurable: true, writable: true });
    // Sinkronkan: bila connection diakses lagi (fresh ref), kembalikan obj sama
    Object.defineProperty(navigator, 'mozConnection',  { value: _netInfo, configurable: true, writable: true });
    Object.defineProperty(navigator, 'webkitConnection',{ value: _netInfo, configurable: true, writable: true });
  } catch (e) {}

  // 9) Surface JS kecil: doNotTrack, pdfViewerEnabled, deviceMemory (sisa),
  // performance.memory, oscpu, speechSynthesis. Nilai generik yang tidak
  // mencurigakan — cukup konsisten agar tidak jadi sinyal clustering.
  try {
    try { Object.defineProperty(navigator, 'doNotTrack', { get: () => '1', configurable: true }); } catch (e) {}
    try { Object.defineProperty(navigator, 'pdfViewerEnabled', { get: () => true, configurable: true }); } catch (e) {}
    try {
      if (!navigator.deviceMemory) { // bila belum di-patch hardwareConcurrency
        Object.defineProperty(navigator, 'deviceMemory', { get: () => cfg.deviceMemory || 4, configurable: true });
      }
    } catch (e) {}
    try {
      if (!navigator.oscpu) {
        const pf = navigator.platform || '';
        Object.defineProperty(navigator, 'oscpu', { get: () => pf, configurable: true });
      }
    } catch (e) {}
    try {
      if (!navigator.pdfViewerEnabled) {
        Object.defineProperty(document, 'pdfViewerEnabled', { get: () => true, configurable: true });
      }
    } catch (e) {}
    // performance.memory tidak ada di semua engine (Chrome-only) — hide jika ada
    try {
      if (performance.memory) {
        Object.defineProperty(performance, 'memory', { value: undefined, writable: true, configurable: true });
      }
    } catch (e) {}
    // speechSynthesis — bila ada, biarkan (biasanya tidak terdetek rutin).
    // Satu yang jelas-jelas berbeda di headless: Notification.permission default.
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        // simulate deny yang lebih natural (orang yang tidak pernah ijinkan notif)
        Object.defineProperty(Notification, 'permission', { value: 'denied', configurable: true });
      }
    } catch (e) {}
  } catch (e) {}

})();`;

function initScript(cfg, opts = {}) {
  let script = SPOOF_SCRIPT;
  if (opts.includeHardwareWebgl === false) {
    // Buang blok hardware + WebGL: INIT_SCRIPT stealth.js jalur lama sudah menangani.
    script = script
      .replace(/ {2}\/\/ 1\) hardware[\s\S]*?\/\/ 2\) WebGL/, '  // 2) WebGL')
      .replace(/ {2}\/\/ 2\) WebGL[\s\S]*?} catch \(e\) \{\}\n\n  \/\/ 3\) canvas/, '  // 3) canvas');
  }
  if (opts.includeAudio !== true) {
    // Buang blok audio (default): wrapper getChannelData tertangkap detektor
    // GLITCH creepjs; audio asli = paritas AdsPower = 0% stealth.
    script = script.replace(/ {2}\/\/ 4\) AudioContext[\s\S]*?\/\/ 5\) ClientRects/, '  // 5) ClientRects');
  }
  return script.replace('__SPOOF_CFG__', JSON.stringify(cfg));
}

module.exports = { spoofConfigFor, spoofFromFp, initScript, HWC_POOL, DMEM_POOL, WEBGL_POOL, CAMERA_POOL, MIC_POOL, SPEAKER_POOL };
