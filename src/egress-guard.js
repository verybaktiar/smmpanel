'use strict';
// Pengawas allowlist tmailor: bandingkan IP publik mesin sekarang dengan IP yang
// dipakai saat job terakhir sukses. Kalau berubah (IP dinamis, pindah jaringan,
// ganti SIM), allowlist tmailor sudah basi dan job berikutnya akan gagal
// IpNotAllowed. Catatan disimpan sebagai file di farm-jobs/ dengan awalan `last-`
// supaya listJobs dan deviceState tidak menganggapnya job.
const fs = require('fs');
const path = require('path');
const { publicIp } = require('../lib/mail-worker/egress-ip');

const DIR = path.join(__dirname, '..', 'farm-jobs');
const FILE = path.join(DIR, 'last-egress-ip.json');

function baca() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || null; } catch (e) { return null; }
}

function tulis(rec) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(rec, null, 2));
    return true;
  } catch (e) {
    return false;
  }
}

// Perbandingan murni supaya bisa diuji tanpa jaringan.
function bandingkan(sekarang, terakhir) {
  const baru = String(sekarang || '').trim();
  const lama = String((terakhir && terakhir.ip) || '').trim();
  return { berubah: !!(baru && lama && baru !== lama), dari: lama, ke: baru };
}

// Dipanggil saat job sukses: IP yang benar-benar lolos allowlist jadi acuan baru.
async function catatSukses(job) {
  try {
    const ip = await publicIp();
    if (!ip) return null;
    const rec = {
      ip,
      at: new Date().toISOString(),
      jobId: (job && job.id) || null,
      platform: (job && job.platform) || null,
      deviceId: (job && job.deviceId) || null,
    };
    return tulis(rec) ? rec : null;
  } catch (e) {
    return null;
  }
}

async function status(opts) {
  const ip = await publicIp({ force: !!(opts && opts.force) }).catch(() => '');
  const terakhir = baca();
  return { sekarang: ip, terakhir, berubah: bandingkan(ip, terakhir).berubah };
}

// Operator sudah memperbarui allowlist: pakai IP sekarang sebagai acuan, supaya
// peringatan tidak menempel terus padahal masalahnya sudah dibereskan.
async function adopsi() {
  const ip = await publicIp({ force: true }).catch(() => '');
  if (!ip) return { sekarang: '', terakhir: baca(), berubah: false };
  const lama = baca();
  const rec = {
    ip,
    at: new Date().toISOString(),
    jobId: null,
    platform: null,
    deviceId: null,
    dari: (lama && lama.ip) || null,
  };
  tulis(rec);
  return { sekarang: ip, terakhir: rec, berubah: false };
}

module.exports = { status, adopsi, catatSukses, bandingkan, FILE };
