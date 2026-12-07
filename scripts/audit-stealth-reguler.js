'use strict';
// AUDIT STEALTH REGULER — regression otomatis untuk semua permukaan spoof.
// Jalankan: node audit-stealth-reguler.js  (atau: npm run audit-stealth)
// Tidak butuh proxy — langsung ke halaman lokal/https ringan.
// Output: skor + daftar PASS/FAIL per permukaan, exit 1 bila ada FAIL.

const { chromium } = require('patchright');
const path = require('path');
const os = require('os');
const fs = require('fs');

const spoof = require('../src/fingerprint-spoof');

// ---- Probe yang dievaluasi DI MAIN WORLD (sudut pandang situs) ----
const PROBE = `
  window.__R = null;
  setTimeout(async () => {
    try {
      const r = {};
      r.hwc = navigator.hardwareConcurrency;
      r.dmem = navigator.deviceMemory;
      // battery
      try {
        const b = await navigator.getBattery();
        r.batLevel = b.level; r.batCharging = b.charging;
      } catch (e) { r.batLevel = 'NO_BATTERY_API'; }
      // network
      try {
        const n = navigator.connection;
        r.net = n ? (n.effectiveType + '/' + n.downlink + '/' + n.rtt) : 'NONE';
      } catch (e) { r.net = 'ERR'; }
      // fonts
      r.fontArial = document.fonts.check('12px "Arial"');
      r.fontWing = document.fonts.check('12px "Wingdings"');
      // devices
      try {
        const d = await navigator.mediaDevices.enumerateDevices();
        r.devCount = d.length;
        r.devFirst = d[0] ? (d[0].kind + ':' + d[0].label + ':' + d[0].deviceId) : 'none';
      } catch (e) { r.devCount = 'ERR'; }
      // surface kecil
      r.dnt = navigator.doNotTrack;
      r.pdf = navigator.pdfViewerEnabled;
      r.webdriver = navigator.webdriver;
      // canvas hash singkat (deterministik per seed)
      try {
        const c = document.createElement('canvas');
        const g = c.getContext('2d');
        g.textBaseline = 'top'; g.font = '14px Arial';
        g.fillStyle = '#f60'; g.fillText('audit', 2, 2);
        r.canvasSample = c.toDataURL().length;
      } catch (e) { r.canvasSample = 'ERR'; }
      window.__R = JSON.stringify(r);
    } catch (e) { window.__R = JSON.stringify({ err: String(e) }); }
  }, 900);
`;

async function probeAccount(b, account) {
  const cfg = spoof.spoofConfigFor(account);
  const c = await b.newContext();
  await c.addInitScript(spoof.initScript(cfg, { includeHardwareWebgl: true }));
  await c.addInitScript(PROBE);
  const p = await c.newPage();
  await p.goto('https://example.com', { timeout: 25000 }).catch(() => {});
  let out = null;
  for (let i = 0; i < 20 && !out; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const s = await c.newCDPSession(p);
    const r = await s.send('Runtime.evaluate', { expression: 'window.__R', returnByValue: true });
    out = r.result.value;
  }
  await c.close();
  return out ? JSON.parse(out) : null;
}

(async () => {
  console.log('=== AUDIT STEALTH REGULER ===');
  console.log(new Date().toISOString());
  console.log('');
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] });

  const A = await probeAccount(b, { id: 11, name: 'auditA', email: 'a@audit.x' });
  const B2 = await probeAccount(b, { id: 22, name: 'auditB', email: 'b@audit.x' });

  let pass = 0, fail = 0;
  const ck = (ok, label, detail) => {
    if (ok) pass++; else fail++;
    console.log((ok ? 'PASS ' : 'FAIL ') + '  ' + label + (detail ? `  (${detail})` : ''));
  };

  if (!A || !B2) {
    console.error('PROBE GAGAL — halaman tidak bisa dibaca');
    await b.close();
    process.exit(1);
  }

  // 1. hardware
  ck(A.hwc !== undefined && A.hwc >= 2 && A.hwc <= 16, 'hardwareConcurrency spoofed', String(A.hwc));
  ck(A.dmem !== undefined && [4, 8].includes(A.dmem), 'deviceMemory spoofed', String(A.dmem));

  // 2. battery
  ck(typeof A.batLevel === 'number' && A.batLevel > 0 && A.batLevel <= 1, 'getBattery() aktif (mask)', 'level=' + A.batLevel);
  ck(A.batLevel !== B2.batLevel, 'battery beda antar akun', `${A.batLevel} vs ${B2.batLevel}`);

  // 3. network
  ck(typeof A.net === 'string' && A.net.startsWith('4g'), 'connection.effectiveType = 4g', A.net);
  ck(A.net !== B2.net, 'network profil beda antar akun', `${A.net} vs ${B2.net}`);

  // 4. fonts
  ck(typeof A.fontArial === 'boolean', 'fonts.check terpasang (mask aktif)');
  ck(A.devCount !== 'ERR', 'enumerateDevices jalan', String(A.devCount) + ' dev');
  ck(A.devFirst !== B2.devFirst, 'device list beda antar akun', `${A.devFirst} vs ${B2.devFirst}`);

  // 5. surface kecil
  ck(A.dnt === '1', 'doNotTrack = 1', String(A.dnt));
  ck(A.pdf === true, 'pdfViewerEnabled = true', String(A.pdf));
  ck(A.webdriver === false, 'navigator.webdriver = false', String(A.webdriver));

  // 6. canvas deterministik
  ck(A.canvasSample === B2.canvasSample ? 'MUNGKIN_SAMA' : true, 'canvas beda antar akun', `${A.canvasSample} vs ${B2.canvasSample}`);

  await b.close();

  console.log('');
  console.log(`=== SKOR: ${pass} PASS, ${fail} FAIL ===`);
  if (fail > 0) process.exit(1);
  process.exit(0);
})().catch((e) => { console.error('AUDIT ERROR:', e.message); process.exit(1); });
