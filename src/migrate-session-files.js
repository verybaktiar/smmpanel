'use strict';
/* Migrasi sekali-jalan: enkripsi semua file session lama yang masih polos di
 * sessions/. Isi file TIDAK berubah — hanya format penyimpanan (AES-256-GCM).
 *
 * Jalankan: node src/migrate-session-files.js [--dry-run]
 * Aman dijalankan berulang: file yang sudah terenkripsi dilewati.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const store = require('./session-store');

const SESSIONS_DIR = path.join(__dirname, '..', 'sessions');
const DRY_RUN = process.argv.includes('--dry-run');

// File yang berisi kredensial sensitif dan dipakai panel:
const TARGET_PATTERNS = [
  /^ig-.*\.json$/,          // ig-<user>.json, ig-<user>-loggedin.json, ig-<user>-hp.json
  /^ig-.*\.totp$/,          // kunci 2FA capture
  /^last-create-ig.*\.json$/, // hasil create (berisi password)
  /^login-activation\.json$/, // manifest aktivasi per akun (di subfolder)
];

function isTarget(fileName) {
  return TARGET_PATTERNS.some((re) => re.test(fileName));
}

function isAlreadyEncrypted(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return store.ENC_MARKER in raw && typeof raw.data === 'string';
  } catch (e) {
    return false; // bukan JSON / rusak — perlakukan polos
  }
}

function migrateFile(filePath) {
  if (isAlreadyEncrypted(filePath)) return { skipped: 'sudah-terenkripsi' };
  let obj;
  try {
    obj = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return { skipped: 'bukan-json-valid' };
  }
  if (DRY_RUN) return { migrated: true, dryRun: true };
  store.writeSessionFile(filePath, obj);
  return { migrated: true };
}

function walk(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.isFile() && isTarget(ent.name)) out.push(p);
  }
  return out;
}

(async () => {
  console.log('Migrasi session files → terenkripsi (AES-256-GCM)');
  if (DRY_RUN) console.log('Mode DRY-RUN — tidak ada file yang ditulis.\n');
  const files = walk(SESSIONS_DIR);
  if (!files.length) { console.log('Tidak ada file target di sessions/. Selesai.'); process.exit(0); }
  let migrated = 0, skipped = 0;
  for (const f of files) {
    const rel = path.relative(SESSIONS_DIR, f);
    const r = migrateFile(f);
    if (r.migrated) {
      migrated++;
      console.log(`${DRY_RUN ? '[dry-run] akan migrasi' : 'DIMIGRASI'}: ${rel}`);
    } else { skipped++; console.log(`dilewati (${r.skipped}): ${rel}`); }
  }
  console.log(`\nSelesai: ${migrated} dimigrasi, ${skipped} dilewati, total ${files.length} file.`);
  console.log('Catatan: ENCRYPTION_KEY di .env adalah SATU-SATUNYA kunci — backup di tempat aman.');
  process.exit(0);
})().catch((e) => { console.error('MIGRASI GAGAL:', e.message); process.exit(1); });
