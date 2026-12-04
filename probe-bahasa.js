// Probe layar "Pilih bahasa postingan": jalankan navigasi daftar TikTok sampai
// layar itu muncul, lalu dump SEMUA node (cls, text, desc, clickable, bounds).
// Tidak menekan apa pun setelah layar ditemukan.
require('dotenv').config();
const farm = require('./src/adb-farm');
const rooms = require('./src/adb-rooms');
const fs = require('fs');

const DEV = process.argv[2] || '72d1b9490221';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // Masuk room terbaru yang ada TikTok-nya
  const rows = await rooms.listRooms(DEV, farm.APPS.tiktok).catch(() => []);
  console.log('rooms:', JSON.stringify(rows.map(r => ({ id: r.id, name: r.name, empty: r.empty }))));
  const room = rows.find((r) => r.id !== 0 && !r.empty) || rows.find((r) => r.id !== 0);
  const uid = room ? room.id : 0;
  console.log('pakai room', uid);
  await rooms.enterRoom(DEV, uid).catch((e) => console.log('enterRoom:', e.message));
  await farm.openApp(DEV, farm.APPS.tiktok).catch(() => {});
  await sleep(6000);

  const dumpAll = async (label) => {
    const raw = await farm.shell(DEV, ['shell', 'uiautomator', 'dump', '/sdcard/probe.xml']).catch(() => '');
    const xml = await farm.shell(DEV, ['shell', 'cat', '/sdcard/probe.xml']).catch(() => '');
    fs.writeFileSync('logs/probe-' + label + '.xml', String(xml || ''));
    const re = /<node[^>]*>/g;
    const out = [];
    let m;
    while ((m = re.exec(String(xml || ''))) !== null) {
      const tag = m[0];
      const g = (k) => {
        const r = new RegExp(k + '="([^"]*)"').exec(tag);
        return r ? r[1] : '';
      };
      const t = g('text');
      const d = g('content-desc');
      const b = g('bounds');
      const cls = (g('class') || '').split('.').pop();
      if (!t && !d && g('clickable') !== 'true') continue;
      out.push(`${g('clickable') === 'true' ? '[K]' : '   '} ${cls.padEnd(16)} text="${t.slice(0, 55)}" desc="${d.slice(0, 40)}" ${b}`);
    }
    console.log('\n=== ' + label + ' (' + out.length + ' node) ===');
    console.log(out.slice(0, 60).join('\n'));
    return out;
  };

  // Navigasi cepat: tekan Profil kalau ada
  for (let i = 0; i < 25; i++) {
    const nodes = await farm.uiDump(DEV).catch(() => []);
    const txt = (nodes || []).map((n) => String(n.text || '')).join(' | ');
    if (/pilih bahasa postingan|bahasa postingan/i.test(txt)) {
      console.log('\n>>> LAYAR BAHASA POSTINGAN MUNCUL (ronde ' + i + ')');
      await dumpAll('bahasa');
      return;
    }
    const profilTab = (nodes || []).find((n) => /:id\/onx$/i.test(String(n.id || '')) && n.clickable && n.y > 2000)
      || (nodes || []).find((n) => /^profil$|^profile$/i.test(String(n.text || '').trim()) && n.y > 2000);
    if (profilTab) { await farm.tap(DEV, profilTab.x, Math.max(1800, profilTab.y - 50)); await sleep(3000); continue; }
    const buat = (nodes || []).find((n) => n.clickable && /buat akun|sign up|daftar/i.test(String(n.text || '')));
    if (buat) { await farm.tap(DEV, buat.x, buat.y); await sleep(2500); continue; }
    const metode = (nodes || []).find((n) => n.clickable && /gunakan metode lain|use another method/i.test(String(n.text || '')));
    if (metode) { await farm.tap(DEV, metode.x, metode.y); await sleep(2000); continue; }
    const emailBtn = (nodes || []).find((n) => n.clickable && /lanjutkan dengan email|continue with email/i.test(String(n.text || '')));
    if (emailBtn) { await farm.tap(DEV, emailBtn.x, emailBtn.y); await sleep(2500); continue; }
    const lanjut = (nodes || []).find((n) => n.clickable && /^(lanjutkan|lanjut|next|continue)$/i.test(String(n.text || '').trim()));
    if (lanjut) { await farm.tap(DEV, lanjut.x, lanjut.y); await sleep(2500); continue; }
    await sleep(2000);
  }
  console.log('\nlayar bahasa tidak muncul; dump terakhir:');
  await dumpAll('akhir');
})().catch((e) => console.error('ERR', e.message));
