'use strict';
// Gambar posting dari dua provider:
// - Avatarity (Nano Banana) — default lama, butuh AVATARITY_API_KEY
// - OpenAI GPT Image — butuh OPENAI_API_KEY. Dipilih lewat model berprefix
//   "gpt-image-" (mis. gpt-image-1) atau env IMAGE_PROVIDER=gpt.
//
// Server yang mengunduh supaya browser menerima byte dari origin sendiri,
// siap dipasang ke FormData. Avatarity menerima rasio, OpenAI piksel —
// keduanya dipetakan otomatis dari width/height pemanggil.

const TIMEOUT_MS = 120000;
const DOWNLOAD_TIMEOUT_MS = 60000;

// Daftar ini sekaligus menyaring parameter dari browser: model video atau teks
// tidak bisa ikut terkirim lewat endpoint gambar.
const PILIHAN_MODEL = ['nano-banana-pro', 'nano-banana-2.1', 'gpt-image-1', 'gpt-image-1.5'];
const MODEL_BAWAAN = process.env.AVATARITY_IMAGE_MODEL || PILIHAN_MODEL[0];

function pilihModel(minta) {
  const teks = String(minta || '').trim();
  if (PILIHAN_MODEL.includes(teks)) return teks;
  return PILIHAN_MODEL.includes(MODEL_BAWAAN) ? MODEL_BAWAAN : PILIHAN_MODEL[0];
}

// Provider mana yang dipakai: gpt-* selalu OpenAI; selain itu ikut env
// IMAGE_PROVIDER (avatarity|gpt). Default avatarity (perilaku lama).
function pilihProvider(model) {
  if (String(model).startsWith('gpt-')) return 'gpt';
  const env = String(process.env.IMAGE_PROVIDER || '').trim().toLowerCase();
  return env === 'gpt' ? 'gpt' : 'avatarity';
}

// OpenAI image endpoint hanya menerima ukuran piksel tetap. Petakan dari
// rasio yang diminta pemanggil ke ukuran terdekat yang didukung.
function openAiSize(width, height) {
  const w = Number(width) > 0 ? Number(width) : 1024;
  const h = Number(height) > 0 ? Number(height) : 1024;
  const rasio = w / h;
  if (rasio > 1.2) return '1536x1024';   // landscape
  if (rasio < 0.85) return '1024x1536';  // portrait (story 9:16)
  return '1024x1024';                    // square (foto profil)
}

// Avatarity menerima rasio, bukan piksel. Rasio dipilih yang paling dekat dalam
// skala logaritmik supaya 1024x1350 jatuh ke 3:4, bukan dibulatkan ke 1:1.
const RASIO = [['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9], ['9:16', 9 / 16]];

function aspectRatio(width, height) {
  const w = Number(width) > 0 ? Number(width) : 1024;
  const h = Number(height) > 0 ? Number(height) : 1024;
  const target = Math.log(w / h);
  let pilih = '1:1';
  let dekat = Infinity;
  for (const [nama, nilai] of RASIO) {
    const jarak = Math.abs(target - Math.log(nilai));
    if (jarak < dekat) { dekat = jarak; pilih = nama; }
  }
  return pilih;
}

// Pesan provider diterjemahkan jadi tindakan yang jelas: operator perlu tahu
// apakah key yang salah, antrean penuh, atau layanannya yang bermasalah.
function apiError(status, detail) {
  const pesan = String(detail || '').replace(/\s+/g, ' ').slice(0, 200);
  if (status === 401 || status === 403) {
    const e = new Error('Kunci provider ditolak (401). Periksa AVATARITY_API_KEY / OPENAI_API_KEY di .env, atau isi konten bank lewat unggahan manual di panel.');
    e.statusCode = 502;
    return e;
  }
  if (status === 429) {
    const e = new Error(`Batas kuota provider sedang penuh (429).${pesan ? ` ${pesan}` : ''}`);
    e.statusCode = 429;
    e.retryAfter = 20;
    return e;
  }
  const e = new Error(`Gambar AI gagal (${status}).${pesan ? ` ${pesan}` : ''}`);
  e.statusCode = 502;
  return e;
}

// Unduh byte gambar dari URL hasil generasi + validasi ukuran/type.
async function unduhGambar(url) {
  let img;
  try {
    img = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (e) {
    const err = new Error('Gambar sudah jadi tapi gagal diunduh dalam 60 detik.');
    err.statusCode = 504;
    throw err;
  }
  if (!img.ok) {
    const e = new Error(`Gagal mengunduh gambar hasil (${img.status}).`);
    e.statusCode = 502;
    throw e;
  }
  const type = img.headers.get('content-type') || 'image/jpeg';
  if (!type.startsWith('image/')) {
    const e = new Error('Provider mengembalikan berkas yang bukan gambar.');
    e.statusCode = 502;
    throw e;
  }
  const buffer = Buffer.from(await img.arrayBuffer());
  if (buffer.length < 1000) {
    const e = new Error('Gambar AI kosong.');
    e.statusCode = 502;
    throw e;
  }
  return { buffer, type };
}

// Jalur OpenAI: /v1/images/generations, balik b64_json (bukan URL) — didekode
// langsung jadi buffer tanpa unduhan kedua.
async function generateOpenAi(teks, width, height, model) {
  const key = String(process.env.OPENAI_API_KEY || '').trim();
  if (!key) {
    const e = new Error('OPENAI_API_KEY belum diisi di .env (butuh key OpenAI untuk model GPT Image).');
    e.statusCode = 500;
    throw e;
  }
  let res;
  try {
    res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: model.startsWith('gpt-image') ? model : 'gpt-image-1',
        prompt: teks,
        size: openAiSize(width, height),
        n: 1,
      }),
    });
  } catch (e) {
    const err = new Error(e.name === 'TimeoutError' || e.name === 'AbortError'
      ? 'OpenAI tidak menjawab dalam 120 detik.'
      : e.message);
    err.statusCode = 504;
    throw err;
  }
  const isi = await res.text().catch(() => '');
  if (!res.ok) throw apiError(res.status, isi);
  let data = null;
  try { data = JSON.parse(isi); } catch (err) { data = null; }
  const item = data && data.data && data.data[0];
  const b64 = item && (item.b64_json || (item.url && item.url.startsWith('data:image') ? item.url.split(',')[1] : null));
  if (b64) {
    const buffer = Buffer.from(b64, 'base64');
    if (buffer.length < 1000) {
      const e = new Error('Gambar AI kosong.');
      e.statusCode = 502;
      throw e;
    }
    return { buffer, type: 'image/png' };
  }
  if (item && item.url) return { ...(await unduhGambar(item.url)), provider: 'OpenAI', model };
  const e = new Error('OpenAI tidak mengembalikan gambar.');
  e.statusCode = 502;
  throw e;
}

// Jalur Avatarity: rasio bukan piksel, hasil URL gambar yang diunduh.
async function generateAvatarity(teks, width, height, model) {
  const key = String(process.env.AVATARITY_API_KEY || '').trim();
  if (!key) {
    const e = new Error('AVATARITY_API_KEY belum diisi di .env.');
    e.statusCode = 500;
    throw e;
  }
  let res;
  try {
    res = await fetch('https://avatarity.dev/v1/images/generations', {
      method: 'POST',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        prompt: teks,
        aspect_ratio: aspectRatio(width, height),
        n: 1,
      }),
    });
  } catch (e) {
    const err = new Error(e.name === 'TimeoutError' || e.name === 'AbortError'
      ? 'Avatarity tidak menjawab dalam 120 detik.'
      : e.message);
    err.statusCode = 504;
    throw err;
  }
  const isi = await res.text().catch(() => '');
  if (!res.ok) throw apiError(res.status, isi);

  let data = null;
  try { data = JSON.parse(isi); } catch (err) { data = null; }
  const url = data && data.data && data.data[0] && data.data[0].url;
  if (!url) {
    const e = new Error('Avatarity tidak mengembalikan URL gambar.');
    e.statusCode = 502;
    throw e;
  }
  return { ...(await unduhGambar(url)), provider: 'Avatarity', model };
}

async function generateImage({ prompt, width = 1024, height = 1024, model } = {}) {
  const teks = String(prompt || '').trim();
  if (!teks) throw new Error('prompt wajib');
  const pakai = pilihModel(model);
  const provider = pilihProvider(pakai);
  if (provider === 'gpt') {
    const r = await generateOpenAi(teks, width, height, pakai);
    return { ...r, provider: 'OpenAI', model: pakai };
  }
  return await generateAvatarity(teks, width, height, pakai);
}

module.exports = { generateImage, aspectRatio, openAiSize, pilihProvider, PILIHAN_MODEL };
