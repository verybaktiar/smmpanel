import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { confirmDlg } from '../dialog.js';
import { toastOk, toastErr } from '../toast.js';
import Modal from '../components/Modal.jsx';
import '../ui.css';
import './Persona.css';

const EMPTY = {
  name: '', gender: 'perempuan', age: '', bio: '',
  interests: '', tone: 'santai', city: '',
  activeStart: '07:00', activeEnd: '22:00',
  masterPrompt: '',
};

const TONES = [
  ['santai', 'Santai'],
  ['ceria', 'Ceria'],
  ['profesional', 'Profesional'],
  ['lucu', 'Lucu'],
];

function toForm(p) {
  return {
    name: p.name || '',
    gender: p.gender || 'perempuan',
    age: p.age == null ? '' : String(p.age),
    bio: p.bio || '',
    interests: (p.interests || []).join(', '),
    tone: p.tone || 'santai',
    city: p.city || '',
    activeStart: (p.activeHours && p.activeHours.start) || '07:00',
    activeEnd: (p.activeHours && p.activeHours.end) || '22:00',
    masterPrompt: p.masterPrompt || '',
  };
}

function toBody(f) {
  return {
    name: f.name,
    gender: f.gender,
    age: f.age === '' ? null : Number(f.age),
    bio: f.bio,
    interests: f.interests.split(',').map((x) => x.trim()).filter(Boolean),
    tone: f.tone,
    city: f.city,
    activeHours: { start: f.activeStart, end: f.activeEnd },
    masterPrompt: f.masterPrompt,
  };
}

export default function Persona() {
  const [tab, setTab] = useState('dashboard'); // dashboard | kelola
  const [list, setList] = useState(null);
  const [dash, setDash] = useState(null); // data dashboard per persona
  const [accounts, setAccounts] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [editId, setEditId] = useState(null);
  const [bindPick, setBindPick] = useState({ id: null, accountId: '' });
  const [bank, setBank] = useState(null); // { persona, items } | null (modal)
  const [bankBusy, setBankBusy] = useState(false);
  const [bankModel, setBankModel] = useState(''); // model gambar: '' = default avatarity
  const [dlCfg, setDlCfg] = useState(null); // { enabled, mode }
  const [adopt, setAdopt] = useState(null); // { step, candidates } | { step:'preview', account, persona, form } | null
  const [adoptBusy, setAdoptBusy] = useState(false);
  const [adoptStep, setAdoptStep] = useState(''); // teks progres saat menyimpan adopsi

  const load = async () => {
    const [p, a, d, c] = await Promise.all([
      api('/api/personas').catch(() => []),
      api('/api/accounts').catch(() => []),
      api('/api/personas/dashboard').catch(() => []),
      api('/api/daily-life/config').catch(() => null),
    ]);
    setList(Array.isArray(p) ? p : []);
    if (Array.isArray(a)) setAccounts(a);
    if (Array.isArray(d)) setDash(d);
    if (c && !c.error) setDlCfg(c);
  };
  useEffect(() => { load(); }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    const r = editId
      ? await api(`/api/personas/${editId}`, { method: 'PUT', body: JSON.stringify(toBody(form)) })
      : await api('/api/personas', { method: 'POST', body: JSON.stringify(toBody(form)) });
    if (r.error) toastErr('Gagal: ' + r.error);
    else {
      toastOk(editId ? 'Persona diperbarui.' : 'Persona dibuat.');
      setForm(EMPTY); setEditId(null); load();
    }
  };

  const startEdit = (p) => {
    setEditId(p.id);
    setForm(toForm(p));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const remove = async (p) => {
    if (!(await confirmDlg({
      title: `Hapus persona ${p.name}?`,
      message: p.account ? 'Akun yang menempati persona ini akan kehilangan identitasnya.' : 'Persona belum dipakai akun mana pun.',
      okLabel: 'Ya, hapus', danger: true, icon: '🗑',
    }))) return;
    const r = await api(`/api/personas/${p.id}`, { method: 'DELETE' });
    if (r.error) toastErr('Gagal: ' + r.error);
    else { toastOk('Persona dihapus.'); load(); }
  };

  const bind = async (p) => {
    if (!bindPick.accountId) return toastErr('Pilih akun dulu.');
    const r = await api(`/api/personas/${p.id}/bind`, { method: 'POST', body: JSON.stringify({ accountId: Number(bindPick.accountId) }) });
    if (r.error) toastErr('Gagal: ' + r.error);
    else { toastOk(`${p.name} menempati akun baru.`); setBindPick({ id: null, accountId: '' }); load(); }
  };

  const unbind = async (p) => {
    if (!(await confirmDlg({
      title: `Lepas ${p.name} dari akun?`,
      message: 'Persona jadi bebas lagi, akun kehilangan identitasnya.',
      okLabel: 'Ya, lepas', danger: true, icon: '🔓',
    }))) return;
    const r = await api(`/api/personas/${p.id}/unbind`, { method: 'POST' });
    if (r.error) toastErr('Gagal: ' + r.error);
    else { toastOk('Persona dilepas.'); load(); }
  };

  const runDailyLife = async (p, dry) => {
    if (!p.account) return toastErr('Tempatkan persona ke akun dulu.');
    if (!dry && !(await confirmDlg({
      title: `Jalankan daily life ${p.name}?`,
      message: 'Bot akan memposting story / browsing dengan identitas persona ini di akunnya.',
      okLabel: 'Ya, jalankan', danger: true, icon: '⚡',
    }))) return;
    const r = await api(`/api/daily-life/run/${p.account.id}`, {
      method: 'POST',
      body: JSON.stringify(dry ? { dryRun: '1' } : { dryRun: '0', confirm: true }),
    });
    if (r.error) toastErr('Gagal: ' + r.error);
    else {
      const detail = (r.actions || []).map((a) => `${a.action}: ${a.detail}`).join(' · ') || 'tidak ada aksi hari ini';
      toastOk(`${p.name} (${dry ? 'dry-run' : 'beneran'}): ${detail}`, 8000);
    }
  };

  // ---- Bank konten ----
  const openBank = async (p) => {
    const items = await api(`/api/personas/${p.id}/contents`).catch(() => []);
    setBank({ persona: p, items: Array.isArray(items) ? items : [] });
  };

  const loadBank = async (p) => {
    const items = await api(`/api/personas/${p.id}/contents`).catch(() => []);
    setBank((b) => (b && b.persona.id === p.id ? { ...b, items: Array.isArray(items) ? items : [] } : b));
  };

  const uploadMedia = async (file) => {
    if (!file || !bank) return;
    setBankBusy(true);
    const fd = new FormData();
    fd.append('media', file);
    try {
      const r = await api(`/api/personas/${bank.persona.id}/contents`, { method: 'POST', body: fd });
      if (r.error) toastErr('Gagal: ' + r.error);
      else { toastOk('Media masuk bank.'); loadBank(bank.persona); }
    } catch (e) {
      toastErr('Gagal unggah: ' + e.message);
    }
    setBankBusy(false);
  };

  const generateMedia = async (model) => {
    if (!bank) return;
    setBankBusy(true);
    const r = await api(`/api/personas/${bank.persona.id}/contents/generate`, { method: 'POST', body: JSON.stringify(model ? { model } : {}) });
    if (r.error) toastErr('Gagal: ' + r.error);
    else { toastOk('Konten AI dibuat dan masuk bank.'); loadBank(bank.persona); }
    setBankBusy(false);
  };

  const generateProfile = async (model) => {
    if (!bank) return;
    setBankBusy(true);
    const r = await api(`/api/personas/${bank.persona.id}/profile-photo`, { method: 'POST', body: JSON.stringify(model ? { model } : {}) });
    if (r.error) toastErr('Gagal: ' + r.error);
    else { toastOk('Foto profil dibuat, masuk bank. Cek lalu unggahkan ke profil IG kalau cocok.'); loadBank(bank.persona); }
    setBankBusy(false);
  };

  const removeContent = async (c) => {
    if (!bank) return;
    if (!(await confirmDlg({ title: 'Hapus konten ini?', message: 'Media dihapus dari bank (file tetap di uploads).', okLabel: 'Ya, hapus', danger: true, icon: '🗑' }))) return;
    const r = await api(`/api/personas/${bank.persona.id}/contents/${c.id}`, { method: 'DELETE' });
    if (r.error) toastErr('Gagal: ' + r.error);
    else loadBank(bank.persona);
  };

  const saveDlCfg = async (patch) => {
    const next = { ...(dlCfg || { enabled: false, mode: 'manual' }), ...patch };
    const r = await api('/api/daily-life/config', { method: 'POST', body: JSON.stringify(next) });
    if (r.error) toastErr('Gagal: ' + r.error);
    else { setDlCfg(r); toastOk(`Daily life: ${r.enabled ? (r.mode === 'auto' ? 'OTOMATIS (cron 20 menit)' : 'AKTIF (manual)') : 'MATI'}.`); }
  };

  // ---- Adopsi akun lama ----
  const openAdopt = async () => {
    const candidates = await api('/api/adopt/candidates').catch(() => []);
    setAdopt({ step: 'pick', candidates: Array.isArray(candidates) ? candidates : [] });
  };

  const adoptAll = async () => {
    if (!(await confirmDlg({ title: 'Adopsi semua kandidat?', message: 'Persona akan dibuat dari identitas masing-masing akun. Username tidak diubah. Bisa butuh proxy + sesi login untuk set bio.', okLabel: 'Ya, adopsi semua', danger: true, icon: '👥' }))) return;
    setAdoptBusy(true);
    const r = await api('/api/adopt/bulk', { method: 'POST', body: JSON.stringify({ dryRun: '0', setBio: true }) }).catch(() => null);
    setAdoptBusy(false);
    if (!r || r.error) return toastErr('Gagal: ' + (r && r.error || 'adopsi massal gagal'));
    const out = r.results.map((x) => `${x.account}: ${x.persona ? x.persona : x.error}`).join('\n');
    toastOk(`Adopsi semua selesai (${r.total} akun):\n${out}`, 10000);
    load();
  };

  const previewAdopt = async (accountId) => {
    setAdoptBusy(true);
    const r = await api(`/api/adopt/preview/${accountId}`).catch(() => null);
    setAdoptBusy(false);
    if (!r || r.error) return toastErr('Gagal: ' + (r && r.error || 'preview gagal'));
    setAdopt({
      step: 'preview',
      account: r.account,
      persona: r.persona,
      form: {
        name: r.persona.name || '',
        gender: r.persona.gender || 'perempuan',
        age: r.persona.age == null ? '' : String(r.persona.age),
        bio: r.persona.bio || '',
        interests: (r.persona.interests || []).join(', '),
        tone: r.persona.tone || 'santai',
        city: r.persona.city || '',
        setBio: true,
      },
    });
  };

  const regenerateAdopt = async () => {
    if (!adopt || !adopt.account) return;
    setAdoptBusy(true);
    const r = await api(`/api/adopt/preview/${adopt.account.id}`).catch(() => null);
    setAdoptBusy(false);
    if (!r || r.error) return toastErr('Gagal: ' + (r && r.error || 'preview gagal'));
    setAdopt((a) => ({
      ...a,
      persona: r.persona,
      form: {
        name: r.persona.name || '',
        gender: r.persona.gender || 'perempuan',
        age: r.persona.age == null ? '' : String(r.persona.age),
        bio: r.persona.bio || '',
        interests: (r.persona.interests || []).join(', '),
        tone: r.persona.tone || 'santai',
        city: r.persona.city || '',
        setBio: a.form.setBio,
      },
    }));
  };

  const applyAdopt = async () => {
    if (!adopt || !adopt.account) return;
    const f = adopt.form;
    // Langkah progres: simpan persona -> (opsional) pasang bio ke IG.
    // Teks tombol berubah per langkah supaya operator tahu bot sedang di tahap apa.
    setAdoptBusy(true);
    setAdoptStep('Menyimpan persona...');
    const r = await api(`/api/adopt/apply/${adopt.account.id}`, {
      method: 'POST',
      body: JSON.stringify({
        name: f.name,
        gender: f.gender,
        age: f.age === '' ? null : Number(f.age),
        bio: f.bio,
        interests: f.interests.split(',').map((x) => x.trim()).filter(Boolean),
        tone: f.tone,
        city: f.city,
      }),
    });
    if (r.error) { setAdoptBusy(false); setAdoptStep(''); return toastErr('Gagal: ' + r.error); }
    let bioNote = '';
    if (f.setBio && f.bio) {
      setAdoptStep('Memasang bio ke profil IG...');
      const b = await api(`/api/adopt/set-bio/${adopt.account.id}`, { method: 'POST', body: JSON.stringify({ bio: f.bio }) });
      bioNote = b.ok ? ' Bio terpasang ke profil IG.' : ` Bio gagal: ${b.reason || b.error} (pasang manual).`;
    }
    setAdoptStep('');
    setAdoptBusy(false);
    setAdopt(null);
    load();
    toastOk(`${adopt.account.name} diadopsi menjadi persona "${f.name}".${bioNote}`, 6000);
  };

  // Jumlah konten bank dari modal yang terbuka; persona lain tampil tanpa angka
  // sampai dibuka (menghindari N request list tiap render tabel).
  const bankCount = (p) => (bank && bank.persona.id === p.id ? bank.items.length : null);

  // Salin master prompt persona ke clipboard, siap tempel di ChatGPT/AI image.
  const copyMasterPrompt = async (p) => {
    try {
      const r = await api(`/api/personas/${p.id}/master-prompt`);
      if (r.error) return toastErr('Gagal: ' + r.error);
      await navigator.clipboard.writeText(r.masterPrompt);
      toastOk(`Master prompt ${p.name} tersalin. Tempel di ChatGPT/AI image untuk foto dengan wajah yang sama.`);
    } catch (e) {
      toastErr('Gagal menyalin: ' + e.message);
    }
  };

  // Unggah foto profil dari dashboard: masuk bank dengan caption "foto profil"
  // (foto ini yang tampil sebagai avatar di dashboard).
  const uploadAvatar = async (d, file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toastErr('File harus gambar.');
    const fd = new FormData();
    fd.append('media', file);
    fd.append('caption', 'foto profil');
    try {
      const r = await api(`/api/personas/${d.id}/contents`, { method: 'POST', body: fd });
      if (r.error) toastErr('Gagal: ' + r.error);
      else { toastOk('Foto profil diperbarui.'); load(); }
    } catch (e) {
      toastErr('Gagal unggah: ' + e.message);
    }
  };

  return (
    <div>
      <div className="acc-hero acc-ig pers-hero">
        <div>
          <h1 className="page-title">Persona</h1>
          <p className="page-sub" style={{ margin: 0 }}>
            {list === null ? 'Memuat...' : `${list.length} persona, ${list.filter((p) => p.account).length} sudah menempati akun`}
          </p>
        </div>
        <div className="pers-hero-actions">
          <div className="pers-tabs">
            <button className={tab === 'dashboard' ? 'active' : ''} onClick={() => { setTab('dashboard'); load(); }}>Dashboard</button>
            <button className={tab === 'kelola' ? 'active' : ''} onClick={() => setTab('kelola')}>Kelola</button>
          </div>
          {tab === 'kelola' && <button className="btn-ghost" onClick={openAdopt}>Adopsi Akun Lama</button>}
          <label className="pers-auto">
            <input
              type="checkbox"
              checked={!!(dlCfg && dlCfg.enabled && dlCfg.mode === 'auto')}
              onChange={(e) => saveDlCfg({ enabled: e.target.checked, mode: e.target.checked ? 'auto' : 'manual' })}
            />
            <span>
              <b>Daily life otomatis</b>
              <small>jeda acak antar aksi, hanya jam aktif persona</small>
            </span>
          </label>
        </div>
      </div>

      {tab === 'dashboard' && (
        <div className="pers-dash">
          {dash === null ? <p className="muted">Memuat...</p> : dash.length === 0 ? (
            <div className="card"><p className="muted">Belum ada persona. Buka tab Kelola untuk membuat persona pertama.</p></div>
          ) : dash.map((d) => (
            <div key={d.id} className="card pers-dash-card">
              <div className="pers-dash-head">
                <div className="pers-dash-id">
                  <div className="pers-avatar">
                    {d.photoPath
                      ? <img src={'file://' + d.photoPath} alt={d.name} />
                      : <span className="pers-avatar-empty">{(d.name || '?').charAt(0).toUpperCase()}</span>}
                    <label className="pers-avatar-upload" title="Unggah foto profil">
                      <input type="file" accept="image/*" style={{ display: 'none' }}
                        onChange={(e) => { uploadAvatar(d, e.target.files && e.target.files[0]); e.target.value = ''; }} />
                      ✎
                    </label>
                  </div>
                  <div>
                    <h3 style={{ margin: 0 }}>{d.name}</h3>
                    <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                      {d.gender}{d.age ? `, ${d.age} th` : ''} · {d.city || 'tanpa kota'} · {d.tone}
                    </p>
                    {d.interests && d.interests.length > 0 && (
                      <div className="pers-tags" style={{ marginTop: 6 }}>{d.interests.map((t) => <span key={t} className="badge b-ig">{t}</span>)}</div>
                    )}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <span className={`pill ${d.activeNow ? 'p-done' : 'p-wait'}`}>{d.activeNow ? 'Sedang aktif' : 'Di luar jam'}</span>
                  <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{d.activeHours.start} - {d.activeHours.end}</div>
                </div>
              </div>
              <div className="pers-dash-acc">
                {d.account
                  ? <><b>{d.account.name}</b> <span className={`badge b-${d.account.platform}`}>{d.account.platform}</span>
                      {d.stage && <span className="badge">warming {d.stage}</span>}
                      {d.account.status !== 'active' && <span className="badge b-wa">akun {d.account.status}</span>}</>
                  : <span className="muted">belum menempati akun</span>}
              </div>
              <div className="pers-dash-stats">
                <div><b>{d.totals.view}</b><span>view 7h</span></div>
                <div><b>{d.totals.like}</b><span>like 7h</span></div>
                <div><b>{d.totals.follow}</b><span>follow 7h</span></div>
                <div><b>{d.totals.post}</b><span>story 7h</span></div>
                <div><b>{d.bank.available}</b><span>bank siap</span></div>
                <div><b>{d.bank.used}</b><span>bank terpakai</span></div>
              </div>
              {d.bio && <p className="pers-dash-bio">{d.bio}</p>}
            </div>
          ))}
        </div>
      )}

      {tab === 'kelola' && <><div className="card">
        <h3>{editId ? 'Edit Persona' : 'Persona Baru'}</h3>
        <form onSubmit={save}>
          <div className="grid2">
            <label className="f">Nama persona
              <input className="inp" value={form.name} onChange={set('name')} placeholder="mis. Rina Kuliner" required />
            </label>
            <label className="f">Kota
              <input className="inp" value={form.city} onChange={set('city')} placeholder="mis. Bandung" />
            </label>
            <label className="f">Jenis kelamin
              <select className="inp" value={form.gender} onChange={set('gender')}>
                <option value="perempuan">Perempuan</option>
                <option value="laki-laki">Laki-laki</option>
              </select>
            </label>
            <label className="f">Usia
              <input className="inp" type="number" min="13" max="70" value={form.age} onChange={set('age')} placeholder="mis. 24" />
            </label>
          </div>
          <label className="f">Bio
            <textarea className="inp" value={form.bio} onChange={set('bio')} placeholder="Bio singkat yang dipajang di profil IG akun ini" />
          </label>
          <div className="grid2">
            <label className="f">Minat (pisahkan koma)
              <input className="inp" value={form.interests} onChange={set('interests')} placeholder="kuliner, kucing, sepeda" />
            </label>
            <label className="f">Gaya bahasa
              <select className="inp" value={form.tone} onChange={set('tone')}>
                {TONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="pers-hours">
            <legend>Jam aktif (WIB)</legend>
            <label className="f">Mulai
              <input className="inp" type="time" value={form.activeStart} onChange={set('activeStart')} />
            </label>
            <span className="pers-hours-sep" aria-hidden="true">s/d</span>
            <label className="f">Selesai
              <input className="inp" type="time" value={form.activeEnd} onChange={set('activeEnd')} />
            </label>
            <small className="muted">Di luar jam ini akun dibiarkan istirahat, seperti manusia tidur.</small>
          </fieldset>
          <label className="f">Master prompt (wajah tetap persona, untuk ChatGPT/AI image)
            <textarea className="inp" value={form.masterPrompt} onChange={set('masterPrompt')} placeholder="Kosongkan = dibuat otomatis dari data persona. Isi deskripsi wajah/penampilan tetap, mis: Photorealistic portrait of a young Indonesian woman, 24 years old, long black hair..." />
          </label>
          <small className="muted" style={{ display: 'block', margin: '-8px 0 12px' }}>
            Dipakai tombol "Salin master prompt" di tabel & jadi dasar prompt story — wajah tetap sama antar foto.
          </small>
          <div className="farm-row">
            <button className="btn-primary" type="submit">{editId ? 'Simpan' : 'Buat persona'}</button>
            {editId && <button className="btn-ghost" type="button" onClick={() => { setEditId(null); setForm(EMPTY); }}>Batal</button>}
          </div>
        </form>
      </div>

      <div className="card table-wrap">
        <h3>Daftar Persona ({list === null ? '…' : list.length})</h3>
        {list === null ? <p className="muted">Memuat...</p> : list.length === 0 ? (
          <p className="muted">Belum ada persona. Buat persona pertama di form atas, lalu tempatkan ke satu akun IG.</p>
        ) : (
          <table className="tbl">
            <thead><tr><th>Persona</th><th>Profil</th><th>Minat</th><th>Jam aktif</th><th>Akun</th><th>Aksi</th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td>
                    <b>{p.name}</b>
                    <div className="muted" style={{ fontSize: 11.5 }}>{p.city || 'tanpa kota'} · {p.tone}</div>
                  </td>
                  <td>
                    {p.gender}{p.age ? `, ${p.age} th` : ''}
                    {p.bio && <div className="muted pers-bio">{p.bio}</div>}
                  </td>
                  <td className="pers-tags">
                    {(p.interests || []).length
                      ? p.interests.map((t) => <span key={t} className="badge b-ig">{t}</span>)
                      : <span className="muted">-</span>}
                  </td>
                  <td className="pers-time-cell">
                    {p.activeHours.start} - {p.activeHours.end}
                    <span className={`pill ${p.activeNow ? 'p-done' : 'p-wait'}`}>{p.activeNow ? 'Sedang aktif' : 'Di luar jam'}</span>
                  </td>
                  <td>
                    {p.account
                      ? <><b>{p.account.name}</b> <span className={`badge b-${p.account.platform}`}>{p.account.platform}</span>
                          <div><button className="btn-ghost pers-mini" onClick={() => unbind(p)}>Lepas</button></div></>
                      : bindPick.id === p.id
                        ? <div className="farm-row">
                            <select className="inp pers-bind" value={bindPick.accountId} onChange={(e) => setBindPick((s) => ({ ...s, accountId: e.target.value }))}>
                              <option value="">Pilih akun...</option>
                              {accounts.filter((a) => !list.some((x) => x.account && x.account.id === a.id))
                                .map((a) => <option key={a.id} value={a.id}>{a.name} ({a.platform})</option>)}
                            </select>
                            <button className="btn-primary pers-mini" onClick={() => bind(p)}>Ikat</button>
                            <button className="btn-ghost pers-mini" onClick={() => setBindPick({ id: null, accountId: '' })}>Batal</button>
                          </div>
                        : <button className="btn-ghost pers-mini" onClick={() => setBindPick({ id: p.id, accountId: '' })}>Tempatkan</button>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn-ghost pers-mini" onClick={() => copyMasterPrompt(p)}>Salin prompt</button>
                    <button className="btn-ghost pers-mini" onClick={() => runDailyLife(p, true)} disabled={!p.account}>Tes hari ini</button>
                    <button className="btn-primary pers-mini" onClick={() => runDailyLife(p, false)} disabled={!p.account}>Jalankan</button>
                    <button className="btn-ghost pers-mini" onClick={() => openBank(p)}>Bank{bankCount(p) === null ? '' : ` (${bankCount(p)})`}</button>
                    <button className="btn-ghost pers-mini" onClick={() => startEdit(p)}>Edit</button>
                    <button className="btn-danger-ghost pers-mini" onClick={() => remove(p)}>Hapus</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div></>
      }

      {bank && (
        <Modal label={`Bank konten ${bank.persona.name}`} onClose={() => setBank(null)} className="pers-modal">
          <h3>Bank konten: {bank.persona.name}</h3>
          <p className="modal-hint">Media untuk story & foto profil. Bank dipakai bergiliran (yang tertua dulu). Unggah manual = paling natural; generate = butuh key gambar.</p>
          <div className="farm-row" style={{ marginTop: 10, alignItems: 'center' }}>
            <label className="btn-ghost pers-mini" style={{ cursor: 'pointer' }}>
              Unggah media
              <input type="file" accept="image/*,video/*" style={{ display: 'none' }}
                onChange={(e) => { uploadMedia(e.target.files && e.target.files[0]); e.target.value = ''; }} />
            </label>
            <select className="inp pers-mini" style={{ width: 'auto' }} value={bankModel} onChange={(e) => setBankModel(e.target.value)} title="Model gambar yang dipakai tombol generate">
              <option value="">Avatarity: nano-banana-pro</option>
              <option value="nano-banana-2.1">Avatarity: nano-banana-2.1</option>
              <option value="gpt-image-1">GPT Image 1 (OpenAI)</option>
              <option value="gpt-image-1.5">GPT Image 1.5 (OpenAI)</option>
            </select>
            <button className="btn-ghost pers-mini" onClick={() => generateMedia(bankModel)} disabled={bankBusy}>
              {bankBusy ? <><span className="pers-spin"></span>Memproses...</> : 'Generate story'}
            </button>
            <button className="btn-ghost pers-mini" onClick={() => generateProfile(bankModel)} disabled={bankBusy}>
              {bankBusy ? <><span className="pers-spin"></span>Memproses...</> : 'Generate foto profil'}
            </button>
          </div>
          {bank.items.length === 0 ? (
            <p className="muted" style={{ fontSize: 13, margin: '12px 0 0' }}>
              Bank kosong. Unggah foto dari galeri kamu (paling natural), atau generate dengan model di atas.
            </p>
          ) : (
            <div className="pers-bank-grid">
              {bank.items.map((c) => (
                <div key={c.id} className={`pers-bank-item ${c.status === 'used' ? 'used' : ''}`}>
                  {/\.(mp4|webm|mov)$/i.test(c.media_path)
                    ? <video src={'file://' + c.media_path} muted />
                    : <img src={'file://' + c.media_path} alt="" />}
                  <div className="pers-bank-cap">{c.caption || '(tanpa caption)'}</div>
                  <div className="pers-bank-meta">{c.status === 'used' ? 'sudah dipakai' : 'tersedia'}</div>
                  <button className="btn-danger-ghost pers-mini" onClick={() => removeContent(c)}>Hapus</button>
                </div>
              ))}
            </div>
          )}
          <div className="modal-btns">
            <button className="btn-ghost" onClick={() => setBank(null)}>Tutup</button>
          </div>
        </Modal>
      )}

      {adopt && adopt.step === 'pick' && (
        <Modal label="Adopsi akun lama" onClose={() => setAdopt(null)} className="pers-modal">
          <h3>Adopsi Akun Lama</h3>
          <p className="modal-hint">Akun IG yang belum punya persona. Persona dibuat <b>mengikuti</b> username & email akun (username tidak diganti).</p>
          {adopt.candidates.length === 0 ? (
            <p className="muted" style={{ fontSize: 13, margin: '12px 0 0' }}>Semua akun IG sudah punya persona.</p>
          ) : (
            <div className="pers-adopt-list">
              {adopt.candidates.map((a) => (
                <div key={a.id} className="pers-adopt-row">
                  <div>
                    <b>{a.name}</b>
                    <div className="muted" style={{ fontSize: 11.5 }}>{a.email}</div>
                  </div>
                  <button className="btn-primary pers-mini" onClick={() => previewAdopt(a.id)} disabled={adoptBusy}>
                    {adoptBusy ? <><span className="pers-spin"></span>Memuat...</> : 'Buat persona'}
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="modal-btns" style={{ justifyContent: 'space-between' }}>
            <button className="btn-ghost" onClick={() => setAdopt(null)}>Tutup</button>
            {adopt.candidates.length > 0 && (
              <button className="btn-primary" onClick={adoptAll} disabled={adoptBusy}>
                {adoptBusy ? <><span className="pers-spin"></span>Memproses...</> : `Adopsi Semua (${adopt.candidates.length})`}
              </button>
            )}
          </div>
        </Modal>
      )}

      {adopt && adopt.step === 'preview' && (
        <Modal label="Persona hasil adopsi" onClose={() => setAdopt(null)} className="pers-modal">
          <h3>Persona untuk {adopt.account.name}</h3>
          <p className="modal-hint">
            Usulan persona{adopt.persona.source === 'ai' ? ' dari AI' : ' (fallback: AI tidak tersedia, lengkapi manual)'}. Username IG tidak diubah.
          </p>
          <div className="grid2">
            <label className="f">Nama persona
              <input className="inp" value={adopt.form.name} onChange={(e) => setAdopt((a) => ({ ...a, form: { ...a.form, name: e.target.value } }))} />
            </label>
            <label className="f">Kota
              <input className="inp" value={adopt.form.city} onChange={(e) => setAdopt((a) => ({ ...a, form: { ...a.form, city: e.target.value } }))} />
            </label>
            <label className="f">Jenis kelamin
              <select className="inp" value={adopt.form.gender} onChange={(e) => setAdopt((a) => ({ ...a, form: { ...a.form, gender: e.target.value } }))}>
                <option value="perempuan">Perempuan</option>
                <option value="laki-laki">Laki-laki</option>
              </select>
            </label>
            <label className="f">Usia
              <input className="inp" type="number" min="13" max="70" value={adopt.form.age} onChange={(e) => setAdopt((a) => ({ ...a, form: { ...a.form, age: e.target.value } }))} />
            </label>
          </div>
          <label className="f">Bio
            <textarea className="inp" value={adopt.form.bio} onChange={(e) => setAdopt((a) => ({ ...a, form: { ...a.form, bio: e.target.value } }))} />
          </label>
          <div className="grid2">
            <label className="f">Minat (pisahkan koma)
              <input className="inp" value={adopt.form.interests} onChange={(e) => setAdopt((a) => ({ ...a, form: { ...a.form, interests: e.target.value } }))} />
            </label>
            <label className="f">Gaya bahasa
              <select className="inp" value={adopt.form.tone} onChange={(e) => setAdopt((a) => ({ ...a, form: { ...a.form, tone: e.target.value } }))}>
                {TONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </div>
          <label className="warm-arm" style={{ marginTop: 10 }}>
            <input type="checkbox" checked={adopt.form.setBio} onChange={(e) => setAdopt((a) => ({ ...a, form: { ...a.form, setBio: e.target.checked } }))} />
            <span>Pasang bio ini ke profil IG <span className="muted">(butuh sesi login + proxy akun hidup)</span></span>
          </label>
          <div className="modal-btns">
            <button className="btn-ghost" onClick={() => setAdopt(null)}>Batal</button>
            <button className="btn-ghost" onClick={regenerateAdopt} disabled={adoptBusy}>{adoptBusy && !adoptStep ? '...' : 'Generate semua'}</button>
            <button className="btn-primary" onClick={applyAdopt} disabled={adoptBusy || !adopt.form.name}>
              {adoptBusy ? <><span className="pers-spin" aria-hidden="true"></span>{adoptStep || 'Menyimpan...'}</> : 'Adopsi'}
            </button>
          </div>
          {adoptBusy && adoptStep && <p className="pers-progress" role="status">{adoptStep}</p>}
        </Modal>
      )}
    </div>
  );
}
