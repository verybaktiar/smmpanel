'use strict';

/**
 * L1 — Observer.
 *
 * Membaca kegagalan baru dari post_log / engagement_log, menyatukannya menjadi
 * insiden (dedupe by error_hash), lalu meminta diagnosis ke Lucif. TIDAK ada
 * aksi yang dijalankan di sini. Keluaran hanya baris di agent_diagnoses.
 *
 * Semua teks yang dikirim ke LLM lewat sanitizeForPrompt: password, cookie,
 * token tidak pernah sampai ke model.
 */

const { sanitizeForPrompt } = require('./agent-sanitize');
const client = require('./agent-client');

// Petakan status sumber ke "jenis run" yang stabil, dipakai untuk hash insiden.
const RUN_KIND = {
  like_failed: 'auto_like',
  login_failed: 'login',
  post_failed: 'post',
  failed: 'engagement',
};

const SYSTEM = `Kamu analis operasional untuk panel otomasi media sosial.
Tugasmu: membaca satu kegagalan dan menjelaskan penyebab paling mungkin.

Aturan:
- Balas HANYA JSON valid, tanpa markdown, tanpa kalimat di luar JSON.
- Skema: {"hypothesis": string, "category": string, "confidence": number}
- category salah satu: proxy | credential | captcha | rate_limit | device | ui_change | network | unknown
- hypothesis maksimal 2 kalimat, bahasa Indonesia, menyebut bukti dari log.
- confidence 0..1. Jangan pernah > 0.8 bila bukti tipis.
- Jangan mengarang detail yang tidak ada di log.`;

function buildUserPrompt(incident) {
  const log = sanitizeForPrompt(incident.sample_log, {});
  return [
    `Jenis proses: ${incident.run_kind}`,
    `Platform: ${incident.platform || 'tidak diketahui'}`,
    `Akun: ${incident.account || 'tidak diketahui'}`,
    `Kode error: ${incident.error_code || 'tidak ada'}`,
    `Berapa kali terjadi: ${incident.occurrences}`,
    '',
    'Potongan log:',
    log || '(kosong)',
  ].join('\n');
}

/**
 * Diagnosis satu insiden. Mengembalikan hasil yang sudah disimpan, atau null
 * bila LLM belum siap.
 */
async function diagnoseIncident(repo, incident) {
  if (!client.ready()) return null;

  const { data, tokensIn, tokensOut } = await client.chatJson({
    system: SYSTEM,
    user: buildUserPrompt(incident),
  });

  const hypothesis = String(data.hypothesis || '').trim().slice(0, 600);
  if (!hypothesis) throw new Error('LLM mengembalikan hypothesis kosong');

  const confidence = Math.max(0, Math.min(1, Number(data.confidence) || 0));
  const allowed = ['proxy', 'credential', 'captcha', 'rate_limit', 'device', 'ui_change', 'network', 'unknown'];
  const category = allowed.includes(data.category) ? data.category : 'unknown';

  const id = repo.addDiagnosis({
    incidentId: incident.id,
    hypothesis,
    confidence,
    category,
    model: client.MODEL(),
    tokensIn,
    tokensOut,
  });

  return { id, hypothesis, confidence, category, tokensIn, tokensOut };
}

/**
 * Satu siklus observer: baca kegagalan baru, catat insiden, diagnosa insiden
 * yang belum punya diagnosis. Mengembalikan ringkasan untuk log.
 */
async function runOnce(repo, db, { limit = 20 } = {}) {
  if (await repo.isKilled()) return { skipped: 'kill switch aktif', incidents: 0, diagnosed: 0 };
  const settings = await repo.getSettings();
  const use = await repo.todayUsage();
  if (settings && use.tokens >= settings.daily_budget_tokens) {
    return { skipped: 'budget token habis', incidents: 0, diagnosed: 0 };
  }

  let incidents = 0;
  let diagnosed = 0;
  const errors = [];

  for (const source of ['post_log', 'engagement_log']) {
    const rows = await repo.readNewFailures(source, limit);
    for (const row of rows) {
      const status = row.status;
      const runKind = RUN_KIND[status] || status;
      const message = row.message || row.target_url || '';
      const errorCode = String(message).split(/[:\n]/)[0].slice(0, 60);

      let account = row.account || null;
      let platform = row.platform || null;
      if (!account && row.account_id) {
        const acc = await db.getAccountById(row.account_id);
        account = acc?.name || `#${row.account_id}`;
        platform = platform || acc?.platform || null;
      }

      const r = await repo.recordIncident({
        runKind,
        runRef: `${source}:${row.id}`,
        account,
        platform,
        errorCode,
        sampleLog: message,
      });
      if (r.isNew) incidents += 1;
    }
  }

  // Diagnosa insiden terbuka yang belum punya diagnosis.
  const pending = await repo.listIncidents({ status: 'open', limit: 10 });
  for (const inc of pending) {
    const detail = await repo.getIncident(inc.id);
    if (detail?.diagnosis) {
      await repo.setIncidentStatus(inc.id, 'diagnosed');
      continue;
    }
    try {
      const res = await diagnoseIncident(repo, detail);
      if (res) {
        await repo.setIncidentStatus(inc.id, 'diagnosed');
        diagnosed += 1;
      }
    } catch (e) {
      errors.push(`incident ${inc.id}: ${e.message.slice(0, 120)}`);
    }
  }

  return { incidents, diagnosed, errors };
}

module.exports = { runOnce, diagnoseIncident, buildUserPrompt, RUN_KIND };
