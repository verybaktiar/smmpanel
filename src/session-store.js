'use strict';
/* Penyimpanan file session IG terenkripsi (prioritas 3).
 *
 * Format baru: JSON { "__enc": 1, "data": "<AES-256-GCM iv<>tag<>ct>" } —
 * isi aslinya (password, cookies, proxy) tidak pernah polos di disk.
 * Kompatibel mundur: file lama polos tetap terbaca; saat ditulis ulang otomatis
 * jadi terenkripsi. Dipakai semua penulis/pembaca sessions/ig-*.json & .totp.
 */
const fs = require('fs');
const { encrypt, decrypt } = require('./crypto');

const ENC_MARKER = '__enc';

function isEncryptedWrapper(obj) {
  return obj && typeof obj === 'object' && obj[ENC_MARKER] === 1 && typeof obj.data === 'string';
}

// Baca file session: kembalikan objek asli (terdekripsi bila perlu).
// File polos lama dibaca apa adanya (transisi tanpa migrasi paksa).
function readSessionFile(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (isEncryptedWrapper(raw)) {
    return JSON.parse(decrypt(raw.data));
  }
  return raw;
}

// Tulis file session dalam bentuk terenkripsi. Selalu enkripsi — file baru tidak
// pernah polos, file lama yang ditulis ulang ikut terenkripsi.
function writeSessionFile(filePath, obj) {
  const payload = JSON.stringify({ [ENC_MARKER]: 1, data: encrypt(JSON.stringify(obj)) });
  fs.writeFileSync(filePath, payload);
}

// Kunci TOTP base32 di file .totp — disimpan terenkripsi juga (sama kuncinya
// dengan DB: ENCRYPTION_KEY). Baca kompatibel: file lama polos tetap terbaca.
function writeTotpFile(filePath, secretB32) {
  fs.writeFileSync(filePath, JSON.stringify({ [ENC_MARKER]: 1, data: encrypt(String(secretB32).trim()) }));
}

function readTotpFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  try {
    const j = JSON.parse(raw);
    if (isEncryptedWrapper(j)) return decrypt(j.data).trim();
  } catch (e) { /* bukan JSON: file lama polos */ }
  return raw;
}

module.exports = { readSessionFile, writeSessionFile, writeTotpFile, readTotpFile, ENC_MARKER };
