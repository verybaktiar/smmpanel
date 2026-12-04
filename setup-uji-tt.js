// Setup uji: janitor room tamu, buat room baru, rotasi IP sampai beda subnet /24.
require('dotenv').config();
const farm = require('./src/adb-farm');
const rooms = require('./src/adb-rooms');
const hpIp = require('./src/hp-ip');

const DEV = '72d1b9490221';

(async () => {
  // 1. Janitor: buang room tamu lama
  const jn = await rooms.janitorSlots(DEV).catch((e) => ({ error: e.message }));
  console.log('janitor:', JSON.stringify(jn).slice(0, 200));
  const rows = await rooms.listRooms(DEV, farm.APPS.tiktok).catch(() => []);
  console.log('rooms sekarang:', JSON.stringify(rows.map(r => ({ id: r.id, name: r.name, empty: r.empty }))));

  // 2. Rotasi IP: mode pesawat sampai dapat subnet /24 berbeda dari IP sekarang
  const awal = await hpIp.ipHpSekarang(DEV);
  console.log('IP awal:', JSON.stringify(awal));
  if (awal) {
    const r = await hpIp.pastikanIpBaru(DEV, awal.ip, { coba: 3, tungguMs: 30000, matiMs: 12000 });
    console.log('hasil rotasi:', JSON.stringify(r));
  }

  // 3. Buat room baru dengan TikTok
  const nama = 'tamu-tt-' + Math.random().toString(36).slice(2, 6);
  const uid = await rooms.ensureRoom(DEV, nama, farm.APPS.tiktok);
  console.log('room baru:', uid, nama);

  // 4. Clear data TikTok di room baru (room Android clonable — data room baru biasanya bersih,
  //    tapi pastikan dengan pm clear untuk user itu bila memungkinkan)
  console.log('SIAP. Jalankan: node run-tt-create.js', DEV);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
