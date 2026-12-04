import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { toastErr, toastOk } from '../toast.js';

const IPV4_RE = /(\d{1,3}(?:\.\d{1,3}){3})/;

// Job yang tercatat sebelum pesan ini diperkaya belum memuat IP-nya. Ambil sekali
// per halaman; kalau gagal, jangan simpan hasil kosong supaya percobaan berikutnya
// masih bisa berhasil saat jaringan pulih.
let ipSekali = null;
function ambilIp() {
  if (!ipSekali) {
    ipSekali = api('/api/net/egress-ip')
      .then((r) => (r && r.ip) || '')
      .catch(() => '')
      .then((ip) => {
        if (!ip) ipSekali = null;
        return ip;
      });
  }
  return ipSekali;
}

function ipDariPesan(note) {
  const m = String(note || '').match(IPV4_RE);
  return m ? m[1] : '';
}

function isIpNotAllowed(note) {
  return /ip[\s_-]*not[\s_-]*allowed/i.test(String(note || ''));
}

// Penanda allowlist tmailor: alamat yang harus didaftarkan operator plus tombol
// salin, supaya tidak perlu membuka ipconfig atau panel tmailor untuk menebaknya.
// Hanya muncul pada job yang gagal karena IpNotAllowed; kartu job lain tetap bersih.
export default function TmailorIp({ note }) {
  const dariPesan = ipDariPesan(note);
  const aktif = isIpNotAllowed(note);
  // IP dari pesan selalu menang; hasil fetch hanya cadangan untuk job lama.
  const [ipCadangan, setIpCadangan] = useState('');
  const [disalin, setDisalin] = useState(false);
  const ip = dariPesan || ipCadangan;

  useEffect(() => {
    if (!aktif || dariPesan || ipCadangan) return undefined;
    let hidup = true;
    ambilIp().then((hasil) => { if (hidup && hasil) setIpCadangan(hasil); });
    return () => { hidup = false; };
  }, [aktif, dariPesan, ipCadangan]);

  useEffect(() => {
    if (!disalin) return undefined;
    const t = setTimeout(() => setDisalin(false), 2000);
    return () => clearTimeout(t);
  }, [disalin]);

  if (!aktif) return null;

  async function salin() {
    if (!ip) return;
    try {
      await navigator.clipboard.writeText(ip);
      setDisalin(true);
      toastOk(`IP ${ip} disalin`);
    } catch {
      toastErr('Gagal menyalin otomatis. Salin angkanya langsung dari pesan di atas.');
    }
  }

  return (
    <div className="ip-copy">
      <span className="ip-copy-label">IP publik mesin:</span>
      <code>{ip || 'tidak terbaca'}</code>
      <button type="button" className="ip-copy-btn" onClick={salin} disabled={!ip}
        aria-label={ip ? `Salin IP publik mesin ${ip}` : 'IP publik mesin belum terbaca'}>
        {disalin ? 'Tersalin' : 'Salin IP'}
      </button>
    </div>
  );
}
