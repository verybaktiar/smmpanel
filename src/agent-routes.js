'use strict';

/**
 * Route API untuk AI Agent supervisor.
 *
 * Dipasang di server.js setelah middleware API key, jadi semua route di sini
 * sudah terlindungi. Tidak ada route yang menjalankan aksi otonom: endpoint
 * approve hanya mengubah status rencana; eksekusi tetap tugas worker L3.
 */

const express = require('express');
const db = require('./db');
const { createAgentRepo } = require('./agent-store');
const observer = require('./agent-observer');

function asyncH(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function createAgentRouter() {
  const r = express.Router();
  const repo = createAgentRepo(db);

  // Ringkasan untuk header panel: mode, kill switch, sisa budget.
  r.get('/status', asyncH(async (req, res) => {
    const settings = await repo.getSettings();
    const use = await repo.todayUsage();
    const open = await repo.listIncidents({ status: 'open', limit: 1 });
    const diagnosed = await repo.listIncidents({ status: 'diagnosed', limit: 200 });
    res.json({
      settings,
      usage: use,
      counts: {
        open: open.length,
        diagnosed: diagnosed.length,
        awaitingApproval: (await repo.listPlansByStatus('draft')).length,
      },
      clientReady: require('./agent-client').ready(),
    });
  }));

  // Daftar insiden + diagnosis terakhirnya.
  r.get('/incidents', asyncH(async (req, res) => {
    const status = req.query.status || 'open';
    const limit = Math.min(200, Number(req.query.limit) || 50);
    const rows = await repo.listIncidents({ status, limit });
    const out = [];
    for (const inc of rows) {
      const d = await repo.getIncident(inc.id);
      out.push({ ...inc, diagnosis: d?.diagnosis || null, plans: d?.plans || [] });
    }
    res.json(out);
  }));

  r.get('/incidents/:id', asyncH(async (req, res) => {
    const inc = await repo.getIncident(Number(req.params.id));
    if (!inc) return res.status(404).json({ error: 'insiden tidak ditemukan' });
    res.json(inc);
  }));

  // Jalankan satu siklus observer sekarang (tombol "Periksa sekarang").
  r.post('/scan', asyncH(async (req, res) => {
    const result = await observer.runOnce(repo, db, { limit: 20 });
    res.json(result);
  }));

  // Paksa diagnosis ulang satu insiden.
  r.post('/incidents/:id/diagnose', asyncH(async (req, res) => {
    const inc = await repo.getIncident(Number(req.params.id));
    if (!inc) return res.status(404).json({ error: 'insiden tidak ditemukan' });
    if (await repo.isKilled()) return res.status(409).json({ error: 'kill switch aktif' });
    try {
      const d = await observer.diagnoseIncident(repo, inc);
      if (!d) return res.status(503).json({ error: 'AGENT_API_KEY belum diisi' });
      await repo.setIncidentStatus(inc.id, 'diagnosed');
      res.json(d);
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  }));

  r.post('/incidents/:id/resolve', asyncH(async (req, res) => {
    repo.setIncidentStatus(Number(req.params.id), 'resolved');
    res.json({ ok: true });
  }));

  r.post('/incidents/:id/escalate', asyncH(async (req, res) => {
    repo.setIncidentStatus(Number(req.params.id), 'escalated');
    res.json({ ok: true });
  }));

  // Rencana menunggu persetujuan.
  r.get('/plans', asyncH(async (req, res) => {
    const status = req.query.status || 'draft';
    res.json(await repo.listPlansByStatus(status));
  }));

  r.get('/plans/:id', asyncH(async (req, res) => {
    const p = await repo.getPlan(Number(req.params.id));
    if (!p) return res.status(404).json({ error: 'rencana tidak ditemukan' });
    res.json(p);
  }));

  r.post('/plans/:id/approve', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const p = await repo.getPlan(id);
    if (!p) return res.status(404).json({ error: 'rencana tidak ditemukan' });
    if (p.status !== 'draft') return res.status(409).json({ error: `status ${p.status}, bukan draft` });
    repo.setPlanStatus(id, 'approved', { approvedBy: 'admin' });
    res.json({ ok: true });
  }));

  r.post('/plans/:id/reject', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const p = await repo.getPlan(id);
    if (!p) return res.status(404).json({ error: 'rencana tidak ditemukan' });
    repo.setPlanStatus(id, 'rejected', { approvedBy: 'admin' });
    res.json({ ok: true });
  }));

  // Jejak aksi (L3). Kosong selama L3 belum aktif.
  r.get('/actions', asyncH(async (req, res) => {
    const limit = Math.min(200, Number(req.query.limit) || 50);
    res.json(await repo.listActions({ limit }));
  }));

  // Pengaturan: kill switch, mode, budget.
  r.get('/settings', asyncH(async (req, res) => {
    res.json(await repo.getSettings());
  }));

  r.put('/settings', asyncH(async (req, res) => {
    const patch = {};
    const b = req.body || {};
    if (['shadow', 'approval', 'auto'].includes(b.mode)) patch.mode = b.mode;
    if (b.kill_switch !== undefined) patch.kill_switch = b.kill_switch ? 1 : 0;
    for (const k of ['daily_budget_tokens', 'daily_budget_calls', 'max_actions_per_incident', 'max_actions_per_hour', 'max_actions_per_day']) {
      if (b[k] !== undefined) {
        const n = Number(b[k]);
        if (Number.isFinite(n) && n >= 0) patch[k] = Math.floor(n);
      }
    }
    res.json(await repo.updateSettings(patch));
  }));

  return r;
}

module.exports = { createAgentRouter };
