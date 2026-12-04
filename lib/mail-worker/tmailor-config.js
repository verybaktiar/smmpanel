'use strict';
// Pengaturan tmailor yang bisa diubah operator dari panel tanpa restart server.
// Urutan nilai: config/tmailor.json lalu variabel .env (TMAILOR_API_KEY,
// TMAILOR_TIMEOUT). File berisi API key, jadi tidak pernah dikirim balik ke
// browser dan tidak masuk repo.
const fs = require('fs');
const path = require('path');

const FILE = process.env.TMAILOR_CONFIG_FILE
  ? path.resolve(process.env.TMAILOR_CONFIG_FILE)
  : path.join(__dirname, '..', '..', 'config', 'tmailor.json');

const DEFAULT_TIMEOUT_MS = 20000;
// Dua jalur: `api` memakai API key resmi (tunduk allowlist IP tmailor), `web`
// membuka halaman tmailor.com di browser headless (tanpa key, tanpa allowlist).
const MODES = ['api', 'web'];

let cache = null; // { mtimeMs, data } — file dibaca ulang hanya saat berubah

function readFile() {
  try {
    const stat = fs.statSync(FILE);
    if (cache && cache.mtimeMs === stat.mtimeMs) return cache.data;
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const clean = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    cache = { mtimeMs: stat.mtimeMs, data: clean };
    return clean;
  } catch (e) {
    // File dihapus = kembali ke .env. Cache lama harus ikut dibuang, bukan
    // dipakai lagi sampai server restart.
    if (e.code === 'ENOENT') { cache = null; return {}; }
    console.warn(`[tmailor-config] ${FILE} tidak terbaca: ${e.message}`);
    return cache ? cache.data : {};
  }
}

function normalizeTimeoutMs(value) {
  if (value === '' || value == null) return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 3000 || n > 120000) {
    throw new Error('Batas tunggu harus antara 3000 dan 120000 ms (3 sampai 120 detik).');
  }
  return Math.round(n);
}

function normalizeMode(value) {
  const v = String(value == null ? '' : value).trim().toLowerCase();
  if (!v) return '';
  if (!MODES.includes(v)) throw new Error('Jalur tmailor harus "api" atau "web".');
  return v;
}

function normalizeKey(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (/\s/.test(raw)) throw new Error('API key tidak boleh berisi spasi.');
  if (raw.length > 500) throw new Error('API key terlalu panjang (maks 500 karakter).');
  return raw;
}

function safe(fn, value) {
  try { return fn(value); } catch (e) { return 0; }
}

function load() {
  const file = readFile();
  // File yang diedit manual bisa berisi nilai tidak valid; satu baris salah
  // tidak boleh mematikan temp-mail, nilai berikutnya yang sah tetap dipakai.
  const fileKey = safe(normalizeKey, file.apiKey) || '';
  const envKey = safe(normalizeKey, process.env.TMAILOR_API_KEY) || '';
  const fileTimeout = safe(normalizeTimeoutMs, file.timeoutMs);
  const envTimeout = safe(normalizeTimeoutMs, process.env.TMAILOR_TIMEOUT);
  const fileMode = safe(normalizeMode, file.mode) || '';
  const envMode = safe(normalizeMode, process.env.TMAILOR_MODE) || '';
  return {
    mode: fileMode || envMode || 'api',
    modeSource: fileMode ? 'file' : (envMode ? 'env' : 'default'),
    apiKey: fileKey || envKey,
    timeoutMs: fileTimeout || envTimeout || DEFAULT_TIMEOUT_MS,
    keySource: fileKey ? 'file' : (envKey ? 'env' : 'none'),
    timeoutSource: fileTimeout ? 'file' : (envTimeout ? 'env' : 'default'),
  };
}

function apiKey() { return load().apiKey; }
function timeoutMs() { return load().timeoutMs; }
function mode() { return load().mode; }

function maskKey(key) {
  const s = String(key || '');
  if (!s) return '';
  if (s.length < 12) return '••••';
  return `${s.slice(0, 3)}…${s.slice(-4)}`;
}

function publicConfig() {
  const cfg = load();
  return {
    // Jalur web tidak butuh key, jadi panel tetap menandai "siap dipakai".
    configured: cfg.mode === 'web' || !!cfg.apiKey,
    mode: cfg.mode,
    modeSource: cfg.modeSource,
    hasKey: !!cfg.apiKey,
    keySource: cfg.keySource,
    keyHint: maskKey(cfg.apiKey),
    timeoutMs: cfg.timeoutMs,
    timeoutSource: cfg.timeoutSource,
    file: path.relative(path.join(__dirname, '..', '..'), FILE).replace(/\\/g, '/'),
  };
}

// Simpan hanya field yang dikirim. clearKey mengembalikan pemakaian ke .env.
function save(patch = {}) {
  const next = { ...readFile() };
  if (patch.clearKey === true) {
    delete next.apiKey;
  } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    next.apiKey = normalizeKey(patch.apiKey);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'timeoutMs')) {
    const v = normalizeTimeoutMs(patch.timeoutMs);
    if (v) next.timeoutMs = v;
    else delete next.timeoutMs;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'mode')) {
    const m = normalizeMode(patch.mode);
    if (m) next.mode = m;
    else delete next.mode;
  }

  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, FILE);
  cache = null;
  return publicConfig();
}

module.exports = { load, apiKey, timeoutMs, mode, publicConfig, save, normalizeTimeoutMs, normalizeMode, FILE };
