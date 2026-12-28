'use strict';
// Eksekutor warming: jalankan jatah harian (view/like/follow) via browser profil akun.
// Default DRY-RUN (buka + scroll + hitung, tanpa klik) sampai dipersenjatai via panel.
// Aturan: jam manusia 07-22 WIB, jeda acak, kuota dari account-warming, proxy sticky akun.
// Persona: bila akun punya persona, follow/like mengarah ke minat persona & jam
// eksekusi mengikuti jam aktif persona (bukan jam global), supaya pola antar akun
// tidak seragam. Akun tanpa persona jalan seperti dulu (fallback ke target umum).
const fs = require('fs');
const path = require('path');
const db = require('./db');
const accountWarming = require('./account-warming');
const { openAccountBrowser, humanDelay, rand } = require('./browser');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Target follow: akun besar Indonesia (pengikut nyata, bukan sesama bot)
const IG_TARGETS = ['raffinagita1717', 'ayutingting92', 'prillylatuconsina96', 'rizkybillar', 'natashawilona12'];

const TARGETS_FILE = path.join(__dirname, '..', 'config', 'ig-targets.json');
let targetsCache = null;
function interestTargets() {
  if (targetsCache) return targetsCache;
  try { targetsCache = JSON.parse(fs.readFileSync(TARGETS_FILE, 'utf8')); }
  catch (e) { targetsCache = { default: { follow: IG_TARGETS, hashtags: [] } }; }
  return targetsCache;
}

// Susun daftar follow & hashtag dari minat persona. Minat yang tak terdaftar
// diabaikan; kalau tidak ada yang cocok, jatuh ke 'default' (perilaku lama).
function personaTargets(persona) {
  const all = interestTargets();
  const follow = new Set();
  const hashtags = new Set();
  let matched = false;
  for (const it of persona.interests || []) {
    const t = all[String(it).toLowerCase()];
    if (!t) continue;
    matched = true;
    for (const f of t.follow || []) follow.add(f);
    for (const h of t.hashtags || []) hashtags.add(h);
  }
  if (!matched) {
    const d = all.default || {};
    for (const f of d.follow || []) follow.add(f);
    for (const h of d.hashtags || []) hashtags.add(h);
  }
  return { follow: [...follow], hashtags: [...hashtags] };
}

// Jam sekarang dalam menit WIB, untuk filter jam aktif persona.
function wibMinutes() {
  const s = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false });
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

function personaActiveNow(persona) {
  const ah = persona.activeHours || { start: '07:00', end: '22:00' };
  const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
  const cur = wibMinutes();
  const start = toMin(ah.start);
  const end = toMin(ah.end);
  if (start === end) return true;
  if (start < end) return cur >= start && cur < end;
  return cur >= start || cur < end; // rentang lewat tengah malam
}

function wibHour() {
  return Number(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta', hour: 'numeric', hour12: false }));
}

async function runOnce({ dryRun = true } = {}) {
  const report = { dryRun, hour: wibHour(), accounts: [] };
  if (report.hour < 7 || report.hour >= 22) {
    report.skipped = 'di luar jam manusia (07-22 WIB)';
    return report;
  }
  const list = await accountWarming.getAllWarmingAccounts();
  for (const w of list) {
    const item = { account: w.account_name, stage: w.stage_name, actions: [] };
    try {
      if (w.platform !== 'ig') { item.skipped = 'v1 hanya Instagram'; report.accounts.push(item); continue; }
      const rows = await db.rawAll('SELECT * FROM accounts WHERE id = ?', [w.account_id]);
      if (!rows.length) { item.skipped = 'akun hilang'; report.accounts.push(item); continue; }
      const account = rows[0];
      if (account.status !== 'active') { item.skipped = `status ${account.status}, dilewati`; report.accounts.push(item); continue; }
      if (!account.proxy) { item.skipped = 'tanpa proxy sticky, dilewati (bahaya IP rumah)'; report.accounts.push(item); continue; }

      // Persona mengatur jam eksekusi: akun hanya jalan di jam aktif persona-nya.
      // Tanpa persona, pakai jam manusia global (07-22) seperti sebelumnya.
      const persona = await db.getPersonaByAccount(account.id);
      if (persona) {
        item.persona = persona.name;
        if (!personaActiveNow(persona)) {
          item.skipped = `di luar jam aktif ${persona.name} (${persona.activeHours.start}-${persona.activeHours.end})`;
          report.accounts.push(item); continue;
        }
      }

      const targets = persona ? personaTargets(persona) : { follow: IG_TARGETS, hashtags: [] };
      item.targets = targets.follow.slice(0, 3);
      const st = await accountWarming.getWarmingStatus(w.account_id);
      const q = st.allowedActions || {};
      const can = async (t) => (await accountWarming.canPerformAction(w.account_id, t)).allowed;

    // openAccountBrowser balik { context, browser, profile } — page dibuat dari context
    // (bug lama: destructure { browser, page } selalu undefined, view/like/follow tidak pernah jalan).
    const { browser, context } = await openAccountBrowser(account, { headless: true });
    const page = await context.newPage();
    try {
      await page.goto('https://www.instagram.com/', { timeout: 45000, waitUntil: 'domcontentloaded' });
      await sleep(5000);
      // VIEW: scroll feed
      const views = Math.min(q.view ? q.view.count : 5, 10);
      for (let i = 0; i < views; i++) {
        await page.mouse.wheel(0, 600 + rand(0, 400)).catch(() => {});
        await humanDelay(2000, 5000);
      }
      if (await can('view')) { await accountWarming.recordAction(w.account_id, 'view'); item.actions.push(`view:${views}`); }
      if (dryRun) { item.actions.push('dry-run: tanpa klik'); }
      else {
        // LIKE: bila persona punya minat dengan hashtag, like dari hashtag
        // (konsisten dengan identitas akun); tanpa itu, like di feed seperti dulu.
        if (q.like && await can('like')) {
          let liked = 0;
          if (targets.hashtags.length) {
            for (const tag of targets.hashtags) {
              if (liked >= q.like.count) break;
              if (!(await can('like'))) break;
              await page.goto(`https://www.instagram.com/explore/tags/${tag}/`, { timeout: 45000, waitUntil: 'domcontentloaded' }).catch(() => {});
              await sleep(4000);
              const likes = page.getByRole('button', { name: /suka|like/i });
              const n = await likes.count().catch(() => 0);
              for (let i = 0; i < Math.min(n, q.like.count - liked); i++) {
                try { await likes.nth(i).click({ timeout: 5000 }); liked++; } catch (e) { /* lewati */ }
                await humanDelay(60000, 300000); // 1-5 menit antar like
                await accountWarming.recordAction(w.account_id, 'like');
              }
            }
            item.actions.push(`like-hashtag:${liked}`);
          } else {
            const btns = page.getByRole('button', { name: /suka|like/i });
            const n = await btns.count().catch(() => 0);
            for (let i = 0; i < Math.min(n, q.like.count); i++) {
              try { await btns.nth(i).click({ timeout: 5000 }); liked++; } catch (e) { /* lewati */ }
              await humanDelay(60000, 300000); // 1-5 menit antar like
              await accountWarming.recordAction(w.account_id, 'like');
            }
            item.actions.push(`like:${liked}`);
          }
        }
        // FOLLOW: kunjungi target sesuai minat persona, klik Ikuti sampai kuota
        if (q.follow && await can('follow')) {
          let followed = 0;
          for (const t of targets.follow) {
            if (followed >= q.follow.count) break;
            if (!(await can('follow'))) break;
            await page.goto(`https://www.instagram.com/${t}/`, { timeout: 45000, waitUntil: 'domcontentloaded' }).catch(() => {});
            await sleep(4000);
            const fb = page.getByRole('button', { name: /^ikuti|follow$/i }).first();
            if ((await fb.count().catch(() => 0)) > 0) {
              try { await fb.click({ timeout: 5000 }); followed++; } catch (e) { /* lewati */ }
              await accountWarming.recordAction(w.account_id, 'follow');
              await humanDelay(120000, 420000); // 2-7 menit antar follow
            }
          }
          item.actions.push(`follow:${followed}`);
        }
      }
    } finally {
      await browser.close().catch(() => {});
    }
  } catch (e) {
    item.error = String(e.message || e).slice(0, 150);
  }
    report.accounts.push(item);
  }
  return report;
}

module.exports = { runOnce, personaTargets, personaActiveNow };
