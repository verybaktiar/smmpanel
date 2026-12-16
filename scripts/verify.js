'use strict';
// Verifikasi regresi untuk perbaikan audit 2026-12-04.
// Jalankan: npm test  (atau: node scripts/verify.js)
// Semua uji memakai data sementara dan membersihkannya di akhir.
const fs = require('fs');
const path = require('path');
const os = require('os');
const Database = require('better-sqlite3');
const db = require('../src/db');
const backup = require('../src/backup-system');
const queue = require('../src/queue-manager');

const hasil = [];
function cek(nama, ok, detail = '') {
  hasil.push(ok);
  console.log(`${ok ? 'OK  ' : 'GAGAL'} ${nama}${detail ? ' — ' + detail : ''}`);
}

// Skema DDL di db.js harus cocok dengan kolom aktual database: kolom yang
// diminta kode tapi tidak ada di DB lama = crash saat fitur dipakai.
function ujiSkema() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'db.js'), 'utf8');
  const m = /db\.exec\(`([\s\S]*?)`\)/.exec(src);
  const mem = new Database(':memory:');
  mem.exec(m[1]);
  const real = new Database(path.join(__dirname, '..', 'database.db'), { readonly: true });
  const tabel = mem.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  const beda = [];
  for (const { name } of tabel) {
    const ekspektasi = mem.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
    const aktual = real.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
    const kurang = ekspektasi.filter((c) => !aktual.includes(c));
    if (kurang.length) beda.push(`${name}: ${kurang.join(', ')}`);
  }
  mem.close(); real.close();
  cek('skema DDL cocok dengan database', beda.length === 0, beda.join(' | '));
}

async function seedAkun() {
  const n = (await db.rawAll('SELECT COUNT(*) AS c FROM accounts'))[0].c;
  if (n > 0) {
    return { id: (await db.rawAll('SELECT id FROM accounts ORDER BY id LIMIT 1'))[0].id, created: false };
  }
  // DB kosong (mis. CI): buat akun sementara agar foreign key tes terpenuhi.
  await db.run(`INSERT INTO accounts (name, email, password_enc) VALUES ('verify-temp', 'verify@example.test', 'x')`);
  const id = (await db.rawAll(`SELECT id FROM accounts WHERE name = 'verify-temp'`))[0].id;
  return { id, created: true };
}

async function ujiDb(accId) {
  // Transaksi rollback bersih
  const before = (await db.rawAll('SELECT COUNT(*) AS c FROM account_events'))[0].c;
  await db.transaction(async () => {
    db.run(`INSERT INTO account_events (account_id, platform, event) VALUES (?, 'fb', 'verify-rollback')`, [accId]);
    throw new Error('rollback');
  }).catch(() => {});
  const after = (await db.rawAll('SELECT COUNT(*) AS c FROM account_events'))[0].c;
  cek('transaksi rollback bersih', before === after);

  // Tulisan persist + rawAll UPDATE
  await db.run(`INSERT INTO probe_history (ip, verdict) VALUES ('203.0.113.77', 'verify-persist')`);
  const rows = await db.rawAll(`SELECT id FROM probe_history WHERE verdict = 'verify-persist'`);
  if (rows.length) db.run('DELETE FROM probe_history WHERE id = ?', [rows[0].id]);
  cek('tulisan persist & id terbaca', rows.length === 1);

  await db.run(`INSERT INTO smm_like_orders (name, post_url, target_likes, status) VALUES ('VERIFY-DB', 'https://contoh.test/v', 1, 'running')`);
  const orderId = (await db.rawAll('SELECT last_insert_rowid() AS id'))[0].id;
  await db.run(`INSERT INTO smm_like_executions (order_id, account_id) VALUES (?, ?)`, [orderId, accId]);
  const execId = (await db.rawAll('SELECT last_insert_rowid() AS id'))[0].id;

  // Klaim atomik eksekusi: dua klaim, satu menang
  const k1 = await db.markSmmLikeExecutionRunning(execId);
  const k2 = await db.markSmmLikeExecutionRunning(execId);
  cek('klaim atomik eksekusi', k1 === true && k2 === false);

  // Transaksional + recount order
  await db.updateSmmExecutionStatus(execId, 'completed', null);
  const ord = (await db.rawAll('SELECT status, completed_likes FROM smm_like_orders WHERE id = ?', [orderId]))[0];
  cek('update eksekusi + recount order sinkron', ord.status === 'completed' && ord.completed_likes === 1);

  // Klaim Gmail atomik + release
  const email = `verify-${Date.now()}@example.test`;
  await db.run('INSERT INTO gmail_pool (email, password_enc, status) VALUES (?, ?, ?)', [email, 'x', 'available']);
  const gid = (await db.rawAll('SELECT id FROM gmail_pool WHERE email = ?', [email]))[0].id;
  const g1 = await db.claimGmailForSignup(gid, 'ig');
  const g2 = await db.claimGmailForSignup(gid, 'ig');
  await db.releaseGmailClaim(gid, 'ig');
  const g3 = (await db.rawAll('SELECT status FROM gmail_pool WHERE id = ?', [gid]))[0].status;
  cek('klaim Gmail atomik + release', g1.ok && !g2.ok && g3 === 'available');

  await db.run('DELETE FROM smm_like_executions WHERE order_id = ?', [orderId]);
  await db.run('DELETE FROM smm_like_orders WHERE id = ?', [orderId]);
  await db.run('DELETE FROM gmail_pool WHERE id = ?', [gid]);
}

async function ujiQueue(accId) {
  await db.run(`INSERT INTO smm_like_orders (name, post_url, target_likes, status) VALUES ('VERIFY-QUEUE', 'https://contoh.test/q', 1, 'running')`);
  const orderId = (await db.rawAll('SELECT last_insert_rowid() AS id'))[0].id;
  await db.run(`INSERT INTO smm_like_executions (order_id, account_id, status, error_message, retry_count) VALUES (?, ?, 'failed', 'verify', 1)`, [orderId, accId]);
  await queue.processSmmOrder(orderId, 2);
  const a = (await db.rawAll('SELECT status, completed_likes FROM smm_like_orders WHERE id = ?', [orderId]))[0];
  cek('order 0 sukses → failed (bukan completed)', a.status === 'failed' && a.completed_likes === 0, JSON.stringify(a));

  // pause → resume → cancel (kolom skema)
  let ok = true, detail = '';
  try {
    await db.run(`UPDATE smm_like_orders SET status = 'running' WHERE id = ?`, [orderId]);
    await db.pauseSmmLikeOrder(orderId);
    const p = (await db.rawAll('SELECT status FROM smm_like_orders WHERE id = ?', [orderId]))[0];
    if (p.status !== 'paused') { ok = false; detail = 'pause ' + JSON.stringify(p); }
    await db.resumeSmmLikeOrder(orderId);
    await db.cancelSmmLikeOrder(orderId);
    const c = (await db.rawAll('SELECT status, cancelled_at FROM smm_like_orders WHERE id = ?', [orderId]))[0];
    if (c.status !== 'cancelled' || !c.cancelled_at) { ok = false; detail += ' cancel ' + JSON.stringify(c); }
  } catch (e) { ok = false; detail = e.message; }
  cek('pause → resume → cancel tanpa error skema', ok, detail);

  await db.run('DELETE FROM smm_like_executions WHERE order_id = ?', [orderId]);
  await db.run('DELETE FROM smm_like_orders WHERE id = ?', [orderId]);
}

async function ujiRestore() {
  const sebelum = (await db.rawAll('SELECT COUNT(*) AS c FROM accounts'))[0].c;
  const nama = `verify-restore-${Date.now()}`;
  const dir = path.join(__dirname, '..', 'backups', nama);
  fs.mkdirSync(dir, { recursive: true });
  try { db.run('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {}
  fs.copyFileSync(process.env.DB_PATH || path.join(__dirname, '..', 'database.db'), path.join(dir, 'database.db'));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ items: ['database.db'] }));
  // Catat salinan pengaman yang sudah ada sebelumnya agar bisa dibedakan.
  const root = path.join(__dirname, '..');
  const sebelumFiles = fs.readdirSync(root).filter((f) => /^database\.backup\.\d/.test(f));
  let r = null;
  try { r = await backup.restoreBackup(nama); } catch (e) { cek('restore pada proses hidup', false, e.message); }
  const sesudah = (await db.rawAll('SELECT COUNT(*) AS c FROM accounts'))[0].c;
  cek('restore pada proses hidup', r && r.success && sebelum === sesudah, `${sebelum} → ${sesudah}`);
  fs.rmSync(dir, { recursive: true, force: true });
  // Hapus salinan pengaman yang dibuat oleh restore uji (bukan milik user).
  for (const f of fs.readdirSync(root)) {
    if (/^database\.backup\.\d/.test(f) && !sebelumFiles.includes(f)) {
      try { fs.rmSync(path.join(root, f), { force: true }); } catch (e) { /* abaikan */ }
    }
  }
}

async function main() {
  await db.load();
  const seed = await seedAkun();
  ujiSkema();
  await ujiDb(seed.id);
  await ujiQueue(seed.id);
  await ujiRestore();
  if (seed.created) {
    await db.run('DELETE FROM account_events WHERE account_id = ?', [seed.id]);
    await db.run('DELETE FROM accounts WHERE id = ?', [seed.id]);
  }
  try { db.run('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) {}
  const gagal = hasil.filter((x) => !x).length;
  console.log(`\nRINGKASAN: ${hasil.length - gagal}/${hasil.length} lolos`);
  db.close();

  // Suite agent (sanitizer + lapisan data) memakai DB sementaranya sendiri dan
  // keluar dengan kode sendiri; dijalankan setelah DB utama ditutup.
  if (gagal === 0) {
    const { spawnSync } = require('child_process');
    const nodeExe = process.execPath;
    const a = spawnSync(nodeExe, [path.join(__dirname, 'test-agent-sanitize.js')], { encoding: 'utf8' });
    process.stdout.write(a.stdout || '');
    if (a.status !== 0) process.exit(1);
    const b = spawnSync(nodeExe, [path.join(__dirname, 'test-agent-store.js')], {
      encoding: 'utf8',
      env: { ...process.env, DB_PATH: path.join(os.tmpdir(), `verify-agent-${Date.now()}.db`) },
    });
    process.stdout.write(b.stdout || '');
    if (b.status !== 0) process.exit(1);
  }
  process.exit(gagal ? 1 : 0);
}
main().catch((e) => { console.error('ERROR:', e); process.exit(1); });
