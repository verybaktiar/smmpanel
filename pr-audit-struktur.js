'use strict';
// Audit struktural: pastikan setiap blok spoof ada di initScript.
const s = require('./src/fingerprint-spoof');

const cfg = s.spoofConfigFor({ id: 1, name: 'a', email: 'a@x' });
const full = s.initScript(cfg, { includeHardwareWebgl: true });
const lite = s.initScript(cfg, { includeHardwareWebgl: false });

const blocks = {
  'hardware hwc+dmem': "defineProperty(navigator, 'hardwareConcurrency'",
  'webgl unmasked': 'UNMASKED',
  'canvas': 'toDataURL',
  'clientRects': 'getClientRects',
  'mediaDevices enumerate': 'enumerateDevices',
  'fonts.check mask': 'fonts.check',
  'kamufase native': '[native code]',
  'audio (harus OFF default)': 'getChannelData',
};

console.log('full len:', full.length, '| lite len:', lite.length);
console.log('');
let bad = 0;
for (const [nama, marker] of Object.entries(blocks)) {
  const inFull = full.includes(marker);
  const inLite = lite.includes(marker);
  if (nama.includes('audio')) {
    const ok = !inFull;
    if (!ok) bad++;
    console.log((ok ? 'OK  ' : 'FAIL') + `  ${nama}: full=${inFull} lite=${inLite} (harus absen)`);
    continue;
  }
  if (nama.includes('hardware') || nama.includes('webgl')) {
    const ok = inFull && !inLite;
    if (!ok) bad++;
    console.log((ok ? 'OK  ' : 'FAIL') + `  ${nama}: full=${inFull} lite=${inLite} (harus hanya full)`);
    continue;
  }
  const ok = inFull && inLite;
  if (!ok) bad++;
  console.log((ok ? 'OK  ' : 'FAIL') + `  ${nama}: full=${inFull} lite=${inLite} (harus dua-duanya)`);
}
console.log('');
console.log(bad === 0 ? 'STRUKTUR: SEMUA SESUAI' : `STRUKTUR: ${bad} MASALAH`);
process.exit(bad === 0 ? 0 : 1);
