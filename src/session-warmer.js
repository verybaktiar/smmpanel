'use strict';
/* Warming sesi otomatis (prioritas 2): buka Instagram sesaat lewat profil
 * persisten akun (headless) supaya sesi dianggap aktif — cookie jarang dipakai
 * adalah sesi yang paling cepat dianggap mati oleh IG.
 *
 * Beda dengan account-warming.js (ritme posting/like akun muda): modul ini HANYA
 * menjaga sesi tetap hidup, tanpa interaksi berisiko. Aman dijadwalkan berkala
 * untuk semua akun aktif ber-cookie.
 */
require('dotenv').config();
const { openAccountBrowser } = require('./browser');
const { getAccountCookies, rawAll, setAccountSessionCheck } = require('./db');

const HOME_DWELL_MS = parseInt(process.env.SESSION_WARM_DWELL_MS) || 12000;
const BETWEEN_MS = parseInt(process.env.SESSION_WARM_BETWEEN_MS) || 20000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function warmOne(account) {
  const cookies = await getAccountCookies(account.id);
  const hasSession = cookies && cookies.some((c) => c.name === 'sessionid');
  if (!hasSession) {
    return { accountId: account.id, name: account.name, ok: false, skipped: 'no_session' };
  }
  let context = null;
  try {
    ({ context } = await openAccountBrowser(account, { headless: true }));
    const page = await context.newPage();
    await page.goto('https://www.instagram.com/', { timeout: 60000, waitUntil: 'domcontentloaded' });
    // Diamkan sebentar seperti orang membuka feed — memberi sinyal "sesi dipakai"
    // tanpa interaksi apa pun (tanpa klik, tanpa scroll).
    await sleep(HOME_DWELL_MS);
    const text = await page.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '');
    const looksLoggedOut = /log ?in|daftar sekarang/i.test(String(text).slice(0, 2000));
    await setAccountSessionCheck(account.id, looksLoggedOut ? 'dead' : 'alive');
    return {
      accountId: account.id, name: account.name,
      ok: !looksLoggedOut, status: looksLoggedOut ? 'dead' : 'alive',
    };
  } catch (e) {
    return { accountId: account.id, name: account.id && account.name, ok: false, error: String(e.message || e).slice(0, 120) };
  } finally {
    if (context) await context.close().catch(() => {});
  }
}

// Hangatkan sejumlah akun IG aktif. Batasi per loop supaya tidak memicu
// checkpoint massal dari IP yang sama.
async function warmAllSessions({ limit = 20 } = {}) {
  const rows = await rawAll(`
    SELECT a.id, a.name, a.platform, a.proxy
    FROM accounts a
    WHERE a.platform IN ('ig', 'instagram')
      AND a.status = 'active'
      AND a.cookies_json IS NOT NULL AND a.cookies_json != ''
    ORDER BY COALESCE(a.last_activity_at, a.session_checked_at, '') ASC
    LIMIT ?
  `, [limit]);
  const results = [];
  for (const acc of rows) {
    results.push(await warmOne(acc));
    await sleep(BETWEEN_MS);
  }
  const ok = results.filter((r) => r.ok).length;
  const dead = results.filter((r) => r.status === 'dead').length;
  const failed = results.filter((r) => !r.ok && !r.status).length;
  return { warmed: results.length, ok, dead, failed, results };
}

module.exports = { warmOne, warmAllSessions };
