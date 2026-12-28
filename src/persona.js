'use strict';
// Persona: "rumah" tiap akun IG. Modul ini memegang aturan persona di satu
// tempat, supaya panel dan eksekutor warming membaca bentuk yang sama.
//
// - list(): daftar persona + akun yang menempatinya
// - create()/update()/remove(): validasi lewat db, balikkan error Indonesia
// - bind()/unbind(): satu persona = satu akun, satu akun = satu persona
// - isActiveNow(persona): apakah jam sekarang masuk jam aktif persona (WIB)

const db = require('./db');

function wibHour() {
  return Number(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta', hour: 'numeric', hour12: false }));
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

// Jam aktif persona dalam WIB. Rentang lewat tengah malam (22:00-06:00) ikut ditangani.
function isActiveNow(persona, now = new Date()) {
  const ah = persona && persona.activeHours ? persona.activeHours : { start: '07:00', end: '22:00' };
  const nowStr = now.toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false });
  const cur = toMinutes(nowStr);
  const start = toMinutes(ah.start);
  const end = toMinutes(ah.end);
  if (start === end) return true;
  if (start < end) return cur >= start && cur < end;
  return cur >= start || cur < end; // rentang lewat tengah malam
}

async function list() {
  const rows = await db.listPersonas();
  const accounts = await db.listAccounts();
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return rows.map((p) => {
    const acc = p.accountId ? byId.get(Number(p.accountId)) : null;
    return {
      ...p,
      account: acc ? { id: acc.id, name: acc.name, platform: acc.platform, status: acc.status } : null,
      activeNow: isActiveNow(p),
    };
  });
}

async function create(body) {
  try {
    const id = await db.createPersona(body);
    return { ok: true, id };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

async function update(id, body) {
  try {
    await db.updatePersona(id, body);
    return { ok: true };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

async function remove(id) {
  try {
    await db.deletePersona(id);
    return { ok: true };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

async function bind(personaId, accountId) {
  try {
    await db.bindPersona(personaId, accountId);
    return { ok: true };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

async function unbind(personaId) {
  try {
    await db.unbindPersona(personaId);
    return { ok: true };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

// ---- Master prompt ----
// Master prompt = deskripsi wajah/penampilan tetap persona (bahasa Inggris,
// siap tempel ke ChatGPT atau AI image mana pun). Dipakai oleh:
// - panel: tombol "Salin master prompt" + ditampilkan di form
// - builder story/profil: dipakai sebagai dasar agar wajah konsisten antar foto
//
// Bila persona belum punya master_prompt, susun otomatis dari data persona
// (gender/usia/kota/minat) supaya tetap bisa langsung dipakai.

function buildMasterPrompt(persona) {
  if (persona.masterPrompt && persona.masterPrompt.trim()) return persona.masterPrompt.trim();
  const gender = persona.gender === 'laki-laki' ? 'a young Indonesian man' : 'a young Indonesian woman';
  const usia = persona.age || 24;
  const ciri = persona.gender === 'laki-laki'
    ? 'short black hair, warm tan skin, friendly relaxed expression'
    : 'long black hair, warm tan skin, light natural makeup, soft genuine smile';
  const minat = (persona.interests || []).length ? ` Interests: ${persona.interests.join(', ')}.` : '';
  const kota = persona.city || 'Jakarta';
  return `Photorealistic portrait of ${gender}, ${usia} years old, ${ciri}, living in ${kota}.${minat} Wearing casual everyday outfit, natural daylight, shot on smartphone front camera, candid real-person feel, visible skin pores, small natural imperfections, square 1:1 composition, no text, no watermark`;
}

// Prompt story: master prompt (wajah tetap) + aktivitas sesuai minat, supaya
// foto story yang dihasilkan di luar sistem (ChatGPT manual) tetap satu wajah.
function buildStoryPromptFromMaster(persona) {
  const master = buildMasterPrompt(persona);
  const minat = (persona.interests || []).length ? persona.interests : ['daily life'];
  const topik = minat[Math.floor(Math.random() * minat.length)];
  return `${master}\n\nNow create a vertical 9:16 candid smartphone photo of the same person doing an activity related to "${topik}" in ${persona.city || 'Indonesia'}, natural daylight, slightly imperfect framing, everyday real-life feel, no text, no watermark`;
}

module.exports = { list, create, update, remove, bind, unbind, isActiveNow, wibHour, buildMasterPrompt, buildStoryPromptFromMaster };
