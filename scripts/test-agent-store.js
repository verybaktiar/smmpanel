'use strict';

/**
 * Uji lapisan data agent: dedupe insiden, idempotency aksi, pagar budget,
 * circuit breaker. Tidak memanggil LLM.
 *
 * Memakai database sementara (DB_PATH) supaya database asli tidak tersentuh.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-test-'));
const tmpDb = path.join(tmpDir, 'test.db');
process.env.DB_PATH = tmpDb;
process.env.NODE_ENV = 'development';

const db = require('../src/db');
const { createAgentRepo } = require('../src/agent-store');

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

  await check('pengaturan default ada', async () => {
    const s = await repo.getSettings();
    assert(s, 'settings tidak ada');
    assert.strictEqual(s.mode, 'shadow');
    assert.strictEqual(Number(s.kill_switch), 0);
  });

  await check('insiden baru tercatat', async () => {
    const r = await repo.recordIncident({ runKind: 'like_order', account: 'pocotre76', errorCode: 'PROXY_TIMEOUT', sampleLog: 'timeout 30s' });
    assert.strictEqual(r.isNew, true);
    assert.strictEqual(r.occurrences, 1);
  });

  await check('insiden sama digabung (bukan duplikat)', async () => {
    const r = await repo.recordIncident({ runKind: 'like_order', account: 'pocotre76', errorCode: 'PROXY_TIMEOUT' });
    assert.strictEqual(r.isNew, false, 'harusnya masuk insiden yang ada');
    assert.strictEqual(r.occurrences, 2);
  });

  await check('akun lain dengan error sama = insiden terpisah', async () => {
    const r = await repo.recordIncident({ runKind: 'like_order', account: 'eko.184', errorCode: 'PROXY_TIMEOUT' });
    assert.strictEqual(r.isNew, true, 'akun berbeda harus insiden sendiri');
  });

  await check('idempotency: aksi sama ditolak kedua kali', async () => {
    const inc = await repo.recordIncident({ runKind: 'farm', account: 'x', errorCode: 'DEVICE_HANG' });
    const planId = repo.addPlan({ incidentId: inc.id, steps: [{ action: 'delay_retry', params: { minutes: 5 } }], confidence: 0.9 });
    const a1 = repo.logAction({ planId, stepIndex: 0, action: 'delay_retry', params: { minutes: 5 }, ok: 1 });
    assert.strictEqual(a1.duplicate, false);
    const a2 = repo.logAction({ planId, stepIndex: 0, action: 'delay_retry', params: { minutes: 5 }, ok: 1 });
    assert.strictEqual(a2.duplicate, true, 'aksi ganda harus ditolak');
  });

  await check('params berbeda = aksi berbeda (kunci berbeda)', async () => {
    const inc = await repo.recordIncident({ runKind: 'farm', account: 'y', errorCode: 'DEVICE_HANG' });
    const planId = repo.addPlan({ incidentId: inc.id, steps: [], confidence: 0.9 });
    const a1 = repo.logAction({ planId, stepIndex: 0, action: 'delay_retry', params: { minutes: 5 } });
    const a2 = repo.logAction({ planId, stepIndex: 0, action: 'delay_retry', params: { minutes: 30 } });
    assert.strictEqual(a1.duplicate, false);
    assert.strictEqual(a2.duplicate, false);
  });

  await check('kill switch memblokir aksi otonom', async () => {
    await repo.updateSettings({ kill_switch: 1 });
    const inc = await repo.recordIncident({ runKind: 'z', account: 'a', errorCode: 'E' });
    const gate = await repo.canActAutonomously({ incidentId: inc.id, runKind: 'z' });
    assert.strictEqual(gate.allowed, false, JSON.stringify(gate));
    assert.match(gate.reason, /kill switch/);
    await repo.updateSettings({ kill_switch: 0 });
  });

  await check('mode approval memblokir aksi otonom', async () => {
    await repo.updateSettings({ mode: 'approval' });
    const inc = await repo.recordIncident({ runKind: 'z2', account: 'b', errorCode: 'E2' });
    const gate = await repo.canActAutonomously({ incidentId: inc.id, runKind: 'z2' });
    assert.strictEqual(gate.allowed, false, JSON.stringify(gate));
    assert.match(gate.reason, /approval/);
    await repo.updateSettings({ mode: 'auto' });
  });

  await check('mode auto mengizinkan bila pagar lolos', async () => {
    await repo.updateSettings({ mode: 'auto', max_actions_per_hour: 99, max_actions_per_day: 99 });
    const inc = await repo.recordIncident({ runKind: 'z3', account: 'c', errorCode: 'E3' });
    const gate = await repo.canActAutonomously({ incidentId: inc.id, runKind: 'z3' });
    assert.strictEqual(gate.allowed, true, 'harusnya diizinkan: ' + gate.reason);
  });

  await check('budget token habis memblokir', async () => {
    await repo.updateSettings({ daily_budget_tokens: 10, daily_budget_calls: 999 });
    const inc = await repo.recordIncident({ runKind: 'z4', account: 'd', errorCode: 'E4' });
    repo.addDiagnosis({ incidentId: inc.id, hypothesis: 'uji', confidence: 0.5, tokensIn: 100, tokensOut: 100 });
    const gate = await repo.canActAutonomously({ incidentId: inc.id, runKind: 'z4' });
    assert.strictEqual(gate.allowed, false, JSON.stringify(gate));
    assert.match(gate.reason, /token/);
    await repo.updateSettings({ daily_budget_tokens: 200000 });
  });

  await check('circuit breaker terbuka setelah 3 insiden sekelas', async () => {
    await repo.updateSettings({ mode: 'auto', max_actions_per_hour: 999, max_actions_per_day: 999 });
    const kind = 'cb_test';
    for (let i = 0; i < 3; i += 1) await repo.recordIncident({ runKind: kind, account: `cb${i}`, errorCode: 'SAME' });
    assert.strictEqual(await repo.circuitOpen(kind), true);
    const inc = await repo.recordIncident({ runKind: kind, account: 'cb9', errorCode: 'SAME2' });
    const gate = await repo.canActAutonomously({ incidentId: inc.id, runKind: kind });
    assert.strictEqual(gate.allowed, false, JSON.stringify(gate));
    assert.match(gate.reason, /circuit breaker/);
  });

  await check('daftar putih tidak memuat aksi terlarang', async () => {
    const forbidden = ['change_password', 'delete_post', 'login_with_credentials'];
    for (const f of forbidden) {
      assert(!repo.ALLOWLIST.autonomous.includes(f), `${f} tidak boleh otonom`);
      assert(!repo.ALLOWLIST.approvalOnly.includes(f), `${f} tidak boleh approvalOnly`);
    }
    assert(repo.ALLOWLIST.forbidden.includes('change_password'));
  });

  await check('aksi shadow tidak dihitung sebagai aksi nyata', async () => {
    const inc = await repo.recordIncident({ runKind: 'shadow_t', account: 's', errorCode: 'S' });
    const planId = repo.addPlan({ incidentId: inc.id, steps: [], confidence: 0.8 });
    const before = await repo.actionsToday();
    repo.logAction({ planId, stepIndex: 0, action: 'flag_review', params: {}, shadow: 1 });
    assert.strictEqual(await repo.actionsToday(), before, 'aksi shadow tidak boleh menambah hitungan nyata');
  });

  console.log(`\nRINGKASAN agent-store: ${pass}/${pass + fail} lolos`);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  if (fail > 0) process.exit(1);
})().catch((e) => {
  console.error('ERR', e);
  process.exit(1);
});
