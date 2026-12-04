'use strict';
// IP kartu SIM HP: dibaca dari HP itu sendiri (curl di Android), lalu dirotasi
// lewat mode pesawat bila masih sama dengan IP pendaftaran terakhir.
//
// Dipakai sopir IG/FB/TikTok sebelum data pendaftaran dikirim: yang menentukan
// reputasi akun adalah IP kartu SIM, bukan IP mesin panel. Kalau IP masih sama
// dengan percobaan sebelumnya di HP itu, mode pesawat dinyalakan sebentar
// supaya operator seluler memberi IP baru.
const farm = require('./adb-farm');

const tidur = (ms) => new Promise((r) => setTimeout(r, ms));

/** Ambil ip/isp/kota/negara dari jawaban ipwho.is; null kalau bukan JSON-nya. */
function parseIpHp(teks) {
  const s = String(teks || '');
  const m = /"ip"\s*:\s*"([\d.]+)"/.exec(s);
  if (!m) return null;
  const ambil = (kunci) => {
    const r = new RegExp(`"${kunci}"\\s*:\\s*"([^"]*)"`).exec(s);
    return r ? r[1] : null;
  };
  return {
    ip: m[1],
    isp: ambil('isp'),
    kota: ambil('city'),
    negara: ambil('country'),
    at: new Date().toISOString(),
  };
}

// Dua sumber: ipwho.is memberi ISP/kota, api.ipify.org hanya IP. ipwho.is
// terbukti bisa ditolak operator (curl exit 35 di HP uji), dan job IG/FB butuh
// IP ini untuk memutuskan rotasi — satu endpoint mati tidak boleh berarti
// "IP tak terbaca". Keduanya mengembalikan JSON ber-`"ip"`, jadi satu parser.
const SUMBER_IP = ['https://ipwho.is/', 'https://api.ipify.org?format=json'];

async function ipHpSekarang(deviceId, { coba = 2, jedaMs = 2500 } = {}) {
  for (let putaran = 1; putaran <= coba; putaran++) {
    for (const url of SUMBER_IP) {
      const out = await farm.shell(deviceId, ['shell', 'curl', '-s', '--max-time', '8', url]).catch(() => '');
      const ip = parseIpHp(out);
      if (ip) return ip;
    }
    if (putaran < coba) await tidur(jedaMs);
  }
  return null;
}

// Perintah resmi Android 11+: `cmd connectivity airplane-mode`. Cadangan
// `settings put global` hanya mengubah tanda di sebagian ROM, jadi dipakai
// hanya kalau perintah utama ditolak.
async function setModePesawat(deviceId, nyala) {
  const nilai = nyala ? 'enable' : 'disable';
  const utama = await farm.shell(deviceId, ['shell', 'cmd', 'connectivity', 'airplane-mode', nilai]).catch(() => '');
  if (!/error|exception|unknown|not found|inaccessible/i.test(String(utama))) return true;
  await farm.shell(deviceId, ['shell', 'settings', 'put', 'global', 'airplane_mode_on', nyala ? '1' : '0']).catch(() => {});
  await farm.shell(deviceId, ['shell', 'am', 'broadcast', '-a', 'android.intent.action.AIRPLANE_MODE', '--ez', 'state', nyala ? 'true' : 'false']).catch(() => {});
  return false;
}

/**
 * Prefix /24 (3 oktet pertah) dari IPv4; null kalau bukan IPv4 valid.
 * TikTok memblokir per subnet, bukan per IP — IP baru di subnet yang sama
 * sama berbahayanya dengan IP lama, jadi rotasi harus dievaluasi per /24.
 */
function subnet24(ip) {
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(String(ip || ''));
  return m ? m[1] : null;
}

/**
 * Pastikan IP HP berbeda dari percobaan sebelumnya. Kalau sama: mode pesawat
 * 10 dtk, data dinyalakan lagi, lalu IP dibaca berulang sampai berubah.
 * Perbandingan per SUBNET /24 — IP baru di /24 yang sama dianggap belum
 * berrotasi (mesin risiko TikTok menandai per subnet).
 * Mengembalikan { ipHp, dirotasi, gagal } — `gagal` hanya catatan, bukan alasan
 * menghentikan job: kartu SIM memang tidak selalu memberi IP baru.
 */
async function pastikanIpBaru(deviceId, ipLama, { coba = 2, tungguMs = 45000, matiMs = 10000 } = {}) {
  const awal = await ipHpSekarang(deviceId);
  if (!awal) return { ipHp: null, dirotasi: false, gagal: 'IP HP tak terbaca (curl di HP gagal)' };
  // Lolos hanya bila SUBNET /24 berbeda dari pendaftaran terakhir — IP berubah
  // dalam /24 yang sama tidak dihitung ganti (TikTok menandai per subnet).
  if (!ipLama || subnet24(awal.ip) !== subnet24(ipLama)) return { ipHp: awal, dirotasi: false, gagal: null };

  const subnetLama = subnet24(ipLama);
  const bedaSubnet = (ip) => ip && ip !== ipLama && subnet24(ip) !== subnetLama;
  for (let putaran = 1; putaran <= coba; putaran++) {
    await setModePesawat(deviceId, true);
    await tidur(matiMs);
    await setModePesawat(deviceId, false);
    const batas = Date.now() + tungguMs;
    while (Date.now() < batas) {
      await tidur(5000);
      const baru = await ipHpSekarang(deviceId);
      if (bedaSubnet(baru && baru.ip)) {
        return { ipHp: { ...baru, rotasi: putaran }, dirotasi: true, gagal: null };
      }
    }
  }
  const akhir = await ipHpSekarang(deviceId);
  const sama = Boolean(akhir && akhir.ip === ipLama);
  const samaSubnet = Boolean(akhir && !sama && subnet24(akhir.ip) === subnetLama);
  return {
    ipHp: akhir,
    dirotasi: false,
    gagal: sama
      ? `IP tetap ${ipLama} setelah mode pesawat`
      : samaSubnet
        ? `IP berubah tapi subnet /24 masih sama (${akhir.ip}) — berisiko tetap ditolak TikTok`
        : 'rotasi IP tak terverifikasi',
  };
}

/**
 * Dipanggil sopir tepat sebelum data pendaftaran dikirim: baca IP HP, putar
 * bila masih sama dengan percobaan sebelumnya di HP itu, lalu simpan ke
 * `payload.ipHp` dan tulis satu langkah job supaya terlihat di panel.
 */
async function catatIpHp(jobId, deviceId, { langkah = 1, total = 1 } = {}) {
  const orchestra = require('./farm-orchestra');
  const lama = (orchestra.ipHpTerakhir() || {})[deviceId];
  const hasil = await pastikanIpBaru(deviceId, lama && lama.ip);
  const ipHp = hasil.ipHp;
  if (!ipHp) {
    require('./farm-orchestra').reportStep(jobId, langkah, total, 'ip-hp-gagal', hasil.gagal || 'IP publik HP tak terbaca');
    return hasil;
  }
  const segar = orchestra.getJob(jobId);
  if (segar && segar.status !== 'cancelled') {
    segar.payload = { ...(segar.payload || {}), ipHp };
    orchestra.saveJob(segar);
  }
  const catatan = [ipHp.isp, ipHp.kota].filter(Boolean);
  if (hasil.dirotasi) catatan.push(`diputar via mode pesawat (putaran ${ipHp.rotasi})`);
  if (hasil.gagal) catatan.push(hasil.gagal);
  orchestra.reportStep(jobId, langkah, total, 'ip-hp',
    `IP HP sebelum daftar: ${ipHp.ip}${catatan.length ? ' · ' + catatan.join(' · ') : ''}`);
  return hasil;
}

module.exports = { parseIpHp, ipHpSekarang, setModePesawat, pastikanIpBaru, catatIpHp, subnet24 };
