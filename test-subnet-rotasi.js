// Unit/functional test untuk cek-subnet rotasi di hp-ip.js
const assert = require('assert');
const { subnet24 } = require('./src/hp-ip');

// 1. subnet24
assert.strictEqual(subnet24('101.128.102.17'), '101.128.102');
assert.strictEqual(subnet24('10.0.0.1'), '10.0.0');
assert.strictEqual(subnet24('bukan-ip'), null);
assert.strictEqual(subnet24(null), null);
assert.strictEqual(subnet24('2001:db8::1'), null);
console.log('PASS subnet24');

// 2. pastikanIpBaru — mock adb-farm.shell untuk kontrol penuh
const farm = require('./src/adb-farm');
let curlCall = 0;
farm.shell = async () => {
  // urutan IP hasil curl; k=0 -> IP pertama, dst. Uji subnet-sama: semua /24 sama.
  const seq = ['101.128.102.17', '101.128.102.99', '101.128.102.55'];
  curlCall++;
  const idx = curlCall % seq.length;
  return JSON.stringify({ ip: seq[idx], isp: 'Telkomsel', city: 'Jakarta', country: 'Indonesia' });
};

const { pastikanIpBaru } = require('./src/hp-ip');

(async () => {
  // Kasus A: semua IP baru masih di subnet /24 yang sama -> dirotasi=false,
  // gagal menyebut subnet masih sama.
  const a = await pastikanIpBaru('dummy', '101.128.102.17', { coba: 1, tungguMs: 20, matiMs: 5 });
  console.log('A (sama subnet):', JSON.stringify(a));
  assert.strictEqual(a.dirotasi, false);
  assert.ok(/subnet/.test(a.gagal || ''), 'gagal harus menyebut subnet');
  console.log('PASS pastikanIpBaru subnet-sama');

  // Kasus B: IP baru di subnet berbeda -> dirotasi=true
  curlCall = 0;
  farm.shell = async () => {
    curlCall++;
    const ip = curlCall === 1 ? '101.128.102.17' : '101.128.30.5';
    return JSON.stringify({ ip, isp: 'Telkomsel', city: 'Jakarta', country: 'Indonesia' });
  };
  const b = await pastikanIpBaru('dummy', '101.128.102.17', { coba: 1, tungguMs: 5000, matiMs: 5 });
  console.log('B (beda subnet):', JSON.stringify(b));
  assert.strictEqual(b.dirotasi, true);
  assert.strictEqual(b.gagal, null);
  assert.strictEqual(b.ipHp.ip, '101.128.30.5');
  console.log('PASS pastikanIpBaru beda-subnet');

  // Kasus C: IP lama tak sama sejak awal -> langsung lolos tanpa rotasi
  curlCall = 0;
  farm.shell = async () => JSON.stringify({ ip: '202.80.4.9', isp: 'XL', city: 'Bandung', country: 'Indonesia' });
  const c = await pastikanIpBaru('dummy', '101.128.102.17', { coba: 1, tungguMs: 20, matiMs: 5 });
  console.log('C (ip beda awal):', JSON.stringify(c));
  assert.strictEqual(c.dirotasi, false);
  assert.strictEqual(c.gagal, null);
  console.log('PASS pastikanIpBaru ip-beda-awal');

  console.log('SEMUA PASS');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
