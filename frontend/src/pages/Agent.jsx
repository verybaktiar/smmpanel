import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import './Agent.css';

// Halaman AI Agent: insiden + diagnosis + kendali.
// Selama tahap ini, yang ditampilkan hanya diagnosis (L1). Tombol Setujui/Tolak
// belum aktif sampai L2 benar-benar menghasilkan rencana.

const CAT_LABEL = {
  proxy: 'Proxy',
  credential: 'Kredensial',
  captcha: 'Captcha / Checkpoint',
  rate_limit: 'Rate limit',
  device: 'Perangkat',
  ui_change: 'UI berubah',
  network: 'Jaringan',
  unknown: 'Tak diketahui',
};

const STATUS_LABEL = {
  open: 'Terbuka',
  diagnosed: 'Terdiagnosis',
  acting: 'Aksi berjalan',
  resolved: 'Selesai',
  escalated: 'Eskalasi',
};

function fmtTime(v) {
  const d = new Date(v + (v.includes('Z') ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? (v || '–')
    : d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function Agent() {
  const [tab, setTab] = useState('incidents');
  const [status, setStatus] = useState(null);
  const [incidents, setIncidents] = useState(null);
  const [actions, setActions] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [killBusy, setKillBusy] = useState(false);
  const [diagBusy, setDiagBusy] = useState(null);

  const load = useCallback(async () => {
    setErr('');
    try {
      const [s, inc] = await Promise.all([
        api('/api/agent/status'),
        api('/api/agent/incidents?status=open&limit=50').catch(() => []),
        api('/api/agent/incidents?status=diagnosed&limit=50').catch(() => []),
      ]);
      setStatus(s);
      setIncidents([...(inc[1] || []), ...(inc[2] || [])]);
    } catch (e) {
      setErr(e.message);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setErr('');
      try {
        const s = await api('/api/agent/status');
        if (!alive) return;
        setStatus(s);
        if (s.clientReady) {
          const [a, b] = await Promise.all([
            api('/api/agent/incidents?status=open&limit=50'),
            api('/api/agent/incidents?status=diagnosed&limit=50'),
          ]);
          if (!alive) return;
          setIncidents([...(a || []), ...(b || [])]);
          if (tab === 'actions') setActions(await api('/api/agent/actions?limit=50'));
        }
      } catch (e) {
        if (alive) setErr(e.message);
      }
    })();
    return () => { alive = false; };
  }, [attempt, tab]);

  const toggleKill = useCallback(async () => {
    if (!status?.settings) return;
    setKillBusy(true);
    try {
      const next = Number(status.settings.kill_switch) === 1 ? 0 : 1;
      const s = await api('/api/agent/settings', { method: 'PUT', body: JSON.stringify({ kill_switch: next }) });
      setStatus((old) => ({ ...old, settings: s }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setKillBusy(false);
    }
  }, [status]);

  const diagnoseNow = useCallback(async (id) => {
    setDiagBusy(id);
    setErr('');
    try {
      await api(`/api/agent/incidents/${id}/diagnose`, { method: 'POST' });
      setAttempt((n) => n + 1);
    } catch (e) {
      setErr(e.message);
    } finally {
      setDiagBusy(null);
    }
  }, []);

  const scanNow = useCallback(async () => {
    setBusy(true);
    setErr('');
    try {
      await api('/api/agent/scan', { method: 'POST' });
      setAttempt((n) => n + 1);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }, []);

  const resolve = useCallback(async (id) => {
    try {
      await api(`/api/agent/incidents/${id}/resolve`, { method: 'POST' });
      setIncidents((old) => old.filter((x) => x.id !== id));
    } catch (e) { setErr(e.message); }
  }, []);

  const escalate = useCallback(async (id) => {
    try {
      await api(`/api/agent/incidents/${id}/escalate`, { method: 'POST' });
      setIncidents((old) => old.filter((x) => x.id !== id));
    } catch (e) { setErr(e.message); }
  }, []);

  const settings = status?.settings;
  const killed = Number(settings?.kill_switch) === 1;
  const usage = status?.usage;
  const budgetPct = settings?.daily_budget_tokens
    ? Math.min(100, Math.round(((usage?.tokens || 0) / settings.daily_budget_tokens) * 100))
    : 0;

  return (
    <div className="agent-page">
      <header className="agent-head">
        <div>
          <h1 className="page-title">AI Agent</h1>
          <p className="agent-sub">
            Pengawas: membaca kegagalan dan memberi diagnosis. Belum menjalankan aksi apa pun.
          </p>
        </div>
        <div className="agent-head-side">
          <span className={`agent-mode ${killed ? 'is-killed' : ''}`}>
            {killed ? 'DIMATIKAN' : (settings?.mode || 'shadow').toUpperCase()}
          </span>
          <button
            type="button"
            className={`agent-kill ${killed ? 'is-off' : ''}`}
            disabled={killBusy}
            onClick={toggleKill}
          >
            {killBusy ? '...' : killed ? 'Nyalakan agent' : 'Matikan agent'}
          </button>
        </div>
      </header>

      {err && <div className="agent-error">{err}</div>}

      <div className="agent-cards">
        <div className="agent-card">
          <p className="agent-card-label">Insiden terbuka</p>
          <p className="agent-card-value">{status?.counts?.open ?? '–'}</p>
        </div>
        <div className="agent-card">
          <p className="agent-card-label">Terdiagnosis</p>
          <p className="agent-card-value">{status?.counts?.diagnosed ?? '–'}</p>
        </div>
        <div className="agent-card">
          <p className="agent-card-label">Token hari ini</p>
          <p className="agent-card-value agent-mono">
            {(usage?.tokens || 0).toLocaleString('id-ID')}
            <span className="agent-card-sub"> / {(settings?.daily_budget_tokens || 0).toLocaleString('id-ID')}</span>
          </p>
          <div className="agent-budget"><i style={{ width: `${budgetPct}%` }} /></div>
        </div>
        <div className="agent-card">
          <p className="agent-card-label">Koneksi Lucif</p>
          <p className="agent-card-value">
            {status?.clientReady ? <span className="agent-ok">terhubung</span> : <span className="agent-bad">belum diisi</span>}
          </p>
        </div>
      </div>

      <div className="agent-toolbar">
        <div className="agent-tabs" role="tablist" aria-label="Bagian agent">
          <button type="button" role="tab" aria-selected={tab === 'incidents'} className={tab === 'incidents' ? 'on' : ''} onClick={() => setTab('incidents')}>Insiden</button>
          <button type="button" role="tab" aria-selected={tab === 'actions'} className={tab === 'actions' ? 'on' : ''} onClick={() => setTab('actions')}>Jejak aksi</button>
        </div>
        <button type="button" className="btn-ghost" disabled={busy || !status?.clientReady} onClick={scanNow}>
          {busy ? 'Memeriksa...' : 'Periksa kegagalan baru'}
        </button>
      </div>

      {tab === 'incidents' && (
        <section className="card agent-list">
          {!incidents ? (
            <p className="agent-empty">Memuat...</p>
          ) : incidents.length === 0 ? (
            <p className="agent-empty">Tidak ada insiden terbuka. Klik "Periksa kegagalan baru" untuk memindai.</p>
          ) : incidents.map((inc) => (
            <article className="agent-incident" key={inc.id}>
              <div className="agent-incident-head">
                <strong className="agent-incident-title">
                  {CAT_LABEL[inc.diagnosis?.category] || 'Belum dianalisis'}
                  <span className={`agent-status st-${inc.status}`}>{STATUS_LABEL[inc.status] || inc.status}</span>
                </strong>
                <span className="agent-incident-meta">
                  {inc.account || 'akun tak diketahui'} · {inc.platform || '–'} · {fmtTime(inc.created_at)}
                  {inc.occurrences > 1 && ` · ${inc.occurrences}x`}
                </span>
              </div>
              {inc.diagnosis ? (
                <p className="agent-diag">
                  {inc.diagnosis.hypothesis}
                  <span className="agent-conf">keyakinan {Math.round((inc.diagnosis.confidence || 0) * 100)}%</span>
                </p>
              ) : (
                <p className="agent-diag agent-diag-empty">
                  {inc.error_code || '(tanpa pesan error)'}
                </p>
              )}
              {inc.sample_log && <p className="agent-log">{inc.sample_log}</p>}
              <div className="agent-incident-actions">
                {!inc.diagnosis && status?.clientReady && (
                  <button type="button" className="btn-ghost" disabled={diagBusy === inc.id} onClick={() => diagnoseNow(inc.id)}>
                    {diagBusy === inc.id ? 'Menganalisis...' : 'Analisis dengan AI'}
                  </button>
                )}
                <button type="button" className="agent-quiet" onClick={() => resolve(inc.id)}>Tandai selesai</button>
                <button type="button" className="agent-quiet is-bad" onClick={() => escalate(inc.id)}>Eskalasi</button>
              </div>
            </article>
          ))}
        </section>
      )}

      {tab === 'actions' && (
        <section className="card agent-list">
          {!actions ? (
            <p className="agent-empty">Memuat...</p>
          ) : actions.length === 0 ? (
            <p className="agent-empty">Belum ada aksi. Agent belum diberi izin melakukan apa pun.</p>
          ) : actions.map((a) => (
            <div className="agent-action-row" key={a.id}>
              <span className={`agent-action-ok ${a.ok ? 'ok' : 'bad'}`}>{a.ok ? 'berhasil' : 'gagal'}</span>
              <span className="agent-action-name">{a.action}</span>
              <span className="agent-action-time">{fmtTime(a.created_at)}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
