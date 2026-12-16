'use strict';

/**
 * Klien LLM untuk AI Agent supervisor (Lucif).
 *
 * Terpisah dari src/ai.js karena ai.js memakai provider milik operator untuk
 * membuat konten. Agent memakai koneksi sendiri dari .env:
 *   AGENT_BASE_URL, AGENT_API_KEY, AGENT_MODEL
 *
 * Tambahan penting: `chatJson` memaksa model membalas JSON dan mem-parse hasilnya
 * dengan aman. Diagnosis yang tidak bisa diparse tidak boleh dianggap valid.
 */

const BASE_URL = () => String(process.env.AGENT_BASE_URL || 'https://lucif.ai/v1').replace(/\/+$/, '');
const API_KEY = () => String(process.env.AGENT_API_KEY || '').trim();
const MODEL = () => String(process.env.AGENT_MODEL || 'lucif-flash').trim();

// Skrip uji dan worker tidak memuat dotenv; tanpa ini kunci hanya terbaca di
// server.js. config({ quiet: true }) supaya tidak menulis log tiap proses.
try { require('dotenv').config({ quiet: true }); } catch { /* dotenv opsional */ }

const TIMEOUT_MS = 60000;

function ready() {
  return Boolean(API_KEY());
}

/**
 * Panggil chat completion. Mengembalikan { content, tokensIn, tokensOut }.
 * Melempar Error dengan pesan yang bisa dibaca operator bila gagal.
 */
async function chat({ system, user, temperature = 0.2, maxTokens = 900 }) {
  if (!ready()) throw new Error('AGENT_API_KEY belum diisi di .env');

  const body = {
    model: MODEL(),
    messages: [
      { role: 'system', content: String(system || '') },
      { role: 'user', content: String(user || '') },
    ],
    temperature,
    max_tokens: maxTokens,
  };

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${BASE_URL()}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${API_KEY()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(t);
    if (e.name === 'AbortError') throw new Error(`Agent LLM timeout setelah ${TIMEOUT_MS}ms`);
    throw new Error(`Agent LLM tidak bisa dihubungi: ${e.message}`);
  }
  clearTimeout(t);

  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try {
      const j = JSON.parse(text);
      detail = j?.error?.message || j?.message || text;
    } catch { /* bukan JSON */ }
    throw new Error(`Agent LLM menolak (${res.status}): ${String(detail).slice(0, 200)}`);
  }

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    // Provider kadang menempel ekor SSE.
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('Balasan LLM bukan JSON');
    json = JSON.parse(m[0]);
  }

  const content = json?.choices?.[0]?.message?.content ?? '';
  const usage = json?.usage || {};
  return {
    content: String(content),
    tokensIn: Number(usage.prompt_tokens || 0),
    tokensOut: Number(usage.completion_tokens || 0),
  };
}

/**
 * Panggil LLM dan minta JSON. Bila model membungkus JSON dalam markdown atau
 * menambah kalimat, ambil objek JSON pertama yang valid.
 * @returns {{ data: object, tokensIn: number, tokensOut: number }}
 */
async function chatJson({ system, user, temperature = 0.1, maxTokens = 900 }) {
  const r = await chat({ system, user, temperature, maxTokens });
  const raw = r.content.trim();

  // Buang pagar markdown bila ada.
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;

  let data = null;
  try {
    data = JSON.parse(candidate);
  } catch {
    // Ambil objek JSON pertama yang seimbang kurung kurawalnya.
    const start = candidate.indexOf('{');
    if (start >= 0) {
      let depth = 0;
      for (let i = start; i < candidate.length; i += 1) {
        if (candidate[i] === '{') depth += 1;
        else if (candidate[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            try { data = JSON.parse(candidate.slice(start, i + 1)); } catch { data = null; }
            break;
          }
        }
      }
    }
  }

  if (!data || typeof data !== 'object') {
    throw new Error('LLM tidak mengembalikan JSON valid');
  }
  return { data, tokensIn: r.tokensIn, tokensOut: r.tokensOut };
}

module.exports = { chat, chatJson, ready, MODEL, BASE_URL };
