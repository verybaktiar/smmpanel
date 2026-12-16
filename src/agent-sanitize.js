'use strict';

/**
 * Penyaring kredensial sebelum teks dikirim ke LLM.
 *
 * Aturan: apa pun yang bisa dipakai untuk masuk ke akun TIDAK BOLEH sampai ke
 * prompt. Fungsi ini bekerja dengan dua lapis:
 *   1. Pola spesifik (cookie Facebook/Instagram, bearer, password di URL/JSON).
 *   2. Redaksi nilai rahasia yang dikirim eksplisit lewat `secrets` (mis. email
 *      asli, nomor HP), diganti placeholder.
 *
 * Hasilnya selalu string yang aman; tidak ada jalur yang mengembalikan input
 * mentah. Uji regresi di scripts/verify.js memastikan fixture berisi kredensial
 * tidak lolos satu pun.
 */

// Nilai yang selalu diganti. Urutan penting: yang paling spesifik lebih dulu.
const RULES = [
  // Cookie sesi Facebook / Instagram
  [/\bc_user\s*=\s*[^;\s"']+/gi, 'c_user=[REDACTED]'],
  [/\bxs\s*=\s*[^;\s"']+/gi, 'xs=[REDACTED]'],
  [/\bsb\s*=\s*[^;\s"']+/gi, 'sb=[REDACTED]'],
  [/\bdatr\s*=\s*[^;\s"']+/gi, 'datr=[REDACTED]'],
  [/\bcsrftoken\s*=\s*[^;\s"']+/gi, 'csrftoken=[REDACTED]'],
  [/\bsessionid\s*=\s*[^;\s"']+/gi, 'sessionid=[REDACTED]'],
  [/\bds_user_id\s*=\s*[^;\s"']+/gi, 'ds_user_id=[REDACTED]'],
  // Header otorisasi
  [/\bBearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [REDACTED]'],
  [/\bBasic\s+[A-Za-z0-9+/=]+/gi, 'Basic [REDACTED]'],
  // Pasangan kunci-nilai rahasia di JSON / query / log
  // Catatan: "cookie" tidak masuk daftar ini karena cookie punya aturan sendiri
  // di atas; kalau ikut, seluruh nilai cookie tertelan dan penanda c_user hilang.
  [/("?(?:password|passwd|pwd|pass|token|access_token|refresh_token|secret|api[_-]?key|otp|totp|2fa)"?\s*[:=]\s*)("?)([^",\s}]+)\2/gi, '$1$2[REDACTED]$2'],
  // Password di dalam URL (https://user:pass@host)
  [/(\/\/[^:/@\s]+:)([^@\s]+)(@)/g, '$1[REDACTED]$3'],
  // Kunci API gaya umum
  [/\b(sk|pk|rk|lcf|ghp|gho|xoxb|xoxp)-[A-Za-z0-9_\-]{12,}/g, '[REDACTED_KEY]'],
  // JWT
  [/\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}/g, '[REDACTED_JWT]'],
  // Secret TOTP 32 karakter base32 berdiri sendiri (kemungkinan besar seed)
  [/\b[A-Z2-7]{32}\b/g, '[REDACTED_TOTP]'],
];

// Email: pertahankan domain (berguna untuk diagnosis), samarkan lokal.
function maskEmail(text) {
  return text.replace(/\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, '$1***@$2');
}

// Nomor HP: sisakan 4 digit terakhir.
function maskPhone(text) {
  return text.replace(/(?:\+?62|0)8\d{7,11}\b/g, (m) => {
    const tail = m.slice(-4);
    return `+62****${tail}`;
  });
}

/**
 * @param {string} input teks mentah (log, judul error, potongan body)
 * @param {{ secrets?: string[] }} opts nilai rahasia tambahan yang harus dibuang
 * @returns {string} teks aman
 */
function sanitizeForPrompt(input, opts = {}) {
  if (input === null || input === undefined) return '';
  let s = String(input);

  // Batasi panjang: log panjang tidak menambah akurasi, hanya biaya.
  if (s.length > 4000) s = s.slice(0, 4000) + ' [dipotong]';

  s = maskEmail(s);
  s = maskPhone(s);

  for (const [re, rep] of RULES) s = s.replace(re, rep);

  // Rahasia eksplisit (mis. password akun dari DB). Dibuang utuh, bukan polanya.
  if (Array.isArray(opts.secrets)) {
    for (const secret of opts.secrets) {
      if (!secret || String(secret).length < 4) continue;
      s = s.split(String(secret)).join('[REDACTED]');
    }
  }

  // Sisa pola panjang mencurigakan: 24+ karakter campur angka dan huruf tanpa
  // spasi sering berarti token/hash. Samarkan agar tidak lolos ke prompt.
  s = s.replace(/\b(?=[A-Za-z0-9_\-]*\d)(?=[A-Za-z0-9_\-]*[A-Za-z])[A-Za-z0-9_\-]{24,}\b/g, '[REDACTED_BLOB]');

  return s;
}

/**
 * Periksa apakah teks masih mengandung jejak kredensial. Dipakai uji regresi,
 * bukan untuk produksi. Hasil > 0 berarti sanitizer gagal.
 */
function findLeaks(text) {
  const hits = [];
  for (const [re] of RULES) {
    const copy = new RegExp(re.source, re.flags.replace('g', ''));
    // Jangan laporkan bila kecocokan jatuh tepat pada penanda redaksi
    // ([REDACTED]) yang memang dihasilkan sanitizer itu sendiri.
    const m = text.match(copy);
    if (m && !/\[REDACTED/.test(m[0])) hits.push(String(re));
  }
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(text)) {
    // Email boleh muncul bila sudah disamarkan (***@domain).
    if (/[A-Za-z0-9._%+-]{2,}@/.test(text) && !/^\*/.test(text)) hits.push('email-mentah');
  }
  if (/(?:\+?62|0)8\d{7,11}\b/.test(text)) hits.push('nomor-hp-mentah');
  return hits;
}

module.exports = { sanitizeForPrompt, maskEmail, maskPhone, findLeaks };
