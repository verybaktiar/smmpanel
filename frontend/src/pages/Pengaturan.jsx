import '../ui.css';
import './AI.css';
import AiSettings from '../components/AiSettings.jsx';
import TmailorSettings from '../components/TmailorSettings.jsx';

// Semua kredensial layanan pendukung di satu halaman: koneksi AI dan temp-mail
// tmailor. Halaman platform cukup menautkan ke sini, tidak menyalin kartunya.
// Kelas ai-page dibawa supaya variabel warna panel koneksi AI tetap terdefinisi.
export default function Pengaturan() {
  return (
    <div className="ai-page pengaturan-page">
      <div className="acc-hero">
        <div>
          <h1 className="page-title">Pengaturan</h1>
          <p className="page-sub" style={{ margin: 0 }}>
            Kredensial layanan pendukung yang dipakai semua jalur create, posting, dan farm.
          </p>
        </div>
      </div>
      <AiSettings />
      <TmailorSettings />
    </div>
  );
}
