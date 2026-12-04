'use strict';
// IP publik (egress) mesin ini sebagaimana dilihat layanan luar.
// Dipakai pesan error tmailor IpNotAllowed: operator butuh alamat persis yang
// harus didaftarkan di allowlist platform.tmailor.com, bukan tebakan.
//
// Kenapa IPv4 saja: allowlist tmailor hanya menerima alamat IPv4, dan di host
// dual-stack fetch bisa keluar lewat IPv6 sehingga alamatnya tidak cocok.
// Kenapa di-cache: pesan error dibangun di tengah job, dan satu panggilan HTTP
// tambahan per langkah hanya memperlambat run tanpa alasan.
const dns = require('dns');

try { dns.setDefaultResultOrder('ipv4first'); } catch (e) { /* Node lama: urutan bawaan */ }

const TTL_MS = 10 * 60 * 1000;
const SUMBER = ['https://api.ipify.org', 'https://ipv4.icanhazip.com'];

let cache = { ip: '', at: 0 };
let berjalan = null;

function validIpv4(nilai) {
  const m = String(nilai || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return !!m && m.slice(1).every((n) => Number(n) <= 255);
}

async function ambil() {
  for (const url of SUMBER) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    try {
      const r = await fetch(url, { signal: ctl.signal, headers: { accept: 'text/plain' } });
      if (r.ok) {
        const ip = (await r.text()).trim();
        if (validIpv4(ip)) return ip;
      }
    } catch (e) {
      // Sumber berikutnya; jaringan bisa memblokir salah satu host.
    } finally {
      clearTimeout(t);
    }
  }
  return '';
}

// IP publik IPv4 mesin ini. String kosong berarti pembacaan gagal (offline atau
// semua sumber cek IP tidak menjawab); pemanggil yang memutuskan cara menjelaskannya.
async function publicIp(opts) {
  const force = !!(opts && opts.force);
  if (!force && cache.ip && Date.now() - cache.at < TTL_MS) return cache.ip;
  if (!berjalan) {
    berjalan = ambil()
      .then((ip) => {
        if (ip) cache = { ip, at: Date.now() };
        return ip || cache.ip || '';
      })
      .catch(() => cache.ip || '')
      .finally(() => { berjalan = null; });
  }
  return berjalan;
}

module.exports = { publicIp, validIpv4 };
