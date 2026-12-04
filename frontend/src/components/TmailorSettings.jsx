import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { confirmDlg } from '../dialog.js';
import { toastErr, toastOk } from '../toast.js';

// Penerjemah balasan endpoint jadi state kartu, dipakai pemuatan awal dan tombol
// coba lagi supaya keduanya menampilkan hasil yang sama.
function terapkan(hasil, setCfg, setDetik, setErr, setState, setJalur) {
  if (!hasil || hasil.error) {
    setErr((hasil && hasil.error) || 'Pengaturan tmailor tidak terbaca');
    setState('error');
    return;
  }
  setCfg(hasil);
  setJalur(hasil.mode === 'web' ? 'web' : 'api');
  setDetik(hasil.timeoutMs ? String(Math.round(hasil.timeoutMs / 1000)) : '');
  setState('ready');
}

// Kartu pengaturan temp-mail tmailor. Key disimpan di server (config/tmailor.json)
// dan tidak pernah dikirim balik ke browser, jadi kolom hanya untuk mengganti.
export default function TmailorSettings({ id = 'pengaturan-tmailor' }) {
  const [cfg, setCfg] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | error
  const [err, setErr] = useState('');
  const [key, setKey] = useState('');
  const [detik, setDetik] = useState('');
  const [jalur, setJalur] = useState('api'); // api | web
  const [busy, setBusy] = useState(''); // '' | 'save' | 'test'
  const [test, setTest] = useState(null);

  async function muat() {
    const r = await api('/api/mail/tmailor/config').catch(() => null);
    terapkan(r, setCfg, setDetik, setErr, setState, setJalur);
  }

  useEffect(() => {
    let hidup = true;
    api('/api/mail/tmailor/config')
      .catch(() => null)
      .then((r) => { if (hidup) terapkan(r, setCfg, setDetik, setErr, setState, setJalur); });
    return () => { hidup = false; };
  }, []);

  async function simpan(e) {
    e.preventDefault();
    setBusy('save');
    setTest(null);
    const body = { mode: jalur };
    if (key.trim()) body.apiKey = key.trim();
    const n = Number(String(detik).replace(',', '.'));
    body.timeoutMs = String(detik).trim() && Number.isFinite(n) ? Math.round(n * 1000) : '';
    const r = await api('/api/mail/tmailor/config', { method: 'PUT', body: JSON.stringify(body) });
    setBusy('');
    if (!r || r.error) {
      toastErr('Gagal simpan: ' + ((r && r.error) || 'tidak ada balasan'));
      return;
    }
    setCfg(r);
    setDetik(r.timeoutMs ? String(Math.round(r.timeoutMs / 1000)) : '');
    setKey('');
    toastOk('Pengaturan tmailor tersimpan');
  }

  async function uji() {
    setBusy('test');
    setTest(null);
    const isi = { mode: jalur };
    if (key.trim()) isi.apiKey = key.trim();
    const body = JSON.stringify(isi);
    const r = await api('/api/mail/tmailor/test', { method: 'POST', body });
    setBusy('');
    if (!r || r.error) {
      setTest({ ok: false, text: (r && r.error) || 'Uji koneksi tidak mendapat balasan.' });
      return;
    }
    const lama = (r.ms / 1000).toFixed(1).replace('.', ',');
    const ip = r.ip ? ` IP mesin: ${r.ip}.` : '';
    setTest({
      ok: true,
      text: r.mode === 'web'
        ? `Halaman tmailor terbuka dan alamat uji dibuat (${lama} detik): ${r.email}.${ip}`
        : `Tersambung, key diterima tmailor (${lama} detik).${ip}`,
    });
  }

  async function hapusKey() {
    const ok = await confirmDlg({
      title: 'Hapus API key tmailor tersimpan?',
      message: 'Temp-mail akan kembali memakai TMAILOR_API_KEY dari .env. Kalau .env juga kosong, job yang memakai tmailor berhenti sampai key diisi lagi.',
      okLabel: 'Hapus key',
      danger: true,
    });
    if (!ok) return;
    const r = await api('/api/mail/tmailor/config', { method: 'PUT', body: JSON.stringify({ clearKey: true }) });
    if (!r || r.error) return toastErr('Gagal: ' + ((r && r.error) || 'tidak ada balasan'));
    setCfg(r);
    setTest(null);
    toastOk('Key tmailor tersimpan dihapus');
  }

  if (state === 'loading') {
    return (
      <section className="card tm-set" id={id} aria-busy="true">
        <div className="loading">Memuat pengaturan tmailor...</div>
      </section>
    );
  }

  if (state === 'error') {
    return (
      <section className="card tm-set" id={id}>
        <div className="tm-set-head">
          <h3>Temp-mail tmailor</h3>
        </div>
        <p className="tm-test is-bad" role="alert">{err}</p>
        <button type="button" className="btn-ghost" onClick={() => { setState('loading'); muat(); }}>Coba lagi</button>
      </section>
    );
  }

  const sumber = cfg.keySource === 'file' ? 'kartu ini' : '.env';
  const catatanKey = cfg.mode === 'web'
    ? 'Jalur web tidak memakai API key. Kolom ini hanya disimpan untuk dipakai lagi saat kembali ke jalur API.'
    : (cfg.hasKey
      ? `Key aktif dari ${sumber} (${cfg.keyHint}). Isi kolom hanya untuk mengganti.`
      : 'Belum ada API key. Ambil dari platform.tmailor.com, lalu tempel di sini.');

  return (
    <section className="card tm-set" id={id} aria-labelledby={`${id}-judul`}>
      <div className="tm-set-head">
        <h3 id={`${id}-judul`}>Temp-mail tmailor</h3>
        <span className={`tm-chip ${cfg.configured ? 'is-on' : 'is-off'}`}>
          {cfg.configured ? 'Siap dipakai' : 'Key belum ada'}
        </span>
      </div>
      <p className="tm-hint">
        Dipakai jalur temp-mail tmailor di signup HP dan pembuatan akun TikTok. Perubahan
        langsung berlaku tanpa restart server, tapi allowlist IP tetap diatur di platform tmailor.
      </p>

      <form onSubmit={simpan} noValidate>
        <label className="f">Jalur temp-mail
          <select className="inp" value={jalur}
            onChange={(e) => { setJalur(e.target.value); setTest(null); }}
            disabled={busy === 'save'}>
            <option value="api">API key tmailor — perlu allowlist IP</option>
            <option value="web">Halaman web tmailor — tanpa API key</option>
          </select>
        </label>
        <p className="tm-note">
          Jalur web membuka tmailor.com di browser headless lalu membaca inbox-nya: tidak memakai
          API key, jadi tidak terpengaruh allowlist IP, tapi lebih lambat (beberapa detik per alamat)
          dan bergantung pada tampilan halaman tmailor.
        </p>

        <label className="f">API key
          <input className="inp" type="password" autoComplete="off" spellCheck={false}
            value={key}
            onChange={(e) => { setKey(e.target.value); setTest(null); }}
            placeholder={cfg.hasKey ? `Tersimpan ${cfg.keyHint}, isi untuk mengganti` : 'Tempel API key tmailor'}
            disabled={busy === 'save'} />
        </label>
        <p className="tm-note">{catatanKey}</p>

        <label className="f">Batas tunggu per panggilan (detik)
          <input className="inp" inputMode="numeric" value={detik}
            onChange={(e) => { setDetik(e.target.value.replace(/[^\d.,]/g, '')); setTest(null); }}
            placeholder="20"
            disabled={busy === 'save'} />
        </label>
        <p className="tm-note">Kosongkan untuk kembali ke nilai .env atau bawaan 20 detik.</p>

        {test && <p className={`tm-test ${test.ok ? 'is-ok' : 'is-bad'}`} role="status">{test.text}</p>}

        <div className="tm-actions">
          <button type="submit" className="btn-primary" disabled={!!busy}>
            {busy === 'save' ? 'Menyimpan...' : 'Simpan'}
          </button>
          <button type="button" className="btn-ghost" disabled={!!busy} onClick={uji}>
            {busy === 'test' ? 'Menguji...' : 'Uji koneksi'}
          </button>
          {cfg.hasKey && cfg.keySource === 'file' && (
            <button type="button" className="btn-danger-ghost" disabled={!!busy} onClick={hapusKey}>
              Hapus key
            </button>
          )}
        </div>
        <p className="tm-note tm-file">
          Tersimpan di {cfg.file} pada server ini. Uji koneksi memanggil API tmailor, jadi hanya
          membuktikan key dan IP mesin, bukan allowlist job.
        </p>
      </form>
    </section>
  );
}
