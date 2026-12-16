'use strict';

/**
 * Uji kebocoran kredensial pada sanitizer. Dijalankan oleh scripts/verify.js.
 * Prinsip: fixture berisi kredensial palsu yang realistis; setelah sanitize,
 * tidak boleh ada satu pun yang masih terbaca utuh.
 */

const assert = require('assert');
const { sanitizeForPrompt, findLeaks } = require('../src/agent-sanitize');

let pass = 0;
let fail = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`OK   ${name}`);
    pass += 1;
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message}`);
    fail += 1;
  }
}

// Fixture realistis: cookie FB, token IG, password, email, nomor HP, API key.
const fbCookie = 'c_user=100012345678; xs=AbCdEf123456GhIjKl; datr=Zz9Yy8Xx7Ww6Vv5Uu4Tt3; sb=Qq1Ww2Ee3Rr4Tt5Yy6';
const igCookie = 'sessionid=99887766%3AxyzABCdef; ds_user_id=99887766; csrftoken=TokenCSRF12345';
const bearer = 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
const password = 'Sup3rS3cretP@ssw0rd!';
const email = 'budi.santoso.1990@gmail.com';
const phone = '628123456789';
const apiKey = 'lcf-5543c551e74d273a0a69fbc2c759b896f5b124d696de7997';
const totpSeed = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

check('cookie Facebook c_user disamarkan', () => {
  const out = sanitizeForPrompt(`Login gagal. Cookie: ${fbCookie}`);
  assert(!out.includes('100012345678'), 'c_user masih terbaca');
  assert(out.includes('c_user=[REDACTED]'), 'penanda c_user hilang');
});

check('cookie Instagram disamarkan', () => {
  const out = sanitizeForPrompt(`Request header: ${igCookie}`);
  assert(!out.includes('99887766'), 'sessionid/ds_user_id masih terbaca');
});

check('Bearer token disamarkan', () => {
  const out = sanitizeForPrompt(bearer);
  assert(!out.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'), 'JWT masih terbaca');
  assert(out.includes('[REDACTED'), 'tidak ada penanda redaksi');
});

check('password di JSON disamarkan', () => {
  const out = sanitizeForPrompt(`payload = {"username":"budi","password":"${password}","remember":true}`);
  assert(!out.includes(password), 'password masih terbaca');
});

check('password di URL disamarkan', () => {
  const out = sanitizeForPrompt('POST https://admin:SuperSecret99@proxy.example.com:8080/api');
  assert(!out.includes('SuperSecret99'), 'password URL masih terbaca');
});

check('email disamarkan tetapi domain dipertahankan', () => {
  const out = sanitizeForPrompt(`Akun ${email} gagal login`);
  assert(!out.includes('budi.santoso.1990'), 'lokal email masih terbaca');
  assert(out.includes('gmail.com'), 'domain email hilang (dibutuhkan diagnosis)');
});

check('nomor HP disamarkan', () => {
  const out = sanitizeForPrompt(`OTP dikirim ke ${phone}`);
  assert(!out.includes('628123456789'), 'nomor utuh masih terbaca');
  assert(out.includes('789'), '4 digit terakhir hilang');
});

check('API key lucif disamarkan', () => {
  const out = sanitizeForPrompt(`curl -H "Authorization: Bearer ${apiKey}" https://lucif.ai/v1`);
  assert(!out.includes(apiKey), 'API key masih terbaca');
});

check('TOTP seed disamarkan', () => {
  const out = sanitizeForPrompt(`totp secret: ${totpSeed}`);
  assert(!out.includes(totpSeed), 'seed TOTP masih terbaca');
});

check('password eksplisit lewat opts.secrets dibuang', () => {
  const out = sanitizeForPrompt(`Gagal login dengan sandi ${password}`, { secrets: [password] });
  assert(!out.includes(password), 'password eksplisit masih terbaca');
});

check('teks normal tidak dirusak', () => {
  const input = 'Order 47 gagal: proxy 103.150.20.5 timeout setelah 30000ms, akun pocotre76';
  const out = sanitizeForPrompt(input);
  assert(out.includes('Order 47'), 'nomor order hilang');
  assert(out.includes('103.150.20.5'), 'IP hilang (dibutuhkan diagnosis)');
  assert(out.includes('pocotre76'), 'nama akun hilang (dibutuhkan diagnosis)');
  assert(out.includes('timeout'), 'kata kunci error hilang');
});

check('findLeaks menangkap sisa kebocoran', () => {
  const dirty = `c_user=123456789; sessionid=abcdef`;
  const leaked = findLeaks(dirty);
  assert(leaked.length > 0, 'findLeaks tidak mendeteksi cookie mentah');
  const clean = sanitizeForPrompt(dirty);
  assert.strictEqual(findLeaks(clean).length, 0, 'setelah sanitize masih ada kebocoran: ' + JSON.stringify(findLeaks(clean)));
});

check('input panjang dipotong', () => {
  const out = sanitizeForPrompt('a'.repeat(10000));
  assert(out.length < 4200, 'tidak dipotong: ' + out.length);
});

check('input null/kosong aman', () => {
  assert.strictEqual(sanitizeForPrompt(null), '');
  assert.strictEqual(sanitizeForPrompt(undefined), '');
  assert.strictEqual(sanitizeForPrompt(''), '');
});

console.log(`\nRINGKASAN sanitizer: ${pass}/${pass + fail} lolos`);
if (fail > 0) process.exit(1);
