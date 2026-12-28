'use strict';
/* Identitas login IG: email, nomor HP, atau username — IG menerima ketiganya.
 * Dulu semua jalur login menganggap identitas selalu email (deteksi via '@'),
 * sehingga nomor HP yang disimpan di kolom email tidak pernah dipakai sebagai
 * ID login (fallback ke nama panel yang sering bukan handle IG asli).
 * Helper ini dipakai ig-login-check.js, ig-relogin.js, dan create-runner.js
 * supaya deteksi identitas konsisten di semua jalur.
 */

// Email: ada '@' di tengah + domain bertitik. Bukan ekspresi super ketat —
// cukup untuk membedakan dari nomor HP dan username.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Nomor HP internasional/lokal: 7-17 digit, boleh diawali '+', pemisah spasi/strip
// diperbolehkan saat diketik manusia ('+62 812-3456-7890' sah).
const PHONE_RE = /^\+?[\d\s-]{7,20}$/;
// Username IG: huruf/angka/titik/underscore, 1-30 karakter.
const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;

const digitsOnly = (s) => String(s || '').replace(/[\s-]/g, '');

function isEmail(v) { return EMAIL_RE.test(String(v || '').trim()); }

function isPhone(v) {
  const s = String(v || '').trim();
  if (!s || s.includes('@')) return false;
  if (!PHONE_RE.test(s)) return false;
  const d = digitsOnly(s);
  return d.length >= 7 && d.length <= 17;
}

function isUsername(v) {
  const s = String(v || '').trim();
  return !!s && !s.includes('@') && !/^\+/.test(s) && USERNAME_RE.test(s) && !isPhone(s);
}

// Tipe identitas: 'email' | 'phone' | 'username' | 'unknown'
function kindOf(v) {
  const s = String(v || '').trim();
  if (!s) return 'unknown';
  if (isEmail(s)) return 'email';
  if (isPhone(s)) return 'phone';
  if (isUsername(s)) return 'username';
  return 'unknown';
}

// Label log yang ramah: "budi@email.com (email)", "+62812... (no. HP)", "budi (username)"
function describe(v) {
  const s = String(v || '').trim();
  const k = kindOf(s);
  if (k === 'email') return `${s} (email)`;
  if (k === 'phone') return `${s} (no. HP)`;
  if (k === 'username') return `${s} (username)`;
  return s || '(kosong)';
}

// Pilih ID login dari identitas tersimpan: email/HP valid dulu, lalu username.
// `fallback` biasanya nama akun panel — sering bukan handle IG asli, tapi tetap
// sah sebagai username kalau IG acc (login-check dulu dipakai untuk memastikan).
function pickLoginId(identity, fallback) {
  const s = String(identity || '').trim();
  if (s && kindOf(s) !== 'unknown') return s;
  const f = String(fallback || '').trim();
  return f || s || '';
}

// Klasifikasi argumen CLI: 'proxy' | 'identity' | 'ignore'.
// Proxy selalu punya ':' + port. Identitas = email / HP / username murni.
// Nilai yang tidak bisa diklasifikasi dianggap proxy (perilaku lama ig-login-check).
function classifyArg(a) {
  const s = String(a || '').trim();
  if (!s) return 'ignore';
  if (s === '--totp' || s.startsWith('--')) return 'ignore';
  if (isEmail(s)) return 'identity';
  if (isPhone(s)) return 'identity';
  // Username murni (tanpa ':' port): identitas. 'host:823' tetap proxy.
  if (isUsername(s) && !/:\d+/.test(s)) return 'identity';
  return 'proxy';
}

module.exports = { isEmail, isPhone, isUsername, kindOf, describe, pickLoginId, classifyArg };
