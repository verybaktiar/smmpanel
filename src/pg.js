'use strict';
// Lapisan PostgreSQL: KHUSUS registry worker & antrean job (tabel
// workers/worker_events/jobs, DDL-nya di pg-worker.js dan pg-queue.js).
// Data bisnis (akun, order, dst.) tetap di better-sqlite3 â€” DDL salinan
// tabel bisnis yang dulu ada di sini sudah drift dan dihapus supaya tidak
// dipakai secara keliru terhadap skema yang salah.
const { Pool } = require('pg');

function cfg() {
  return {
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    database: process.env.PGDATABASE || 'smmpanel',
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '',
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000,
  };
}

let pool = null;
function getPool() {
  if (!pool) pool = new Pool(cfg());
  return pool;
}

async function query(text, params) {
  return getPool().query(text, params);
}

async function ping() {
  const r = await query('SELECT version() AS v, current_database() AS db');
  return r.rows[0];
}

module.exports = { getPool, query, ping };
