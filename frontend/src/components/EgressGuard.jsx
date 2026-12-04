import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { toastErr, toastOk } from '../toast.js';

const TMAILOR_URL = 'https://platform.tmailor.com';

// Satu tempat untuk menerjemahkan balasan endpoint jadi state panel, dipakai
// pemuatan awal (di dalam effect) dan tombol cek ulang.
function terapkan(hasil, setData, setGalat) {
  if (!hasil || hasil.error) {
    setGalat((hasil && hasil.error) || 'status IP publik tidak terbaca');
    return;
  }
  setGalat('');
  setData(hasil);
}

function waktu(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
}

// Peringatan dini allowlist tmailor: muncul hanya kalau IP publik mesin berbeda
// dari IP yang dipakai job sukses terakhir. Tujuannya operator memperbarui
// allowlist SEBELUM job berikutnya berhenti di langkah inbox.
export default function EgressGuard() {
  const [data, setData] = useState(null);
  const [galat, setGalat] = useState('');
  const [sibuk, setSibuk] = useState(false);

  async function muat(force) {
    const r = await api(`/api/net/egress-guard${force ? '?force=1' : ''}`).catch(() => null);
    terapkan(r, setData, setGalat);
  }

  useEffect(() => {
    let hidup = true;
    api('/api/net/egress-guard')
      .catch(() => null)
      .then((r) => { if (hidup) terapkan(r, setData, setGalat); });
    return () => { hidup = false; };
  }, []);

  async function salin() {
    if (!data || !data.sekarang) return;
    try {
      await navigator.clipboard.writeText(data.sekarang);
      toastOk(`IP ${data.sekarang} disalin`);
    } catch {
      toastErr('Gagal menyalin otomatis. Salin angkanya langsung dari peringatan di atas.');
    }
  }

  async function tandai() {
    setSibuk(true);
    try {
      const r = await api('/api/net/egress-guard/adopt', { method: 'POST' });
      if (!r || r.error) {
        toastErr((r && r.error) || 'Gagal menandai IP acuan');
        return;
      }
      setGalat('');
      setData(r);
      toastOk('IP acuan diperbarui');
    } catch {
      toastErr('Gagal menandai IP acuan');
    } finally {
      setSibuk(false);
    }
  }

  if (galat) {
    return (
      <div className="egress-warn is-error" role="status">
        <div className="egress-warn-text">
          <strong>IP publik mesin tidak terbaca</strong>
          <span>Peringatan allowlist tmailor belum bisa dicek. {galat}</span>
        </div>
        <div className="egress-warn-actions">
          <button type="button" className="btn-ghost" onClick={() => muat(true)}>Cek ulang</button>
        </div>
      </div>
    );
  }

  if (!data || !data.berubah) return null;

  const lama = data.terakhir || {};
  return (
    <div className="egress-warn" role="alert">
      <div className="egress-warn-text">
        <strong>IP publik mesin berubah</strong>
        <span>
          Job sukses terakhir memakai <code>{lama.ip}</code>{lama.at ? ` (${waktu(lama.at)})` : ''}, sekarang mesin keluar dari <code>{data.sekarang}</code>.
          Perbarui daftar IP yang diizinkan tmailor sebelum job berikutnya, kalau tidak inbox temp-mail ditolak dengan IpNotAllowed.
        </span>
      </div>
      <div className="egress-warn-actions">
        <button type="button" className="btn-ghost" onClick={salin}>Salin IP baru</button>
        <a className="btn-ghost" href={TMAILOR_URL} target="_blank" rel="noreferrer">Buka allowlist</a>
        <button type="button" className="btn-primary" onClick={tandai} disabled={sibuk}>
          {sibuk ? 'Menyimpan...' : 'Tandai sudah diperbarui'}
        </button>
      </div>
    </div>
  );
}
