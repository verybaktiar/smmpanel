'use strict';

/**
 * Akses data AI Agent supervisor.
 *
 * Semua fungsi menerima `db` (modul ../src/db) supaya tidak ada koneksi kedua
 * ke SQLite. Tabel dibuat di src/db.js saat load, jadi file ini hanya berisi
 * query.
 *
 * Prinsip yang dijaga di sini:
 *   - Idempotency aksi dijaga oleh UNIQUE index, bukan pengecekan di JS.
 *   - Budget dihitung dari SUM(token) hari ini, bukan penghitung memori.
 *   - Kill switch dibaca ulang setiap kali dibutuhkan, tidak di-cache.
 */

const crypto = require('crypto');

// Daftar aksi yang boleh dijalankan tanpa persetujuan (L3) dan yang hanya boleh
// diusulkan (L2). Disimpan di kode, bukan DB, supaya perubahan daftar putih
// melewati review kode.
const ALLOWLIST = {
  autonomous: [
    'retry_other_proxy',
    'delay_retry',
    'switch_device',
    'requeue_back',
    'flag_review',
    'pause_batch',
  ],
  approvalOnly: [
    'retry_other_gmail',
    'rotate_session',
    'skip_account',
    'reduce_batch',
  ],
  // Aksi yang tidak pernah boleh, tercatat di sini supaya mudah diaudit.
  forbidden: [
    'change_password',
    'login_with_credentials',
    'delete_post',
    'delete_comment',
    'change_2fa',
    'pay',
  ],
};

function hashIncident(runKind, errorCode, account) {
  return crypto
    .createHash('sha256')
    .update(`${runKind}|${errorCode || ''}|${account || ''}`)
    .digest('hex')
    .slice(0, 32);
}

function idempotencyKey(planId, stepIndex, params) {
  const normalized = JSON.stringify(params || {});
  return crypto
    .createHash('sha256')
    .update(`${planId}|${stepIndex}|${normalized}`)
    .digest('hex')
    .slice(0, 40);
}

function createAgentRepo(db) {
  // db.js mengekspor pembaca baris sebagai rawAll (async). Semua fungsi di sini
  // karenanya async; kalau lupa await, hasilnya Promise dan pengujian akan
  // menangkapnya sebagai "pengaturan tidak ada".
  const q = (sql, params = []) => db.rawAll(sql, params);
  const run = (sql, params = []) => db.run(sql, params);

  // ---------- Pengaturan ----------

  async function getSettings() {
    const rows = await q('SELECT * FROM agent_settings WHERE id = 1');
    const row = rows[0];
    if (!row) return null;
    return { ...row, allowlist: ALLOWLIST };
  }

  async function updateSettings(patch = {}) {
    const allowed = [
      'mode', 'kill_switch', 'daily_budget_tokens', 'daily_budget_calls',
      'max_actions_per_incident', 'max_actions_per_hour', 'max_actions_per_day',
      'allowlist_json',
    ];
    const sets = [];
    const vals = [];
    for (const key of allowed) {
      if (patch[key] === undefined) continue;
      sets.push(`${key} = ?`);
      vals.push(patch[key]);
    }
    if (!sets.length) return getSettings();
    sets.push("updated_at = datetime('now')");
    run(`UPDATE agent_settings SET ${sets.join(', ')} WHERE id = 1`, vals);
    return getSettings();
  }

  async function isKilled() {
    // Dibaca segar dari DB: kill switch harus berlaku seketika, bukan setelah restart.
    const rows = await q('SELECT kill_switch FROM agent_settings WHERE id = 1');
    const row = rows[0];
    return !row || Number(row.kill_switch) === 1;
  }

  // ---------- Insiden ----------

  /**
   * Catat kegagalan. Kalau sudah ada insiden terbuka dengan hash sama,
   * occurrences bertambah dan updated_at bergerak; insiden baru tidak dibuat.
   * @returns {{id:number, isNew:boolean, occurrences:number}}
   */
  async function recordIncident({ runKind, runRef = null, account = null, platform = null, errorCode = null, sampleLog = null }) {
    const hash = hashIncident(runKind, errorCode, account);
    const rows = await q(
      `SELECT id, occurrences FROM agent_incidents
       WHERE error_hash = ? AND status IN ('open','diagnosed','acting')`,
      [hash],
    );
    const existing = rows[0];
    if (existing) {
      run(
        `UPDATE agent_incidents
         SET occurrences = occurrences + 1, updated_at = datetime('now'), sample_log = COALESCE(?, sample_log)
         WHERE id = ?`,
        [sampleLog, existing.id],
      );
      return { id: existing.id, isNew: false, occurrences: existing.occurrences + 1 };
    }
    const r = run(
      `INSERT INTO agent_incidents
       (run_kind, run_ref, account, platform, error_code, error_hash, sample_log)
       VALUES (?,?,?,?,?,?,?)`,
      [runKind, runRef, account, platform, errorCode, hash, sampleLog],
    );
    return { id: Number(r.lastInsertRowid), isNew: true, occurrences: 1 };
  }

  async function listIncidents({ status = 'open', limit = 50 } = {}) {
    return q(
      `SELECT * FROM agent_incidents
       WHERE (? IS NULL OR status = ?)
       ORDER BY created_at DESC LIMIT ?`,
      [status, status, limit],
    );
  }

  async function getIncident(id) {
    const inc = (await q('SELECT * FROM agent_incidents WHERE id = ?', [id]))[0];
    if (!inc) return null;
    inc.diagnosis = (await q(
      'SELECT * FROM agent_diagnoses WHERE incident_id = ? ORDER BY created_at DESC LIMIT 1',
      [id],
    ))[0] || null;
    inc.plans = await q(
      'SELECT * FROM agent_plans WHERE incident_id = ? ORDER BY created_at DESC LIMIT 5',
      [id],
    );
    return inc;
  }

  function setIncidentStatus(id, status) {
    run(
      `UPDATE agent_incidents SET status = ?, updated_at = datetime('now'),
       resolved_at = CASE WHEN ? IN ('resolved','escalated') THEN datetime('now') ELSE resolved_at END
       WHERE id = ?`,
      [status, status, id],
    );
  }

  // ---------- Diagnosis ----------

  function addDiagnosis({ incidentId, hypothesis, confidence = 0, category = null, model = null, tokensIn = 0, tokensOut = 0 }) {
    const r = run(
      `INSERT INTO agent_diagnoses
       (incident_id, hypothesis, confidence, category, model, tokens_in, tokens_out)
       VALUES (?,?,?,?,?,?,?)`,
      [incidentId, hypothesis, confidence, category, model, tokensIn, tokensOut],
    );
    return Number(r.lastInsertRowid);
  }

  // ---------- Rencana ----------

  function addPlan({ incidentId, steps, confidence = 0, status = 'draft' }) {
    const r = run(
      'INSERT INTO agent_plans (incident_id, steps_json, confidence, status) VALUES (?,?,?,?)',
      [incidentId, JSON.stringify(steps), confidence, status],
    );
    return Number(r.lastInsertRowid);
  }

  function setPlanStatus(id, status, { approvedBy = null, error = null } = {}) {
    run(
      `UPDATE agent_plans
       SET status = ?, approved_by = COALESCE(?, approved_by), error = COALESCE(?, error),
           executed_at = CASE WHEN ? = 'executing' THEN datetime('now') ELSE executed_at END,
           finished_at = CASE WHEN ? IN ('done','failed','rejected') THEN datetime('now') ELSE finished_at END
       WHERE id = ?`,
      [status, approvedBy, error, status, status, id],
    );
  }

  async function getPlan(id) {
    const p = (await q('SELECT * FROM agent_plans WHERE id = ?', [id]))[0];
    if (!p) return null;
    try { p.steps = JSON.parse(p.steps_json); } catch { p.steps = []; }
    p.actions = await q('SELECT * FROM agent_actions WHERE plan_id = ? ORDER BY step_index', [id]);
    return p;
  }

  /** Daftar rencana per status, dipakai panel untuk antrean persetujuan. */
  async function listPlansByStatus(status = 'draft', limit = 50) {
    const rows = await q(
      `SELECT * FROM agent_plans WHERE status = ? ORDER BY created_at DESC LIMIT ?`,
      [status, limit],
    );
    return rows.map((p) => {
      try { p.steps = JSON.parse(p.steps_json); } catch { p.steps = []; }
      return p;
    });
  }

  // ---------- Aksi ----------

  /**
   * Catat eksekusi satu langkah. Idempotency dijaga UNIQUE index: kalau kunci
   * sudah ada, INSERT gagal dan tidak ada aksi ganda yang tercatat.
   * @returns {{id:number|null, duplicate:boolean}}
   */
  function logAction({ planId, stepIndex, action, params = {}, result = null, ok = 0, reversible = 0, shadow = 0, durationMs = null }) {
    const key = idempotencyKey(planId, stepIndex, params);
    try {
      const r = run(
        `INSERT INTO agent_actions
         (plan_id, step_index, action, params_json, idempotency_key, result, ok, reversible, shadow, duration_ms)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [planId, stepIndex, action, JSON.stringify(params), key, result, ok, reversible, shadow, durationMs],
      );
      return { id: Number(r.lastInsertRowid), duplicate: false };
    } catch (e) {
      if (/UNIQUE/.test(String(e.message))) return { id: null, duplicate: true };
      throw e;
    }
  }

  async function listActions({ limit = 50 } = {}) {
    return q(
      `SELECT * FROM agent_actions ORDER BY created_at DESC LIMIT ?`,
      [limit],
    );
  }

  // ---------- Budget dan pagar ----------

  async function todayUsage() {
    const rows = await q(
      `SELECT COUNT(*) AS calls,
              COALESCE(SUM(d.tokens_in + d.tokens_out), 0) AS tokens
       FROM agent_diagnoses d
       WHERE date(d.created_at) = date('now')`,
    );
    const row = rows[0];
    return { calls: Number(row.calls), tokens: Number(row.tokens) };
  }

  async function actionsInLastHour() {
    const rows = await q(
      `SELECT COUNT(*) AS n FROM agent_actions
       WHERE shadow = 0 AND created_at >= datetime('now', '-1 hour')`,
    );
    return Number(rows[0].n);
  }

  async function actionsToday() {
    const rows = await q(
      `SELECT COUNT(*) AS n FROM agent_actions
       WHERE shadow = 0 AND date(created_at) = date('now')`,
    );
    return Number(rows[0].n);
  }

  async function actionsForIncident(incidentId) {
    const rows = await q(
      `SELECT COUNT(*) AS n FROM agent_actions a
       JOIN agent_plans p ON p.id = a.plan_id
       WHERE p.incident_id = ? AND a.shadow = 0`,
      [incidentId],
    );
    return Number(rows[0].n);
  }

  /**
   * Circuit breaker per jenis run: tiga kegagalan berturut dalam 15 menit
   * mematikan aksi otonom untuk kelas itu saja.
   */
  async function circuitOpen(runKind) {
    const rows = await q(
      `SELECT COUNT(*) AS n FROM agent_incidents
       WHERE run_kind = ? AND created_at >= datetime('now', '-15 minutes')`,
      [runKind],
    );
    return Number(rows[0].n) >= 3;
  }

  /**
   * Periksa semua pagar sebelum aksi otonom dijalankan. Mengembalikan
   * { allowed, reason } supaya pemanggil tidak menebak.
   */
  async function canActAutonomously({ incidentId, runKind }) {
    const s = await getSettings();
    if (!s) return { allowed: false, reason: 'pengaturan tidak ada' };
    if (Number(s.kill_switch) === 1) return { allowed: false, reason: 'kill switch aktif' };
    if (s.mode === 'approval') return { allowed: false, reason: 'mode approval' };

    const use = await todayUsage();
    if (use.tokens >= s.daily_budget_tokens) return { allowed: false, reason: 'budget token habis' };
    if (use.calls >= s.daily_budget_calls) return { allowed: false, reason: 'budget panggilan habis' };
    if (await actionsInLastHour() >= s.max_actions_per_hour) return { allowed: false, reason: 'batas per jam' };
    if (await actionsToday() >= s.max_actions_per_day) return { allowed: false, reason: 'batas per hari' };
    if (await actionsForIncident(incidentId) >= s.max_actions_per_incident) {
      return { allowed: false, reason: 'batas per insiden' };
    }
    if (runKind && await circuitOpen(runKind)) return { allowed: false, reason: 'circuit breaker kelas ini terbuka' };

    return { allowed: true, mode: s.mode };
  }

  // ---------- Kursor observer ----------

  /**
   * Ambil baris baru dari sumber kegagalan sejak kursor terakhir, lalu majukan
   * kursor. Dipanggil hanya oleh observer L1.
   */
  async function readNewFailures(source, limit = 20) {
    const cursorRows = await q('SELECT last_id FROM agent_cursors WHERE source = ?', [source]);
    const lastId = Number(cursorRows[0]?.last_id || 0);

    let rows = [];
    if (source === 'post_log') {
      rows = await q(
        `SELECT * FROM post_log
         WHERE id > ? AND status IN ('like_failed','login_failed','post_failed')
         ORDER BY id ASC LIMIT ?`,
        [lastId, limit],
      );
    } else if (source === 'engagement_log') {
      rows = await q(
        `SELECT * FROM engagement_log WHERE id > ? AND status = 'failed'
         ORDER BY id ASC LIMIT ?`,
        [lastId, limit],
      );
    }

    if (rows.length) {
      const maxId = Number(rows[rows.length - 1].id);
      run(
        `INSERT INTO agent_cursors (source, last_id, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(source) DO UPDATE SET last_id = excluded.last_id, updated_at = datetime('now')`,
        [source, maxId],
      );
    }
    return rows;
  }

  return {
    ALLOWLIST,
    hashIncident,
    idempotencyKey,
    getSettings,
    updateSettings,
    isKilled,
    recordIncident,
    listIncidents,
    getIncident,
    setIncidentStatus,
    addDiagnosis,
    addPlan,
    setPlanStatus,
    getPlan,
    listPlansByStatus,
    logAction,
    listActions,
    todayUsage,
    actionsInLastHour,
    actionsToday,
    actionsForIncident,
    circuitOpen,
    canActAutonomously,
    readNewFailures,
  };
}

module.exports = { createAgentRepo, ALLOWLIST };
