// Probe interaktif: dump node + tap Beranda, laporan hasil. HP harus sudah
// di profil orang (atau layar apa pun). Arg: [deviceId]
require('dotenv').config();
const farm = require('./src/adb-farm');
const DEV = process.argv[2] || '72d1b9490221';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  for (let i = 0; i < 3; i++) {
    const ns = await farm.uiDump(DEV).catch(() => []);
    console.log('DUMP node:', (ns || []).length);
    const tx = (ns || []).map((n) => String(n.text || '')).filter(Boolean).join(' | ');
    console.log('layar:', tx.slice(0, 160));
    const beranda = (ns || []).find((n) => /^beranda$/i.test(String(n.text || '').trim()));
    if (!beranda) { console.log('tidak ada Beranda, tunggu...'); await sleep(3000); continue; }
    console.log('Beranda di x=' + beranda.x + ' y=' + beranda.y + ' clickable=' + beranda.clickable);
    await farm.tap(DEV, beranda.x, beranda.y);
    await sleep(3500);
    const ns2 = await farm.uiDump(DEV).catch(() => []);
    const tx2 = (ns2 || []).map((n) => String(n.text || '')).filter(Boolean).join(' | ');
    console.log('SETELAH TAP:', tx2.slice(0, 160));
    return;
  }
})().catch((e) => console.error('ERR', e.message));
