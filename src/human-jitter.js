'use strict';
// HUMAN JITTER LAYER — humanisasi eksekusi untuk semua jalur automation.
// Paritas konsep "input natural" ala AdsPower (biz-napi): deteksi perilaku
// platform membaca timing/gerakan, bukan hanya fingerprint. Layer ini
// menyediakan util delay/typing/scroll/mouse yang distribusinya natural.
//
// Prinsip: JANGAN pernah pakai delay konstan di jalur automation — selalu
// lewat util ini. Distribusi log-normal + plateau = pola manusia (kebanyakan
// cepat, kadang berhenti lama), bukan uniform random polos.
//
// Penggunaan:
//   const jitter = require('./human-jitter');
//   await jitter.pause(page);            // jeda "membaca" sebelum aksi
//   await jitter.moveTo(page, el);       // mouse dengan kurva + overshoot
//   await jitter.type(page, sel, text);  // ketik dengan ritme manusia
//   await jitter.scroll(page, 'down');   // scroll dengan momentum

// ---- Distribusi ----

// Log-normal approx: kebanyakan cepat, ekor panjang sesekali. Clamp ke [min,max].
function humanDelayMs({ min = 300, max = 8000, plateau = 3000 } = {}) {
  const u = Math.random();
  // Inverse CDF kasar: eksponensial dengan plateau.
  const exp = -Math.log(1 - u * 0.999) * 900; // median ~620ms
  let v = min + exp;
  // ~12% kesempatan jeda panjang (orang mikir / scroll dulu / distraksi)
  if (Math.random() < 0.12) v += 2000 + Math.random() * plateau;
  return Math.round(Math.min(max, v));
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Ketik teks dengan ritme manusia: typingDelay antar karakter, jeda antar kata.
async function humanType(page, selector, text, { clickFirst = true } = {}) {
  if (!text) return 0;
  if (clickFirst) {
    await page.click(selector);
    await pauseBetween(100, 400);
  } else {
    await page.focus(selector);
  }
  let typed = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    await page.keyboard.type(ch, { delay: typingDelay(text[i - 1], ch) });
    typed++;
    // jeda kecil antar kata (manusia lirik layar)
    if (ch === ' ' && Math.random() < 0.1) await pauseBetween(200, 700);
  }
  return typed;
}

// Jeda standar antar langkah (distribusi natural, bukan konstan).
async function pauseBetween(minMs = 400, maxMs = 2500) {
  const ms = minMs + Math.random() * (maxMs - minMs);
  await pause(ms);
  return ms;
}

// Delay ketik antar karakter: burst-pause pattern (manusia mengetik dalam
// kelompok kata, berhenti di spasi/tanda baca).
function typingDelay(prevChar, nextChar) {
  const base = 60 + Math.random() * 140; // 60-200ms
  const extra = /[ _-]/.test(nextChar || '') ? 150 + Math.random() * 300 : 0;
  const punctuation = /[.,!?@]/.test(prevChar || '') ? 200 + Math.random() * 400 : 0;
  return Math.round(base + extra + punctuation);
}

// ---- Aksi mouse/ketik ----

async function moveTo(page, x, y, opts = {}) {
  const steps = opts.steps || (8 + Math.floor(Math.random() * 12));
  await page.mouse.move(x, y, { steps });
}

async function humanScroll(page, direction = 'down', times = 1) {
  for (let i = 0; i < times; i++) {
    const dy = direction === 'down' ? 200 + Math.floor(Math.random() * 400)
                                    : -(200 + Math.floor(Math.random() * 400));
    await page.mouse.wheel(0, dy);
    await pauseBetween(150, 900);
  }
}

// Scroll dengan profil kecepatan manusia: percepatan → pelan → berhenti.
// Manusia scroll dalam gerakan bertubi dengan jeda "membaca" — bukan roda
// linear konstan. tiap gerak = ease-in-out + jeda bacaan kadang lama.
async function humanScrollNatural(page, direction = 'down', strength = 1) {
  const sign = direction === 'down' ? 1 : -1;
  const bursts = 1 + Math.floor(Math.random() * 3); // 1-3 gerak bertubi
  for (let b = 0; b < bursts; b++) {
    const steps = 6 + Math.floor(Math.random() * 8);
    const total = 250 + Math.floor(Math.random() * 500);
    for (let i = 0; i < steps; i++) {
      // ease-in-out: pelan di awal/akhir, cepat di tengah (sinusoidal)
      const t = (i + 0.5) / steps;
      const wave = Math.sin(t * Math.PI);
      const dy = Math.round((total * wave) / steps) + sign * (2 + Math.floor(Math.random() * 4));
      await page.mouse.wheel(0, sign * dy);
      await pause(20 + Math.random() * 60);
    }
    // jeda "membaca" setelah burst — kadang singkat, kadang lama
    const longPause = Math.random() < 0.25;
    await pauseBetween(longPause ? 2000 : 400, longPause ? 6000 : 1200);
  }
  return strength;
}

module.exports = { humanDelayMs, pause, pauseBetween, typingDelay, humanType, moveTo, humanScroll, humanScrollNatural };
