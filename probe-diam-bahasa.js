// Probe DIAM di layar "Pilih bahasa postingan": navigasi sampai layar muncul,
// lalu STOP — dump penuh (desc+bounds) + screenshot. Tidak menekan apa pun
// di layar itu, tidak pulangRoom, tidak tutup TikTok.
require('dotenv').config();
const farm = require('./src/adb-farm');
const rooms = require('./src/adb-rooms');
const fs = require('fs');

const DEV = process.argv[2] || '72d1b9490221';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let rows = await rooms.listRooms(DEV, farm.APPS.tiktok).catch(() => []);
  let uid = rows.find((r) => r.id !== 0 && !r.empty) ? rows.find((r) => r.id !== 0).id : null;
  if (uid === null) {
    const nama = 'tamu-tt-' + Math.random().toString(36).slice(2, 6);
    uid = await rooms.ensureRoom(DEV, nama, farm.APPS.tiktok);
    console.log('room baru:', uid, nama);
  } else {
    console.log('pakai room', uid);
  }
  await rooms.enterRoom(DEV, uid).catch((e) => console.log('enterRoom:', e.message));
  await sleep(4000);

  // Lewati wizard setup Android bila room baru boot ke sana (Wi-Fi → offline → dst).
  for (let i = 0; i < 25; i++) {
    const ns = await farm.uiDump(DEV).catch(() => []);
    const tx = (ns || []).map((n) => String(n.text || '')).join(' | ').toLowerCase();
    if (!/hubungkan ke wi-fi|pilih jaringan|siapkan offline|atur|setup/.test(tx)) break;
    const klik = (re) => {
      const n = (ns || []).find((x) => x.clickable && re.test(String(x.text || '')));
      if (n) { return farm.tap(DEV, n.x, n.y); }
      return null;
    };
    const a = klik(/siapkan offline/i) || klik(/lewati|skip/i) || klik(/lanjut|next/i) || klik(/mulai|start/i) || klik(/setuju|agree|terima/i);
    if (a) { console.log('wizard ronde', i, '→ klik'); await sleep(2500); continue; }
    // tombol mungkin tidak clickable-node: tap "Siapkan offline" langsung
    const off = (ns || []).find((x) => /siapkan offline/i.test(String(x.text || '')));
    if (off) { await farm.tap(DEV, off.x, off.y); await sleep(2500); continue; }
    break;
  }
  console.log('wizard selesai/dilewati');

  await farm.openApp(DEV, farm.APPS.tiktok).catch(() => {});
  await sleep(6000);

  const dumpPenuh = async (label) => {
    await farm.shell(DEV, ['shell', 'uiautomator', 'dump', '/sdcard/probe.xml']).catch(() => {});
    const xml = await farm.shell(DEV, ['shell', 'cat', '/sdcard/probe.xml']).catch(() => '');
    fs.writeFileSync('logs/bahasa-' + label + '.xml', String(xml || ''));
    const re = /<node[^>]*>/g;
    const out = [];
    let m;
    while ((m = re.exec(String(xml || ''))) !== null) {
      const tag = m[0];
      const g = (k) => { const r = new RegExp(k + '="([^"]*)"').exec(tag); return r ? r[1] : ''; };
      const t = g('text');
      const d = g('content-desc');
      const cls = (g('class') || '').split('.').pop();
      if (!t && !d) continue;
      out.push(`${g('clickable') === 'true' ? '[K]' : '   '} ${cls.padEnd(16)} "${t.slice(0, 55)}" desc="${d.slice(0, 35)}" ${g('bounds')}`);
    }
    console.log(out.join('\n'));
    await farm.screenshot(DEV, 'logs/bahasa-' + label + '.png').catch(() => {});
    console.log('tersimpan: logs/bahasa-' + label + '.xml / .png');
  };

  for (let i = 0; i < 30; i++) {
    const nodes = await farm.uiDump(DEV).catch(() => []);
    const txt = (nodes || []).map((n) => String(n.text || '')).join(' | ');
    if (/pilih bahasa postingan|bahasa postingan/i.test(txt)) {
      console.log('>>> LAYAR BAHASA MUNCUL (ronde ' + i + '). DIAM. Dump penuh:');
      await dumpPenuh('postingan');
      return;
    }
    if (/orang nyata|video selfie|konfirmasikan bahwa anda/i.test(txt)) {
      console.log('>>> layar SELFIE muncul, bukan bahasa. Dump:');
      await dumpPenuh('selfie');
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
    const izin = (nodes || []).find((n) => n.clickable && /^(izinkan|berikan izin|allow|setuju dan lanjutkan)$/i.test(String(n.text || '').trim()));
    if (izin) { await farm.tap(DEV, izin.x, izin.y); await sleep(2000); continue; }
    const lanjut = (nodes || []).find((n) => n.clickable && /^(lanjutkan|lanjut|next|continue)$/i.test(String(n.text || '').trim()));
    if (lanjut) { await farm.tap(DEV, lanjut.x, lanjut.y); await sleep(2500); continue; }
    const gender = (nodes || []).find((n) => /memilih untuk tidak menjawab/i.test(String(n.text || '')));
    if (gender) { await farm.tap(DEV, gender.x, gender.y); await sleep(1500); continue; }
    // Layar minat: pilih beberapa topik lalu "Berikutnya"
    if (/pilih konten yang anda suka|pilih konten yang Anda suka/i.test(txt)) {
      const topik = (nodes || []).filter((n) => /^(komedi|hiburan|musik|dance|kehidupan sehari-hari|perjalanan|makanan)$/i.test(String(n.text || '').trim()));
      for (const tp of topik.slice(0, 3)) { await farm.tap(DEV, tp.x, tp.y); await sleep(700); }
      const next = (nodes || []).find((n) => /^berikutnya/i.test(String(n.text || '').trim()));
      if (next) { await farm.tap(DEV, next.x, next.y); await sleep(3000); continue; }
    }
    const lewati = (nodes || []).find((n) => /^lewati$/i.test(String(n.text || '').trim()) && n.y > 1900);
    if (lewati && /bahasa|interest|konten yang anda suka/i.test(txt) === false) { await farm.tap(DEV, lewati.x, lewati.y); await sleep(2500); continue; }
    await sleep(2000);
  }
  console.log('layar bahasa tidak muncul dalam 30 ronde');
  await dumpPenuh('akhir');
})().catch((e) => console.error('ERR', e.message));
