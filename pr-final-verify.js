'use strict';
// Verifikasi FINAL dari dalam halaman (main world) — akun berbeda vs konsisten
const { chromium } = require('patchright');
const spoof = require('./src/fingerprint-spoof');

const COLLECT = `
  window.__RESULT = null;
  setTimeout(async () => {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      window.__RESULT = JSON.stringify({
        hwc: navigator.hardwareConcurrency,
        dmem: navigator.deviceMemory,
        devices: devs.map(d => d.kind + '|' + d.label),
        fonts: ['Arial','Georgia','Tahoma','Impact','Calibri','Verdana','Segoe UI','Wingdings']
          .map(f => f + '=' + document.fonts.check('12px "' + f + '"')),
      });
    } catch (e) { window.__RESULT = 'ERR:' + e.message; }
  }, 800);
`;

async function run(cfg) {
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const c = await b.newContext();
  await c.addInitScript(spoof.initScript(cfg, { includeHardwareWebgl: true }));
  await c.addInitScript(COLLECT);
  const p = await c.newPage();
  await p.goto('https://example.com', { timeout: 25000 });
  let out = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const cdpc = await c.newCDPSession(p);
    const r = await cdpc.send('Runtime.evaluate', { expression: 'window.__RESULT', returnByValue: true });
    out = r.result.value;
    if (out) break;
  }
  await b.close();
  return JSON.parse(out);
}

(async () => {
  const cfgA = spoof.spoofConfigFor({ id: 501, name: 'akunA', email: 'a@x' });
  const a1 = await run(cfgA);
  const a2 = await run(cfgA);
  const cfgB = spoof.spoofConfigFor({ id: 999, name: 'akunB', email: 'b@x' });
  const bres = await run(cfgB);

  console.log('A1:', JSON.stringify(a1, null, 1));
  console.log('B :', JSON.stringify(bres, null, 1));
  console.log('=== VERDICT ===');
  console.log('Konsisten per akun (devices):', JSON.stringify(a1.devices) === JSON.stringify(a2.devices));
  console.log('Konsisten per akun (fonts)  :', JSON.stringify(a1.fonts) === JSON.stringify(a2.fonts));
  console.log('Beda antar akun (devices)   :', JSON.stringify(a1.devices) !== JSON.stringify(bres.devices));
  console.log('Beda antar akun (fonts)     :', JSON.stringify(a1.fonts) !== JSON.stringify(bres.fonts));
  console.log('Font mask efektif (ada false):', a1.fonts.concat(bres.fonts).some((s) => s.includes('=false')));
  process.exit(0);
})().catch((e) => { console.error('E:', e.message); process.exit(1); });
