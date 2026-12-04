'use strict';
// Orkestra farm-HP tahap 1: antrean kerja per device via file JSON.
// Kenapa file, bukan DB: server dan worker proses terpisah dengan DB in-memory
// masing-masing; file dibaca segar tiap akses sehingga tak ada state basi.
// 1 device = 1 kerjaan aktif. Cooldown create 24 jam per device (aturan besi).
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'farm-jobs');
const COOLDOWN_MS = 24 * 3600 * 1000;

function ensureDir() { fs.mkdirSync(DIR, { recursive: true }); }
function jobPath(id) { return path.join(DIR, `${String(id).replace(/[^a-zA-Z0-9_-]/g, '')}.json`); }
function lastPath(deviceId) { return path.join(DIR, `last-${String(deviceId).replace(/[^a-zA-Z0-9_-]/g, '')}.json`); }
function denyutPath(deviceId) { return path.join(DIR, `denyut-${String(deviceId).replace(/[^a-zA-Z0-9_-]/g, '')}.json`); }
// Hanya file job: `last-` (cooldown), `arsip-` (arsip), `denyut-` (riwayat denyut).
const fileJob = (n) => n.endsWith('.json') && !n.startsWith('last-') && !n.startsWith('arsip-') && !n.startsWith('denyut-');

function readJson(f, fb) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return fb; } }
function writeJson(f, o) { ensureDir(); fs.writeFileSync(f, JSON.stringify(o, null, 2)); }

function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

// Status device: idle | working (+ alasan bila terkunci cooldown)
function deviceState(deviceId) {
  ensureDir();
  // Job yatim (sopirnya sudah mati) tidak boleh mengunci device selamanya:
  // setiap pemeriksaan status device menyapu dulu job yang jelas tak berjalan.
  reapStale();
  const files = fs.readdirSync(DIR).filter(fileJob);
  for (const f of files) {
    const j = readJson(path.join(DIR, f), null);
    if (j && j.deviceId === deviceId && (j.status === 'queued' || j.status === 'working')) {
      return { state: 'working', jobId: j.id };
    }
    // Grace 60 dtk: sopir butuh ≤15 dtk untuk sadar & keluar setelah cancel.
    // Tanpa ini device langsung idle dan job baru bisa menabrak sopir lama.
    if (j && j.deviceId === deviceId && j.status === 'cancelled'
      && j.updated_at && Date.now() - new Date(j.updated_at).getTime() < 60000) {
      return { state: 'working', jobId: j.id };
    }
  }
  const last = readJson(lastPath(deviceId), null);
  if (last && last.at && Date.now() - last.at < COOLDOWN_MS) {
    const sisa = Math.ceil((COOLDOWN_MS - (Date.now() - last.at)) / 3600000);
    return { state: 'locked', reason: `cooldown create, sisa ~${sisa} jam` };
  }
  return { state: 'idle' };
}

function queueJob(deviceId, platform, payload) {
  deviceId = String(deviceId || '').trim();
  platform = String(platform || '').trim().toLowerCase();
  if (!deviceId) return { error: 'deviceId wajib.' };
  if (!['ig', 'fb', 'tiktok'].includes(platform)) return { error: 'platform harus ig/fb/tiktok.' };
  payload = payload || {};
  const st = deviceState(deviceId);
  // Job nav-only (tes navigasi tanpa submit) TIDAK membakar reputasi platform,
  // jadi boleh jalan walau device masih cooldown create — proteksi sesungguhnya
  // ditegakkan sopir di mode --go (cek lastCreate + konfirmasi eksplisit).
  const navOnly = !!payload.navOnly;
  if (st.state !== 'idle' && !(navOnly && st.state === 'locked')) {
    return { error: st.state === 'locked' ? st.reason : `HP sibuk (job ${st.jobId}). Antre? tunggu selesai.` };
  }
  const job = {
    id: newId(), deviceId, platform, payload: payload || {},
    status: 'queued', step: 0, total: 9, note: 'menunggu sopir',
    steps: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  };
  writeJson(jobPath(job.id), job);
  return job;
}

function listJobs(deviceId, limit = 50) {
  ensureDir();
  const out = [];
  for (const f of fs.readdirSync(DIR).filter(fileJob)) {
    const j = readJson(path.join(DIR, f), null);
    if (j && (!deviceId || j.deviceId === deviceId)) out.push(j);
  }
  out.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));    // Panel perlu tahu sopirnya masih ada atau tidak, bukan cuma PID-nya:
    // `hidup` dihitung dari proses, `denyut_ms` dari denyut terakhir.
    return out.slice(0, limit).map((j) => {
      const r = j.runner;
      return {
        ...j,
        steps: undefined,
        runner: r && {
          ...r,
          hidup: pidHidup(r.pid),
          denyut_ms: Math.max(0, Date.now() - new Date(r.heartbeat_at || r.started_at || 0).getTime()),
        },
      };
    }); // ringkas, detail via getJob
}

function getJob(id) { return readJson(jobPath(id), null); }

function saveJob(job) { job.updated_at = new Date().toISOString(); writeJson(jobPath(job.id), job); return job; }

function reportStep(id, step, total, status, note) {
  const job = getJob(id);
  if (!job) return { error: 'job tak ketemu.' };
  if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') return { error: `job sudah ${job.status}.` };
  job.status = 'working';
  job.step = Number(step) || job.step;
  if (Number(total) > 0) job.total = Number(total);
  job.note = String(note || status || '').slice(0, 320);
  job.steps.push({ step: job.step, status: String(status || ''), note: job.note, at: new Date().toISOString() });
  if (job.steps.length > 60) job.steps = job.steps.slice(-60);
  return saveJob(job);
}

function finishJob(id, ok, note) {
  const job = getJob(id);
  if (!job) return { error: 'job tak ketemu.' };
  // Job yang dibatalkan operator jangan ditimpa sopir yang telat sadar.
  if (job.status === 'cancelled') return job;
  job.status = ok ? 'done' : 'failed';
  job.note = String(note || '').slice(0, 320);
  saveJob(job);
  // Create sukses = catat waktu untuk cooldown 24 jam device ini.
  // Nav-only TIDAK create — tidak memicu cooldown.
  if (ok && !(job.payload && job.payload.navOnly)
    && (job.platform === 'ig' || job.platform === 'fb' || job.platform === 'tiktok')) {
    writeJson(lastPath(job.deviceId), { at: Date.now(), jobId: job.id, platform: job.platform });
  }
  // Job sukses berarti egress mesin benar-benar lolos allowlist tmailor. Simpan
  // IP-nya sebagai acuan supaya panel bisa memperingatkan lebih awal ketika IP
  // publik berganti, bukan menunggu job berikutnya gagal IpNotAllowed.
  if (ok && !(job.payload && job.payload.navOnly)) {
    require('./egress-guard').catatSukses(job);
  }
  return job;
}

// ── Penjaga sopir mati ──────────────────────────────────────────────────────
// Sopir bisa berhenti tanpa pernah menulis status akhir: proses dibunuh, OOM,
// terminal ditutup. Job-nya lalu tertinggal "working" dan mengunci device
// selamanya. Sopir mendaftarkan PID + denyut tiap 15 dtk; job seperti itu
// ditutup sebagai gagal, baik karena PID-nya hilang maupun denyutnya diam.
const DENYUT_BASI_MS = 45000;    // 3x denyut 15 dtk: macet, bukan sekadar sibuk
const TANPA_RUNNER_MS = 120000;  // job "working" versi lama yang tak mendaftar

function pidHidup(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try { process.kill(n, 0); return true; }
  // Windows: proses sistem bisa menolak sinyal 0 walau hidup.
  catch (e) { return !!(e && e.code === 'EPERM'); }
}

function attachRunner(id, pid) {
  const job = getJob(id);
  if (!job) return { error: 'job tak ketemu.' };
  const now = new Date().toISOString();
  job.runner = { pid: Number(pid), started_at: now, heartbeat_at: now };
  return saveJob(job);
}

function heartbeat(id, pid) {
  const job = getJob(id);
  if (!job || !job.runner || Number(job.runner.pid) !== Number(pid)) return null;
  if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') return null;
  const sekarang = Date.now();
  const sebelumnya = new Date(job.runner.heartbeat_at || job.runner.started_at || sekarang).getTime();
  const jarak = Math.max(0, sekarang - sebelumnya);
  job.runner.jarak_ms = jarak;
  job.runner.riwayat = [...(job.runner.riwayat || []), { at: new Date(sekarang).toISOString(), ms: jarak }].slice(-24);
  job.runner.heartbeat_at = new Date(sekarang).toISOString();
  const simpan = saveJob(job);
  catatDenyut(job.deviceId, jarak, sekarang);
  return simpan;
}

// ── Riwayat denyut per HP ────────────────────────────────────────────────────
// Disimpan per device, bukan per job, supaya pola macet berulang pada satu HP
// tetap kelihatan walau job-nya sudah berganti-ganti.
const DENYUT_RIWAYAT_MAKS = 30;

function catatDenyut(deviceId, ms, pada = Date.now(), jenis = 'denyut') {
  if (!deviceId) return null;
  const f = denyutPath(deviceId);
  const isi = readJson(f, { deviceId, riwayat: [] });
  isi.deviceId = deviceId;
  isi.riwayat = [...(isi.riwayat || []), { at: new Date(pada).toISOString(), ms: Math.max(0, Number(ms) || 0), jenis }]
    .slice(-DENYUT_RIWAYAT_MAKS);
  writeJson(f, isi);
  return isi;
}

function denyutDevice(deviceId) { return readJson(denyutPath(deviceId), { deviceId, riwayat: [] }); }

/**
 * Ringkasan pola macet semua HP untuk halaman Fleet: berapa kali sopir hilang
 * atau diam, kapan terakhir, dan seberapa panjang jeda terburuknya — supaya HP
 * yang berulang bermasalah kelihatan tanpa membuka kartu job satu per satu.
 */
/**
 * IP HP terakhir yang dicatat sopir (`payload.ipHp`) per device — IP kartu SIM
 * saat pendaftaran terakhir, bukan IP mesin panel.
 */
function ipHpTerakhir() {
  ensureDir();
  const peta = {};
  for (const f of fs.readdirSync(DIR).filter(fileJob)) {
    const j = readJson(path.join(DIR, f), null);
    const ip = j && j.payload && j.payload.ipHp;
    if (!ip || !ip.ip || !j.deviceId) continue;
    const waktu = new Date(ip.at || j.created_at || 0).getTime();
    if (!peta[j.deviceId] || waktu > peta[j.deviceId].waktu) {
      peta[j.deviceId] = { ...ip, jobId: j.id, waktu };
    }
  }
  return peta;
}

// IP kartu SIM HP *saat ini*, dibaca langsung dari HP — bukan dari job lama.
// Disimpan 20 dtk per device supaya penyegaran Fleet tiap 15 dtk tidak menembak
// curl ke HP terus-menerus, dan pembacaan yang sedang jalan dipakai bersama.
const ipKiniCache = new Map();
const ipKiniJalan = new Map();
const IP_KINI_TTL_MS = 20000;

function ipKini(deviceId, { ttlMs = IP_KINI_TTL_MS, maksTungguMs = 8000 } = {}) {
  const tersimpan = ipKiniCache.get(deviceId);
  if (tersimpan && Date.now() - tersimpan.dibaca < ttlMs) return Promise.resolve(tersimpan);
  if (ipKiniJalan.has(deviceId)) return ipKiniJalan.get(deviceId);
  const { ipHpSekarang } = require('./hp-ip');
  const kosong = (gagal) => ({ ip: null, isp: null, kota: null, dibaca: Date.now(), gagal });
  const kerja = ipHpSekarang(deviceId)
    .then((ip) => {
      const isi = ip ? { ...ip, dibaca: Date.now(), gagal: null } : kosong('curl di HP gagal');
      ipKiniCache.set(deviceId, isi);
      return isi;
    })
    .catch((e) => {
      const isi = kosong(e.message);
      ipKiniCache.set(deviceId, isi);
      return isi;
    })
    .finally(() => ipKiniJalan.delete(deviceId));
  const batas = new Promise((r) => setTimeout(() => r(kosong('baca IP kini timeout')), maksTungguMs));
  const hasil = Promise.race([kerja, batas]);
  ipKiniJalan.set(deviceId, hasil);
  return hasil;
}

function denyutRingkas() {
  ensureDir();
  const ipPeta = ipHpTerakhir();
  const hasil = [];
  for (const f of fs.readdirSync(DIR).filter((n) => n.startsWith('denyut-') && n.endsWith('.json'))) {
    const isi = readJson(path.join(DIR, f), null);
    if (!isi || !isi.deviceId) continue;
    const riwayat = isi.riwayat || [];
    const macet = riwayat.filter((x) => x.jenis === 'macet');
    const terakhir = macet[macet.length - 1];
    hasil.push({
      deviceId: isi.deviceId,
      sampel: riwayat.length,
      macet: macet.length,
      terakhir_macet: terakhir ? terakhir.at : null,
      jarak_terburuk_ms: riwayat.reduce((m, x) => Math.max(m, x.ms || 0), 0),
      riwayat: riwayat.slice(-14),
      ipHp: ipPeta[isi.deviceId]
        ? { ip: ipPeta[isi.deviceId].ip, isp: ipPeta[isi.deviceId].isp || null, kota: ipPeta[isi.deviceId].kota || null, at: ipPeta[isi.deviceId].at || null }
        : null,
    });
  }
  return hasil.sort((a, b) => b.macet - a.macet || b.jarak_terburuk_ms - a.jarak_terburuk_ms);
}

/**
 * Tutup job yang sopirnya jelas sudah tidak ada. Aman dipanggil kapan pun:
 * hanya menyentuh job yang statusnya masih berjalan, dan job yang sudah
 * selesai/dibatalkan tidak pernah ditimpa.
 */
function reapStale({ denyutMs = DENYUT_BASI_MS, tanpaRunnerMs = TANPA_RUNNER_MS } = {}) {
  ensureDir();
  const hasil = [];
  const sekarang = Date.now();
  for (const f of fs.readdirSync(DIR).filter(fileJob)) {
    const job = readJson(path.join(DIR, f), null);
    if (!job || (job.status !== 'working' && job.status !== 'queued')) continue;
    let alasan = '';
    if (job.status === 'working' && job.runner && job.runner.pid) {
      if (!pidHidup(job.runner.pid)) {
        alasan = `sopir PID ${job.runner.pid} berhenti tanpa menulis status`;
      } else {
        const denyut = new Date(job.runner.heartbeat_at || job.runner.started_at || 0).getTime();
        if (sekarang - denyut > denyutMs) {
          alasan = `denyut sopir PID ${job.runner.pid} diam ${Math.round((sekarang - denyut) / 1000)} dtk`;
        }
      }
    } else if (job.status === 'working') {
      const diam = sekarang - new Date(job.updated_at || job.created_at || 0).getTime();
      if (diam > tanpaRunnerMs) alasan = `job "working" tanpa sopir terdaftar dan diam ${Math.round(diam / 60000)} menit`;
    }
    if (!alasan) continue;
    // Pola macet per HP dicatat di luar job, jadi HP yang berulang kali diam
    // tetap kelihatan di grafik walau job-nya sudah berganti.
    catatDenyut(job.deviceId, (job.runner && job.runner.jarak_ms) || 0, Date.now(), 'macet');
    finishJob(job.id, false, `ditandai gagal otomatis: ${alasan}`);
    hasil.push({ id: job.id, deviceId: job.deviceId, alasan });
  }
  return hasil;
}

// Waktu create terakhir per device (untuk guard di sopir mode --go & UI badge).
function lastCreate(deviceId) { return readJson(lastPath(deviceId), null); }

// Tempel OTP (dari manusia via UI atau auto-poll mail worker) ke payload job.
function appendOtp(jobId, code) {
  const job = getJob(jobId);
  if (!job) return { error: 'job tak ketemu.' };
  job.payload = { ...(job.payload || {}), otp: String(code).replace(/\D/g, '').slice(0, 8) };
  return saveJob(job);
}

// Nomor HP dari panel (diketik operator di frontend, SISTEM yang mengetik ke HP).
// Driver langkah 7 mem-poll payload.phone tiap 15 dtk lalu mengetiknya via ADB.
function appendPhone(jobId, phone) {
  const job = getJob(jobId);
  if (!job) return { error: 'job tak ketemu.' };
  job.payload = { ...(job.payload || {}), phone: String(phone).replace(/[^\d+]/g, '').slice(0, 18) };
  return saveJob(job);
}

// Batalkan job dari panel (tombol Stop). Sopir yang masih jalan memeriksa
// status ini tiap langkah / tiap poll lalu berhenti sendiri (≤15 dtk).
function cancelJob(id, note) {
  const job = getJob(id);
  if (!job) return { error: 'job tak ketemu.' };
  if (job.status === 'done' || job.status === 'failed') return { error: `job sudah ${job.status}.` };
  job.status = 'cancelled';
  job.note = String(note || 'dibatalkan operator').slice(0, 200);
  return saveJob(job);
}

function jobsRoot() { ensureDir(); return DIR; }

module.exports = { deviceState, queueJob, listJobs, getJob, saveJob, reportStep, finishJob, lastCreate, appendOtp, appendPhone, cancelJob, jobsRoot, COOLDOWN_MS, attachRunner, heartbeat, reapStale, pidHidup, catatDenyut, denyutDevice, denyutRingkas, ipHpTerakhir, ipKini };
