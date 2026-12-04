// Buat job create TikTok via farm-orchestra (persis seperti panel),
// lalu jalankan driver di proses ini.
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const orchestra = require('./src/farm-orchestra');
const rooms = require('./src/adb-rooms');
const farm = require('./src/adb-farm');

(async () => {
  const deviceId = process.argv[2];
  if (!deviceId) { console.error('pemakaian: node run-tt-create.js <deviceId>'); process.exit(1); }
  const devs = await farm.listDevices().catch(() => []);
  if (!devs.some((d) => d.id === deviceId)) { console.error('HP tidak terbaca ADB:', deviceId); process.exit(1); }

  // Logika room seperti panel: cari room kosong, kalau habis janitor + buat baru
  let userRows = await rooms.listRooms(deviceId, farm.APPS.tiktok).catch(() => []);
  let kosong = userRows.find((u) => u.id !== 0 && u.empty);
  let roomBaru = false;
  if (!kosong) {
    const jn = await rooms.janitorSlots(deviceId).catch(() => ({ dibuang: [] }));
    if (jn && jn.dibuang && jn.dibuang.length) console.log('janitor: room dibuang:', jn.dibuang.join(','));
    userRows = await rooms.listRooms(deviceId, farm.APPS.tiktok).catch(() => []);
    kosong = userRows.find((u) => u.id !== 0 && u.empty);
    if (!kosong) {
      const nama = 'tamu-tt-' + Math.random().toString(36).slice(2, 6);
      const uid = await rooms.ensureRoom(deviceId, nama, farm.APPS.tiktok);
      kosong = { id: uid, name: nama, empty: true };
      roomBaru = true;
      console.log('room baru dibuat:', uid, nama);
    }
  }
  const queued = orchestra.queueJob(deviceId, 'tiktok', {
    email: null, tempMail: true, via: 'hp', navOnly: false,
    mode: 'create', manualEmail: null,
    deviceUser: kosong.id,
    deviceUserName: kosong.name,
    roomSementara: roomBaru,
  });
  if (queued.error) { console.error('queueJob:', queued.error); process.exit(1); }
  console.log('job dibuat:', queued.id, 'room', kosong.id, kosong.name, 'log: logs/farm-driver-tiktok-' + queued.id + '.log');
  const args = [path.join(__dirname, 'src', 'farm-driver-tiktok.js'), queued.id, '--go'];
  const child = spawn(process.execPath, args, { cwd: __dirname, windowsHide: true, stdio: 'inherit' });
  child.on('exit', (c) => { console.log('driver exit', c); process.exit(c || 0); });
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
