'use strict';
/* Cek sesi IG tanpa form login: ambil cookie terenkripsi dari DB, kirim request
 * beranda IG via proxy akun, lalu putuskan dari cookie sessionid + isi halaman.
 * Tanpa browser — murah, aman untuk dijadwalkan berkala.
 * Hasil per akun ditulis ke accounts.session_checked_at + health_status.
 */
require('dotenv').config();
const https = require('https');
const { getAccountCookies, setAccountSessionCheck, rawAll } = require('./db');

const UA_MOBILE = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const CHECK_TIMEOUT_MS = 30000;

function parseProxy(str) {
  let s = String(str || '').trim();
  if (!s || s === 'direct') return null;
  if (!s.includes('@')) s = s.replace(/^\w+:\/\//, '');
  const m = s.match(/^(?:([^:@]+):([^@]+)@)?([^:@]+):(\d+)$/);
  if (m) return { host: m[3], port: Number(m[4]), username: m[1] || null, password: m[2] || null };
  const p = s.split(':');
  if (p.length >= 4) return { host: p[0], port: Number(p[1]), username: p[2], password: p.slice(3).join(':') };
  return null;
}

// GET satu URL via proxy (CONNECT untuk https) — kembalikan {status, body, setCookies}
function fetchViaProxy(url, proxy, cookieHeader) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const done = (r) => resolve(r);
    const fail = (e) => done({ status: 0, body: '', error: String(e && e.message || e).slice(0, 100) });
    const reqOpts = {
      hostname: u.hostname, port: 443, path: u.pathname + u.search, method: 'GET',
      headers: {
        'User-Agent': UA_MOBILE, 'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'id-ID,id;q=0.9',
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      timeout: CHECK_TIMEOUT_MS,
    };
    const onResp = (res) => {
      let body = '';
      res.on('data', (c) => { if (body.length < 200000) body += c; });
      res.on('end', () => done({ status: res.statusCode, body, setCookies: res.headers['set-cookie'] || [] }));
      res.on('error', fail);
    };
    if (!proxy) {
      const req = https.request(reqOpts, onResp);
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', fail);
      req.end();
      return;
    }
    // Tunnel HTTPS lewat proxy: CONNECT host:443, lalu TLS manual di socket itu.
    const connectReq = https.request({
      host: proxy.host, port: proxy.port, method: 'CONNECT',
      path: `${u.hostname}:443`,
      headers: proxy.username ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(`${proxy.username}:${proxy.password}`).toString('base64') } : {},
      timeout: CHECK_TIMEOUT_MS,
    });
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); return fail(new Error('proxy connect ' + res.statusCode)); }
      const tlsSocket = require('tls').connect({ socket, servername: u.hostname }, () => {
        const req = https.request({ ...reqOpts, createConnection: () => tlsSocket, agent: false }, onResp);
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', fail);
        req.end();
      });
      tlsSocket.on('error', fail);
    });
    connectReq.on('timeout', () => connectReq.destroy(new Error('proxy timeout')));
    connectReq.on('error', fail);
    connectReq.end();
  });
}

// Putuskan sesi dari satu halaman beranda IG.
// Hidup: sessionid ada + halaman tidak menampilkan form login.
function judgePage(html) {
  const hasLogin = /log ?in|daftar sekarang|sign up/i.test(String(html || '').slice(0, 4000));
  const logged = /beranda|stories|sarankan|reels|home feed/i.test(String(html || ''));
  return { hasLogin, logged };
}

async function checkAccountSession(account) {
  const cookies = await getAccountCookies(account.id);
  if (!cookies || !cookies.length) {
    await setAccountSessionCheck(account.id, 'no_session');
    return { accountId: account.id, name: account.name, status: 'no_session', detail: 'belum ada cookie tersimpan' };
  }
  const hasSessionId = cookies.some((c) => c.name === 'sessionid');
  if (!hasSessionId) {
    await setAccountSessionCheck(account.id, 'no_session');
    return { accountId: account.id, name: account.name, status: 'no_session', detail: 'cookie tanpa sessionid' };
  }
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const proxy = parseProxy(account.proxy);
  const r = await fetchViaProxy('https://www.instagram.com/', proxy, cookieHeader);
  if (r.status === 0) {
    // Jaringan/proxy gagal — jangan beri verdict mati, tandai unknown supaya dicek ulang.
    await setAccountSessionCheck(account.id, 'check_failed');
    return { accountId: account.id, name: account.name, status: 'check_failed', detail: r.error || 'request gagal' };
  }
  const j = judgePage(r.body);
  let status, detail;
  if (r.status === 200 && !j.hasLogin) {
    status = 'alive'; detail = 'sessionid diterima, beranda tanpa form login';
  } else if (r.status === 302 || /accounts\/login/.test(r.body || '')) {
    status = 'dead'; detail = 'diarahkan ke halaman login (sessionid invalid)';
  } else if (j.hasLogin && !j.logged) {
    status = 'dead'; detail = 'halaman menampilkan form login';
  } else {
    status = 'unknown'; detail = `HTTP ${r.status}, pola halaman tidak pasti`;
  }
  await setAccountSessionCheck(account.id, status);
  return { accountId: account.id, name: account.name, status, detail };
}

// Cek semua akun IG yang punya cookie tersimpan. Batasi per loop supaya
// rate-limit IG tidak kena massal saat dipanggil worker.
async function checkAllSessions({ limit = 50, onlyPlatform = 'ig' } = {}) {
  const rows = await rawAll(`
    SELECT id, name, email, proxy, platform, status
    FROM accounts
    WHERE platform IN ('${onlyPlatform}', 'instagram')
      AND cookies_json IS NOT NULL AND cookies_json != ''
    ORDER BY COALESCE(session_checked_at, '') ASC
    LIMIT ?
  `, [limit]);
  const results = [];
  for (const acc of rows) {
    results.push(await checkAccountSession(acc));
    await new Promise((r) => setTimeout(r, 3000 + Math.floor(Math.random() * 4000)));
  }
  const summary = results.reduce((m, r) => { m[r.status] = (m[r.status] || 0) + 1; return m; }, {});
  return { checked: results.length, summary, results };
}

module.exports = { checkAccountSession, checkAllSessions, judgePage };
