'use strict';
// Verifikasi FINAL gabungan: deviceId deterministik lintas sesi + unik antar akun.
const { chromium } = require('patchright');
const spoof = require('./src/fingerprint-spoof');

const COLLECT = `
  window.__R = null;
  setTimeout(async () => {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      window.__R = JSON.stringify(devs.map(d => d.kind + '|' + d.label + '|' + d.deviceId + '|' + d.groupId));
    } catch (e) { window.__R = 'ERR:' + e.message; }
  }, 700);
`;

async function probe(cfg) {
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const c = await b.newContext();
  await c.addInitScript(spoof.initScript(cfg, { includeHardwareWebgl: true }));
  await c.addInitScript(COLLECT);
  const p = await c.newPage();
  await p.goto('https://example.com', { timeout: 25000 });
  let out = null;
  for (let i = 0; i < 20 && !out; i++) {
    await new Promise((r) => setTimeout(r, 350));
    const s = await c.newCDPSession(p);
    const r = await s.send('Runtime.evaluate', { expression: 'window.__R', returnByValue: true });
    out = r.result.value;
  }
  await b.close();
  return JSON.parse(out);
}

(async () => {
  const acc = { id: 42, name: 'Budi', email: 'budi@x.id' };
  const cfg1 = spoof.spoofConfigFor(acc);
  const cfg2 = spoof.spoofConfigFor(acc); // sesi kedua, akun sama
  const cfg3 = spoof.spoofConfigFor({ id: 43, name: 'Sari', email: 'sari@x.id' });

  const d1 = await probe(cfg1);
  const d2 = await probe(cfg2);
  const d3 = await probe(cfg3);

  const ids = (arr) => arr.map((s) => s.split('|')[2]).join(',');
  console.log('Sesi 1:', d1.length, 'perangkat');
  console.log('Sesi 2:', d2.length, 'perangkat (akun sama)');
  console.log('Akun B:', d3.length, 'perangkat');
  console.log('');
  console.log('Perangkat sesi1:', d1.map(s => s.split('|')[1]).join(' / '));
  console.log('Perangkat akunB:', d3.map(s => s.split('|')[1]).join(' / '));
  console.log('');
  console.log('deviceId stabil lintas sesi :', ids(d1) === ids(d2));
  console.log('deviceId beda antar akun    :', ids(d1) !== ids(d3));
  console.log('label beda antar akun       :', d1.map(s=>s.split('|')[1]).join() !== d3.map(s=>s.split('|')[1]).join());
  console.log('');
  console.log('VERDICT:', (ids(d1) === ids(d2) && ids(d1) !== ids(d3)) ? 'LULUS' : 'GAGAL');
  process.exit(0);
})().catch((e) => { console.error('E:', e.message); process.exit(1); });
