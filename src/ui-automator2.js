// Adaptor UiAutomator2 lewat Appium untuk sopir TikTok.
//
// Alasan: `uiautomator dump` gagal terus di feed Google/TikTok yang beranimasi
// ("could not get idle state") dan sering mengembalikan koordinat default,
// sehingga ketukan meleset. UiAutomator2 dengan waitForIdleTimeout=0 membaca
// hierarki tanpa menunggu idle, dan koordinatnya berasal dari bounds elemen.
//
// Dipakai bila env UIA2=1: adb-farm mendelegasikan dump/tap/swipe/type/key ke
// modul ini. Tanpa env itu, jalur adb lama tetap utuh.

const { spawn } = require('child_process');
const path = require('path');

const PORT = Number(process.env.APPIUM_PORT || 4723);
const BASE = `http://127.0.0.1:${PORT}`;
let siap = null;
let proc = null;
const sesiPer = new Map();

async function minta(method, url, body, timeoutMs = 60000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(BASE + url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl.signal,
    });
    const teks = await r.text();
    let j = null;
    try { j = JSON.parse(teks); } catch (e) { /* balasan bukan JSON */ }
    if (!r.ok) {
      const pesan = (j && j.value && (j.value.message || j.value.error)) || teks.slice(0, 200);
      throw new Error(`appium ${method} ${url} ${r.status}: ${pesan}`);
    }
    return j;
  } finally {
    clearTimeout(t);
  }
}

async function hidup() {
  try {
    const r = await minta('GET', '/status', undefined, 3000);
    return !!(r && r.value && r.value.ready);
  } catch (e) {
    return false;
  }
}

async function pastikanServer() {
  if (await hidup()) return true;
  if (!siap) {
    siap = (async () => {
      // Appium 4 memakai bin/index.js sebagai entry CLI; v2 memakai
      // build/lib/main.js. Pilih yang tersedia supaya upgrade tidak memutus farm.
      let main;
      try { main = require.resolve('appium/index.js'); }
      catch (e) { main = require.resolve('appium/build/lib/main.js'); }
      // Appium menolak membuat sesi tanpa ANDROID_HOME. Proyek ini membawa
      // adb sendiri di tools/platform-tools, jadi itu yang ditunjuk.
      // Proyek membawa adb yang di-rename (adb-asli.exe.dat); Appium mencari
      // adb.exe, jadi dipakai shim SDK di tools/sdk/platform-tools.
      const shim = path.resolve(__dirname, '..', 'tools', 'sdk');
      const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
        || (require('fs').existsSync(path.join(shim, 'platform-tools', 'adb.exe')) ? shim : path.resolve(__dirname, '..', 'tools'));
      const env = {
        ...process.env,
        ANDROID_HOME: sdk,
        ANDROID_SDK_ROOT: sdk,
        PATH: path.join(sdk, 'platform-tools') + path.delimiter + (process.env.PATH || ''),
      };
      proc = spawn(process.execPath, [main, '--port', String(PORT), '--base-path', '/', '--log-level', 'error'], {
        detached: true, stdio: 'ignore', windowsHide: true, env,
      });
      proc.unref();
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 500));
        if (await hidup()) return true;
      }
      throw new Error('server Appium tidak siap di port ' + PORT);
    })();
  }
  return siap;
}

async function sesi(deviceId) {
  await pastikanServer();
  if (sesiPer.has(deviceId)) return sesiPer.get(deviceId);
  const selalu = {
    platformName: 'Android',
    'appium:automationName': 'UiAutomator2',
    'appium:udid': deviceId,
    'appium:deviceName': deviceId,
    'appium:noReset': true,
    'appium:autoLaunch': false,
    'appium:waitForIdleTimeout': 0,
    'appium:newCommandTimeout': 900,
    'appium:uiautomator2ServerLaunchTimeout': 90000,
  };
  const r = await minta('POST', '/session', {
    capabilities: { alwaysMatch: selalu, firstMatch: [{}] },
    desiredCapabilities: selalu,
  }, 180000);
  const id = r && (r.sessionId || (r.value && r.value.sessionId));
  if (!id) throw new Error('sesi Appium gagal dibuat: ' + JSON.stringify(r).slice(0, 200));
  // Capability saja tidak cukup: UiAutomator2 menyimpan batas idle di
  // settings. Tanpa ini /source menunggu 10 dtk tiap panggilan dan layar
  // beranimasi membuat dump lambat atau gagal.
  await minta('POST', `/session/${id}/appium/settings`, { settings: { waitForIdleTimeout: 0, actionAcknowledgmentTimeout: 0 } }, 20000).catch(() => {});
  sesiPer.set(deviceId, id);
  return id;
}

function attr(s, name) {
  const m = new RegExp(name + '="([^"]*)"').exec(s);
  return m ? m[1] : '';
}

function parseXml(xml) {
  const nodes = [];
  // UiAutomator2 mengirim tag bernama kelas (android.widget.FrameLayout),
  // bukan <node> seperti uiautomator dump. Ambil semua tag ber-atribut,
  // kecuali hierarchy dan prolog XML.
  const blocks = (String(xml || '').match(/<([a-zA-Z][\w.$]*)\s[^>]*>/g) || [])
    .filter((b) => !/^<hierarchy\b/.test(b));
  for (const b of blocks) {
    if (nodes.length >= 800) break;
    const teks = attr(b, 'text') || attr(b, 'content-desc');
    const bounds = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attr(b, 'bounds'));
    if (!bounds) continue;
    nodes.push({
      text: teks,
      id: attr(b, 'resource-id'),
      cls: attr(b, 'class'),
      focused: attr(b, 'focused') === 'true',
      x: (+bounds[1] + +bounds[3]) >> 1,
      y: (+bounds[2] + +bounds[4]) >> 1,
      clickable: attr(b, 'clickable') === 'true',
    });
  }
  return nodes;
}

async function dump(deviceId) {
  const s = await sesi(deviceId);
  const r = await minta('GET', `/session/${s}/source`, undefined, 30000);
  return parseXml((r && r.value) || '');
}

async function aksi(deviceId, actions) {
  const s = await sesi(deviceId);
  return minta('POST', `/session/${s}/actions`, {
    actions: [{ type: 'pointer', id: 'finger1', parameters: { pointerType: 'touch' }, actions }],
  });
}

async function tap(deviceId, x, y) {
  return aksi(deviceId, [
    { type: 'pointerMove', duration: 0, x: Math.round(x), y: Math.round(y) },
    { type: 'pointerDown', button: 0 },
    { type: 'pause', duration: 60 },
    { type: 'pointerUp', button: 0 },
  ]);
}

async function swipe(deviceId, x1, y1, x2, y2, ms = 400) {
  return aksi(deviceId, [
    { type: 'pointerMove', duration: 0, x: Math.round(x1), y: Math.round(y1) },
    { type: 'pointerDown', button: 0 },
    { type: 'pause', duration: 80 },
    { type: 'pointerMove', duration: Math.max(80, Number(ms) || 400), x: Math.round(x2), y: Math.round(y2) },
    { type: 'pointerUp', button: 0 },
  ]);
}

async function typeText(deviceId, text) {
  const s = await sesi(deviceId);
  const isi = String(text);
  return minta('POST', `/session/${s}/keys`, { text: isi, value: Array.from(isi) });
}

async function keyEvent(deviceId, code) {
  const s = await sesi(deviceId);
  return minta('POST', `/session/${s}/appium/device/press_keycode`, { keycode: Number(code) });
}

module.exports = { dump, tap, swipe, typeText, keyEvent, sesi, pastikanServer, hidup, parseXml };
