import { useEffect, useMemo, useState } from 'react';
import { api, ensureKey } from '../api.js';

/* Halaman percobaan: Posting memakai bahasa visual Dashdark X asli.
   Kelas .card, .btn, .form-control, .badge, .table berasal dari Hummingbird,
   bukan CSS buatan sendiri. Tujuannya menilai apakah tema itu cukup untuk
   halaman kerja yang padat, tanpa mengubah halaman Posting yang sedang dipakai.

   Data diambil dari API yang sama (/api/accounts, /api/schedules) supaya angka
   yang tampil nyata, bukan contoh. */

// Halaman ini bukan entry utama, jadi modul api.js tidak diimpor oleh main.jsx.
// ensureKey() dijalankan manual supaya header X-API-Key terisi sebelum request.
async function getJson(path) {
  await ensureKey();
  return api(path);
}

const STATUS = {
  pending: { label: 'Menunggu', cls: 'badge-subtle-warning' },
  processing: { label: 'Diproses', cls: 'badge-subtle-info' },
  done: { label: 'Terkirim', cls: 'badge-subtle-success' },
  failed: { label: 'Gagal', cls: 'badge-subtle-danger' },
};

const fmtWhen = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? (v || '–')
    : d.toLocaleString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export default function TrialPosting() {
  const [tab, setTab] = useState('fb');
  const [accounts, setAccounts] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [state, setState] = useState('loading');
  const [err, setErr] = useState('');
  const [picked, setPicked] = useState([]);
  const [query, setQuery] = useState('');
  const [body, setBody] = useState(
    'Promo kopi susu akhir pekan: beli 1 gratis 1 setiap Sabtu jam 10.00 sampai 14.00. Tunjukkan unggahan ini di kasir.',
  );
  const [time, setTime] = useState('09:30');
  // Di bawah 1024px sidebar jadi drawer (pola offcanvas Dashdark): tertutup
  // secara bawaan, dibuka lewat tombol di top bar, ditutup oleh overlay/Escape.
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    if (!navOpen) return undefined;
    const esc = (e) => {
      if (e.key === 'Escape') setNavOpen(false);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [navOpen]);

  useEffect(() => {
    let alive = true;
    setState('loading');
    Promise.all([getJson('/api/accounts'), getJson('/api/schedules')])
      .then(([a, s]) => {
        if (!alive) return;
        const want = tab === 'ig' ? 'ig' : 'fb';
        const own = Array.isArray(a) ? a.filter((x) => x.platform === want) : [];
        const names = new Set(own.map((x) => x.name));
        setAccounts(own);
        setSchedules(
          Array.isArray(s) ? s.filter((x) => (x.platform ? x.platform === want : names.has(x.account))) : [],
        );
        setPicked([]);
        setState('ready');
      })
      .catch((e) => {
        if (!alive) return;
        setErr(e.message || 'tidak diketahui');
        setState('error');
      });
    return () => {
      alive = false;
    };
  }, [tab]);

  const active = useMemo(() => accounts.filter((a) => a.status === 'active'), [accounts]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? active.filter((a) => String(a.name || '').toLowerCase().includes(q)) : active;
  }, [active, query]);

  const kpi = {
    active: active.length,
    wait: schedules.filter((s) => s.status === 'pending' || s.status === 'processing').length,
    done: schedules.filter((s) => s.status === 'done').length,
    failed: schedules.filter((s) => s.status === 'failed').length,
  };

  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <div className="mx-auto grid min-h-dvh max-w-(--shell-width) lg:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]">
      {/* Overlay drawer: murni sentuh, disembunyikan dari pembaca layar. */}
      {navOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          aria-hidden="true"
          onClick={() => setNavOpen(false)}
        />
      )}
      {/* Sidebar: .list-group/.list-group-item dari Hummingbird. Di bawah lg ia
          menempel di kiri sebagai drawer (translate), di lg+ jadi kolom tetap. */}
      <aside
        id="trial-nav"
        aria-label="Navigasi percobaan"
        className={`border-e border-default bg-default max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:w-72 max-lg:overflow-y-auto max-lg:transition-transform ${
          navOpen ? 'max-lg:translate-x-0' : 'max-lg:-translate-x-full'
        } lg:sticky lg:top-0 lg:h-dvh lg:overflow-y-auto`}
      >
        <div className="flex flex-col gap-6 px-7 pt-9 pb-8">
          <div className="flex items-center gap-3">
            <span className="grid size-8 place-items-center rounded-md bg-primary text-xs font-bold text-inverse">S</span>
            <div className="min-w-0">
              <p className="mb-0 truncate text-sm font-semibold text-default">SMM AutoPost</p>
              <p className="mb-0 text-xs text-subtle">Trial tema</p>
            </div>
          </div>

          <nav className="list-group flex flex-col" aria-label="Navigasi percobaan">
            <span className="px-0 pb-2 text-xs font-medium text-subtle">Facebook</span>
            {[
              ['Dashboard FB', false],
              ['Akun Facebook', false],
              ['Posting FB', true],
              ['Auto Like FB', false],
              ['Auto Komentar FB', false],
            ].map(([label, on]) => (
              <a
                key={label}
                href="#"
                onClick={(e) => e.preventDefault()}
                aria-current={on ? 'page' : undefined}
                className={`list-group-item list-group-item-action flex h-10 items-center border-s-[3px] ps-3 text-sm no-underline ${
                  on ? 'active border-primary' : 'border-transparent'
                }`}
              >
                {label}
              </a>
            ))}

            <span className="px-0 pb-2 pt-5 text-xs font-medium text-subtle">Instagram</span>
            {['Akun Instagram', 'Posting IG', 'Like Instagram'].map((label) => (
              <a
                key={label}
                href="#"
                onClick={(e) => e.preventDefault()}
                className="list-group-item list-group-item-action flex h-10 items-center border-s-[3px] border-transparent ps-3 text-sm no-underline"
              >
                {label}
              </a>
            ))}

            <span className="px-0 pb-2 pt-5 text-xs font-medium text-subtle">Sistem</span>
            {['Monitoring', 'Proxy', 'Pengaturan'].map((label) => (
              <a
                key={label}
                href="#"
                onClick={(e) => e.preventDefault()}
                className="list-group-item list-group-item-action flex h-10 items-center border-s-[3px] border-transparent ps-3 text-sm no-underline"
              >
                {label}
              </a>
            ))}
          </nav>

          <div className="mt-auto flex items-center gap-2.5 border-t border-subtle pt-5">
            <span className="grid size-8 place-items-center rounded-full bg-highlight text-xs font-semibold text-default">A</span>
            <div className="min-w-0">
              <p className="mb-0 truncate text-sm font-medium text-default">Admin</p>
              <p className="mb-0 text-xs text-subtle">operator</p>
            </div>
          </div>
        </div>
      </aside>

      <main className="min-w-0 px-4 pt-6 pb-12 sm:px-6 lg:px-12 lg:pt-10">
        {/* Top bar ponsel: logo + tombol menu, seperti layout.hbs Dashdark. */}
        <div className="mb-5 flex h-10 items-center justify-between border-b border-subtle pb-4 lg:hidden">
          <div className="flex items-center gap-2.5">
            <span className="grid size-7 place-items-center rounded-md bg-primary text-[11px] font-bold text-inverse">S</span>
            <span className="text-sm font-semibold text-default">SMM AutoPost</span>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-subtle-neutral"
            aria-label="Buka navigasi"
            aria-expanded={navOpen}
            aria-controls="trial-nav"
            onClick={() => setNavOpen(true)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M3 6h18M3 12h18M3 18h18" />
            </svg>
          </button>
        </div>

        {/* Header halaman: pola yang sama dengan index.html Dashdark */}
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div>
            <h1 className="mb-1.5 text-[1.375rem] leading-tight font-semibold">
              Posting {tab === 'ig' ? 'Instagram' : 'Facebook'}
            </h1>
            <p className="mb-0 text-xs text-subtle">
              {state === 'ready'
                ? `${active.length} akun siap · ${kpi.wait ? `${kpi.wait} jadwal menunggu` : 'antrean kosong'}`
                : state === 'error'
                  ? 'Data akun tidak terbaca.'
                  : 'Memuat data akun.'}
            </p>
          </div>
          <div className="flex gap-4">
            <button type="button" className="btn btn-subtle-neutral">
              Ekspor
            </button>
            <button type="button" className="btn btn-primary">
              Akun
            </button>
          </div>
        </div>

        {state === 'error' && (
          <div className="card mt-6">
            <div className="card-body text-sm text-danger">Gagal memuat: {err}</div>
          </div>
        )}

        {/* KPI: empat .card dengan angka dari API. Di ponsel dua kolom supaya
            keempat angka tetap terlihat tanpa menggulir satu kartu per layar. */}
        <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {[
            ['Akun aktif', kpi.active, 'text-success'],
            ['Jadwal menunggu', kpi.wait, 'text-warning'],
            ['Jadwal terkirim', kpi.done, 'text-primary'],
            ['Jadwal gagal', kpi.failed, 'text-danger'],
          ].map(([label, value, tone]) => (
            <div className="card" key={label}>
              <div className="card-body py-5">
                <div className="flex h-5 items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs text-subtle">{label}</span>
                  <span className={`size-1.5 rounded-full ${tone.replace('text-', 'bg-')}`} aria-hidden="true" />
                </div>
                <div className="mt-3 flex items-center gap-1.5">
                  <span className="text-2xl leading-none font-semibold text-default">{value}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_23.125rem]">
          {/* Editor */}
          <section className="card" aria-labelledby="composer-title">
            <div className="card-body">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-subtle pb-4">
                <div>
                  <h2 id="composer-title" className="card-title mb-1 text-base font-semibold text-default">
                    Tulis postingan
                  </h2>
                  <p className="mb-0 text-xs text-subtle">Satu teks dipakai untuk kirim sekarang maupun jadwal.</p>
                </div>
                <div className="flex gap-2" role="tablist" aria-label="Platform">
                  {[
                    ['fb', 'Facebook'],
                    ['ig', 'Instagram'],
                  ].map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={tab === id}
                      className={`btn ${tab === id ? 'btn-primary' : 'btn-subtle-neutral'}`}
                      onClick={() => setTab(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Akun: pencarian .input-group-icon + daftar .form-check */}
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-default">Akun pengirim</span>
                  <span className="text-xs tabular-nums text-subtle">
                    {picked.length} dari {active.length} dipilih
                  </span>
                </div>

                {picked.length > 0 && (
                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {picked.map((id) => {
                      const a = active.find((x) => x.id === id);
                      if (!a) return null;
                      return (
                        <span key={id} className="badge badge-subtle-primary flex items-center gap-1.5 py-1">
                          <span className="grid size-4 place-items-center rounded-full bg-primary text-[9px] text-inverse">
                            {(a.name || '?')[0].toUpperCase()}
                          </span>
                          {a.name}
                          <button
                            type="button"
                            className="ms-0.5 border-0 bg-transparent p-0 text-xs leading-none text-inverse"
                            aria-label={`Hapus ${a.name}`}
                            onClick={() => toggle(id)}
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                <div className="input-group-icon">
                  <input
                    type="search"
                    className="form-control h-10.5 text-xs"
                    placeholder="Cari akun"
                    aria-label="Cari akun"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>

                <div className="mt-2 max-h-52 overflow-y-auto rounded-md border border-default">
                  {visible.length === 0 && <p className="mb-0 px-3 py-4 text-xs text-subtle">Tidak ada akun aktif.</p>}
                  {visible.map((a) => (
                    <label
                      key={a.id}
                      className="form-check m-0 flex cursor-pointer items-center gap-2.5 px-3 py-2.5 hover:bg-highlight"
                    >
                      <input
                        type="checkbox"
                        className="form-check-input"
                        checked={picked.includes(a.id)}
                        onChange={() => toggle(a.id)}
                      />
                      <span className="grid size-6 place-items-center rounded-full bg-muted text-[10px] font-semibold text-default">
                        {(a.name || '?')[0].toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm text-default">{a.name}</span>
                      <span className="badge badge-subtle-success">aktif</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Teks */}
              <div className="mt-5">
                <label className="mb-2 block text-sm font-medium text-default" htmlFor="trial-body">
                  Isi postingan
                </label>
                <div className="relative">
                  <textarea
                    id="trial-body"
                    rows={6}
                    className="form-control resize-y pb-7 text-sm leading-relaxed"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                  />
                  <span className="pointer-events-none absolute right-2.5 bottom-2 rounded bg-subtle px-1 text-[11px] tabular-nums text-subtle">
                    {body.length.toLocaleString('id-ID')} / 5.000
                  </span>
                </div>
                <p className="mb-0 mt-1.5 text-xs text-subtle">Teks ini juga dipakai ketika menjadwalkan.</p>
              </div>

              {/* Media */}
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-default">Media</span>
                  <div className="flex gap-1.5">
                    <button type="button" className="btn btn-sm btn-primary">
                      Upload
                    </button>
                    <button type="button" className="btn btn-sm btn-subtle-neutral">
                      AI gambar
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-md border border-default p-2.5">
                  <div className="grid size-12 shrink-0 place-items-center rounded bg-gradient-to-br from-indigo-900 via-fuchsia-900 to-orange-900 text-[10px] text-inverse">
                    16:10
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="mb-0 truncate text-sm text-default">promo-kopi.jpg</p>
                    <p className="mb-0 text-xs text-subtle">248 KB · dipakai di semua akun</p>
                  </div>
                  <button type="button" className="btn btn-sm btn-subtle-neutral">
                    Ganti
                  </button>
                </div>
              </div>

              {/* Footer aksi */}
              <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-subtle pt-4">
                <p className="mb-0 min-w-0 flex-1 text-xs text-subtle">
                  {picked.length ? `${picked.length} akun dikirim berurutan.` : 'Centang akun untuk mengaktifkan tombol.'}
                </p>
                <div className="flex gap-2">
                  <button type="button" className="btn btn-subtle-neutral" disabled={!time}>
                    Jadwalkan
                  </button>
                  <button type="button" className="btn btn-primary" disabled={!picked.length || !body.trim()}>
                    {picked.length > 1 ? `Kirim ke ${picked.length} akun` : 'Kirim sekarang'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* Rail: pratinjau, antrean, jadwal */}
          <div className="flex flex-col gap-4">
            <section className="card" aria-labelledby="preview-title">
              <div className="card-body">
                <h2 id="preview-title" className="card-title mb-3 text-sm font-normal text-subtle">
                  Pratinjau
                </h2>
                <div className="flex items-center gap-2.5">
                  <span className="grid size-8 place-items-center rounded-full bg-secondary text-xs font-semibold text-inverse">
                    {picked.length ? (active.find((a) => a.id === picked[0])?.name || '?')[0].toUpperCase() : 'P'}
                  </span>
                  <div className="min-w-0">
                    <p className="mb-0 truncate text-sm font-medium text-default">
                      {picked.length ? active.find((a) => a.id === picked[0])?.name : 'Pilih akun'}
                    </p>
                    <p className="mb-0 text-xs text-subtle">baru saja</p>
                  </div>
                </div>
                <p className="mb-0 mt-3 text-sm leading-relaxed text-default">
                  {body.trim() || 'Teks postingan tampil di sini.'}
                </p>
                <div className="mt-3 aspect-[16/10] rounded-md bg-gradient-to-br from-indigo-950 via-fuchsia-950 to-orange-950" />
              </div>
            </section>

            <section className="card" aria-labelledby="queue-title">
              <div className="card-body">
                <div className="mb-3 flex items-center justify-between">
                  <h2 id="queue-title" className="card-title mb-0 text-sm font-normal text-subtle">
                    Antrean
                  </h2>
                  <span className="text-xs text-subtle">{kpi.wait} menunggu</span>
                </div>
                {schedules.length === 0 ? (
                  <p className="mb-0 text-xs text-subtle">Belum ada jadwal untuk platform ini.</p>
                ) : (
                  <div className="flex flex-col">
                    {schedules.slice(0, 4).map((s) => {
                      const st = STATUS[s.status] || { label: s.status || 'Tak dikenal', cls: 'badge-subtle-secondary' };
                      return (
                        <div
                          key={s.id}
                          className="flex items-center gap-2.5 border-b border-subtle py-2 last:border-b-0"
                        >
                          <span className="min-w-0 flex-1 truncate text-sm text-default">
                            {s.account || `#${s.account_id}`}
                          </span>
                          <span className="text-xs tabular-nums text-subtle">{fmtWhen(s.scheduled_at)}</span>
                          <span className={`badge ${st.cls}`}>{st.label}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            <section className="card" aria-labelledby="sched-title">
              <div className="card-body">
                <h2 id="sched-title" className="card-title mb-3 text-sm font-normal text-subtle">
                  Jadwalkan
                </h2>
                <label className="mb-1.5 block text-xs text-subtle" htmlFor="trial-time">
                  Jam kirim
                </label>
                <input
                  id="trial-time"
                  type="time"
                  className="form-control text-sm"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
                <button type="button" className="btn btn-subtle-neutral mt-3 w-full" disabled={!picked.length}>
                  Simpan jadwal
                </button>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
