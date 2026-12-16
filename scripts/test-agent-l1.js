'use strict';

/**
 * Uji L1 observer end-to-end: sisip kegagalan sintetis, jalankan runOnce,
 * pastikan insiden + diagnosis terbentuk. Memanggil Lucif sungguhan (1-2 kali).
 *
 * DB sementara; database asli tidak disentuh.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-l1-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.NODE_ENV = 'development';

const db = require('../src/db');
const { createAgentRepo } = require('../src/agent-store');
const { runOnce, buildUserPrompt } = require('../src/agent-observer');
const { sanitizeForPrompt } = require('../src/agent-sanitize');

let pass = 0;
let fail = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`OK   ${name}`);
    pass += 1;
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message}`);
    fail += 1;
  }
}

(async () => {
  await db.waitReady();
  const repo = createAgentRepo(db);

  // Data uji: akun + kegagalan realistis (password palsu).
  await db.run(
    `INSERT INTO accounts (name, email, password_enc, platform, status)
     VALUES ('akun-uji', 'uji***@gmail.com', 'x', 'fb', 'active')`,
  );
  const accId = (await db.rawAll(`SELECT id FROM accounts WHERE name = 'akun-uji'`))[0].id;

  await db.run(
    `INSERT INTO post_log (account_id, status, message) VALUES (?, 'login_failed', 'login gagal: challenge required, cek email untuk kode verifikasi')`,
    [accId],
  );
  await db.run(
    `INSERT INTO post_log (account_id, status, message) VALUES (?, 'like_failed', 'like gagal: proxy 103.150.20.5 connection timeout 30000ms')`,
    [accId],
  );

  await check('runOnce menemukan 2 kegagalan menjadi 2 insiden', async () => {
    const r = await runOnce(repo, db, { limit: 10 });
    assert.strictEqual(r.incidents, 2, JSON.stringify(r));
    assert.strictEqual(r.diagnosed, 2, JSON.stringify(r));
    assert(!r.errors?.length, 'ada error: ' + JSON.stringify(r.errors));
  });

  await check('siklus kedua tidak mengulang data lama', async () => {
    const r = await runOnce(repo, db, { limit: 10 });
    assert.strictEqual(r.incidents, 0, JSON.stringify(r));
  });

  await check('diagnosis tersimpan dengan kategori valid', async () => {
    const rows = await db.rawAll(
      `SELECT d.hypothesis, d.confidence, d.category, d.model, d.tokens_in
       FROM agent_diagnoses d JOIN agent_incidents i ON i.id = d.incident_id
       WHERE i.error_code LIKE 'login%'`,
    );
    const d = rows[0];
    assert(d, 'diagnosis login tidak ada');
    const allowed = ['proxy', 'credential', 'captcha', 'rate_limit', 'device', 'ui_change', 'network', 'unknown'];
    assert(allowed.includes(d.category), 'kategori di luar daftar: ' + d.category);
    assert(d.confidence >= 0 && d.confidence <= 1, 'confidence di luar 0..1');
    assert(d.hypothesis.length > 30, 'hipotesis terlalu pendek');
    assert(d.tokens_in > 0, 'token input tidak tercatat');
  });

  await check('prompt tidak mengandung password', async () => {
    const prompt = buildUserPrompt({
      run_kind: 'login',
      platform: 'fb',
      account: 'akun-uji',
      error_code: 'login_failed',
      occurrences: 1,
      sample_log: `password=Sup3rS3cret! c_user=100012345678 email budi.santoso@gmail.com challenge required`,
    });
    assert(!prompt.includes('Sup3rS3cret!'), 'password lolos ke prompt');
    assert(!prompt.includes('100012345678'), 'c_user lolos ke prompt');
    assert(!prompt.includes('budi.santoso@gmail.com'), 'email lolos ke prompt');
  });

  await check('kill switch menghentikan siklus tanpa memanggil LLM', async () => {
    await repo.updateSettings({ kill_switch: 1 });
    const r = await runOnce(repo, db, { limit: 10 });
    assert(r.skipped, 'harusnya skip');
    assert.match(r.skipped, /kill switch/);
    await repo.updateSettings({ kill_switch: 0 });
  });

  console.log(`\nRINGKASAN agent-l1: ${pass}/${pass + fail} lolos`);
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  if (fail > 0) process.exit(1);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
