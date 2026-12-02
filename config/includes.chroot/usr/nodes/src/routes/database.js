const express = require('express');
const auth = require('../auth');
const dbStore = require('../db-store');
const mysql = require('../mysql-client');
const dbProvision = require('../db-provision');
const { parseTsv, hasMultipleStatements } = require('../sql-utils');

const router = express.Router();

const IDENT_RE = /^[a-zA-Z0-9_$][a-zA-Z0-9_$-]{0,63}$/;
const SYSTEM_DBS = new Set(['information_schema', 'performance_schema', 'mysql', 'sys']);

function fail(res, status, message) {
  return res.status(status).json({ error: String(message || 'Permintaan database gagal').trim() });
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function cleanError(stderr, fallback) {
  return String(stderr || fallback || 'Query database gagal').trim();
}

function cfgFor(req, db) {
  if (db && !IDENT_RE.test(String(db))) throw httpError(400, 'Nama database tidak valid');
  const cfg = dbStore.configFor(req);
  if (!cfg) {
    throw httpError(403, req.isAdmin ? 'Konfigurasi koneksi database belum disimpan' : 'User database belum dibuat untuk akun ini');
  }
  if (db && !req.isAdmin && !(cfg.databases || []).includes(db)) throw httpError(403, 'Akses database ditolak');
  return cfg;
}

async function query(res, cfg, sqlText, options, fallback) {
  const result = await mysql.query(cfg, sqlText, options || {});
  if (result.code !== 0) {
    fail(res, 502, cleanError(result.stderr, fallback));
    return null;
  }
  return result;
}

const q = (name) => '`' + name + '`';

function escVal(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return 'NULL';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  const escaped = String(value)
    .replace(/\0/g, '\\0')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\x1a/g, '\\Z');
  return "'" + escaped + "'";
}

function valueForColumn(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return 'NULL';
  const text = String(value);
  return /^-?\d+(\.\d+)?$/.test(text) ? text : escVal(text);
}

function buildWhere(where, columns) {
  if (!where || typeof where !== 'object' || Object.keys(where).length === 0) {
    throw new Error('Kunci baris (where) wajib untuk operasi ini');
  }
  const cols = new Map(columns.map((column) => [column.name, column]));
  const parts = [];
  for (const [name, rawValue] of Object.entries(where)) {
    if (!cols.has(name)) throw new Error('Kolom "' + name + '" tidak ada di tabel ini');
    if (rawValue === null || rawValue === undefined) parts.push(`${q(name)} IS NULL`);
    else parts.push(`${q(name)}=${valueForColumn(rawValue)}`);
  }
  return parts.map((part) => '(' + part + ')').join(' AND ');
}

function buildValues(values, columns) {
  if (!values || typeof values !== 'object' || Object.keys(values).length === 0) {
    throw new Error('Tidak ada data yang diubah');
  }
  const cols = new Map(columns.map((column) => [column.name, column]));
  const parts = [];
  for (const [name, rawValue] of Object.entries(values)) {
    if (!cols.has(name)) throw new Error('Kolom "' + name + '" tidak ada di tabel ini');
    parts.push(`${q(name)}=${valueForColumn(rawValue)}`);
  }
  return parts.join(', ');
}

async function tableColumns(cfg, db, table) {
  const result = await mysql.query(cfg, `SHOW COLUMNS FROM ${q(db)}.${q(table)}`);
  if (result.code !== 0) throw new Error(cleanError(result.stderr, 'Gagal membaca struktur tabel'));
  return parseTsv(result.stdout).map((row) => ({
    name: row[0],
    type: row[1],
    nullable: row[2] === 'YES',
    key: row[3],
    dflt: row[4],
    extra: row[5],
  }));
}

function validateConfig(body) {
  const host = String((body || {}).host || '').trim();
  const username = String((body || {}).username || '').trim();
  const password = String((body || {}).password || '');
  const database = String((body || {}).database || '').trim();
  if (host && (host.length > 255 || !/^[a-zA-Z0-9._:-]+$/.test(host))) return { error: 'Host tidak valid' };
  if (!username || username.length > 128 || !/^[a-zA-Z0-9_.-]+$/.test(username)) return { error: 'Username database tidak valid' };
  if (password.length > 255 || /[\r\n\0]/.test(password)) return { error: 'Password tidak boleh mengandung baris baru' };
  if (database && !IDENT_RE.test(database)) return { error: 'Nama database tidak valid (huruf, angka, _, -, $; mulai bukan -)' };
  return { value: { host, username, password, database } };
}

router.get('/', async (req, res) => {
  const cfg = dbStore.configFor(req);
  let connected = false;
  let error = null;
  if (!cfg) {
    error = req.isAdmin ? 'Konfigurasi koneksi database belum disimpan' : 'User database belum dibuat untuk akun ini';
  } else {
    const result = await mysql.query(cfg, 'SELECT 1');
    connected = result.code === 0;
    if (!connected) error = cleanError(result.stderr, 'Gagal terhubung ke server database');
  }
  res.json({
    admin: !!req.isAdmin,
    config: dbStore.publicConfig(cfg),
    connected,
    error,
  });
});

router.put('/config', auth.requireAdmin, async (req, res) => {
  const checked = validateConfig(req.body || {});
  if (checked.error) return fail(res, 400, checked.error);
  const previous = dbStore.getAdmin();
  const password = checked.value.password || (
    req.body.keepPassword === true && previous && previous.username === checked.value.username
      ? previous.password
      : ''
  );
  const candidate = { ...checked.value, password };
  const result = await mysql.query(candidate, 'SELECT 1');
  if (result.code !== 0) {
    return res.status(502).json({
      ok: false,
      connected: false,
      error: cleanError(result.stderr, 'Gagal terhubung ke server database; konfigurasi tidak disimpan'),
    });
  }

  let saved;
  try {
    saved = dbStore.saveAdmin(candidate);
  } catch (e) {
    return fail(res, 500, e.message);
  }
  res.json({
    ok: true,
    config: dbStore.publicConfig(saved),
    connected: true,
    error: null,
  });
});

router.delete('/config', auth.requireAdmin, async (req, res) => {
  try {
    dbStore.clearAdmin();
    res.json({ ok: true });
  } catch (e) {
    fail(res, 500, e.message);
  }
});

router.get('/databases', async (req, res) => {
  let cfg;
  try {
    cfg = cfgFor(req);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  const result = await query(res, cfg, 'SHOW DATABASES', {}, 'Gagal membaca daftar database');
  if (!result) return;
  const names = parseTsv(result.stdout).map((row) => row[0]).filter(Boolean);
  const allowed = req.isAdmin ? new Set(names) : new Set(cfg.databases || []);
  const databases = req.isAdmin
    ? names.map((name) => ({ name, system: SYSTEM_DBS.has(name) }))
    : [...allowed].filter((name) => names.includes(name)).map((name) => ({ name, system: SYSTEM_DBS.has(name) }));
  res.json({ databases });
});

router.post('/databases', async (req, res) => {
  const name = String((req.body || {}).name || '').trim();
  if (!IDENT_RE.test(name)) return fail(res, 400, 'Nama database tidak valid (huruf, angka, _, -, $; mulai bukan -)');
  let cfg;
  try {
    cfg = cfgFor(req);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  if (req.isAdmin) {
    const result = await query(res, cfg, `CREATE DATABASE ${q(name)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`, {}, 'Gagal membuat database');
    if (!result) return;
  } else {
    try {
      await dbProvision.grantDatabase(req.user, name);
    } catch (e) {
      return fail(res, 502, e.message);
    }
  }
  res.json({ ok: true });
});

router.delete('/databases/:db', async (req, res) => {
  const db = req.params.db;
  if (!IDENT_RE.test(db)) return fail(res, 400, 'Nama database tidak valid');
  if (SYSTEM_DBS.has(db)) return fail(res, 400, 'Database sistem tidak boleh dihapus');
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  if (req.isAdmin) {
    const result = await query(res, cfg, `DROP DATABASE ${q(db)}`, {}, 'Gagal menghapus database');
    if (!result) return;
    dbStore.removeDatabaseFromAll(db);
  } else {
    try {
      await dbProvision.revokeDatabase(req.user, db, { dropDatabase: true });
    } catch (e) {
      return fail(res, 502, e.message);
    }
  }
  res.json({ ok: true });
});

router.get('/databases/:db/tables', async (req, res) => {
  const db = req.params.db;
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  const result = await query(res, cfg, `SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=${escVal(db)} ORDER BY TABLE_NAME`, {}, 'Gagal membaca daftar tabel');
  if (!result) return;
  const tables = parseTsv(result.stdout).map((row) => ({
    name: row[0],
    type: row[1] || 'BASE TABLE',
    approxRows: row[2] === null || row[2] === undefined ? null : Number(row[2]),
    engine: row[3] || null,
  }));
  res.json({ tables });
});

router.post('/databases/:db/tables', async (req, res) => {
  const db = req.params.db;
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  let ddl = String((req.body || {}).ddl || '').trim();
  if (!ddl) return fail(res, 400, 'DDL CREATE TABLE wajib diisi');
  ddl = ddl.replace(/;+\s*$/, '');
  if (ddl.split(';').length > 1) return fail(res, 400, 'Satu statement saja (tanpa titik koma tambahan)');
  if (!/^CREATE\s+TABLE\s/i.test(ddl)) return fail(res, 400, 'Hanya statement CREATE TABLE yang diizinkan');
  if (/;\s/.test(ddl)) return fail(res, 400, 'DDL tidak boleh mengandung titik koma di dalamnya');
  const result = await query(res, cfg, ddl, { database: db }, 'DDL gagal');
  if (result) res.json({ ok: true });
});

router.post('/databases/:db/query', async (req, res) => {
  const db = req.params.db;
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }

  const sqlText = String((req.body || {}).sql || '').trim();
  if (!sqlText) return fail(res, 400, 'Query SQL wajib diisi');
  if (sqlText.length > 20000) return fail(res, 413, 'Query terlalu panjang (maksimal 20.000 karakter)');
  if (hasMultipleStatements(sqlText)) return fail(res, 400, 'Hanya satu statement SQL yang dapat dijalankan');

  const result = await mysql.query(cfg, sqlText, { database: db, columnNames: true, maxBuffer: 8 * 1024 * 1024 });
  if (result.code !== 0) return fail(res, 502, cleanError(result.stderr, 'Query database gagal'));

  const output = parseTsv(result.stdout);
  const columns = output.length ? output.shift() : [];
  const rows = output.slice(0, 200);
  res.json({
    ok: true,
    columns,
    rows,
    rowCount: output.length,
    truncated: output.length > rows.length,
    message: columns.length ? `${output.length} baris dikembalikan` : (result.stdout.trim() || 'Query berhasil'),
  });
});

router.post('/databases/:db/tables/:table/truncate', async (req, res) => {
  const { db, table } = req.params;
  if (!IDENT_RE.test(table)) return fail(res, 400, 'Nama tabel tidak valid');
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  const result = await query(res, cfg, `TRUNCATE TABLE ${q(db)}.${q(table)}`, {}, 'Gagal truncate tabel');
  if (result) res.json({ ok: true });
});

router.delete('/databases/:db/tables/:table', async (req, res) => {
  const { db, table } = req.params;
  if (!IDENT_RE.test(table)) return fail(res, 400, 'Nama tabel tidak valid');
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  const result = await query(res, cfg, `DROP TABLE ${q(db)}.${q(table)}`, {}, 'Gagal menghapus tabel');
  if (result) res.json({ ok: true });
});

router.get('/databases/:db/tables/:table', async (req, res) => {
  const { db, table } = req.params;
  if (!IDENT_RE.test(table)) return fail(res, 400, 'Nama tabel tidak valid');
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  let columns;
  try {
    columns = await tableColumns(cfg, db, table);
  } catch (e) {
    return fail(res, 502, e.message);
  }
  const pk = columns.filter((column) => column.key === 'PRI').map((column) => column.name);
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  const orderBy = pk.length ? ' ORDER BY ' + pk.map(q).join(', ') : '';
  const [countResult, rowsResult] = await Promise.all([
    mysql.query(cfg, `SELECT COUNT(*) FROM ${q(db)}.${q(table)}`),
    mysql.query(cfg, `SELECT * FROM ${q(db)}.${q(table)}${orderBy} LIMIT ${limit} OFFSET ${offset}`),
  ]);
  if (countResult.code !== 0) return fail(res, 502, cleanError(countResult.stderr, 'Gagal menghitung jumlah baris'));
  if (rowsResult.code !== 0) return fail(res, 502, cleanError(rowsResult.stderr, 'Gagal membaca baris'));
  const total = Number(parseTsv(countResult.stdout)[0][0]);
  const rows = parseTsv(rowsResult.stdout).map((row) => {
    const item = {};
    columns.forEach((column, index) => { item[column.name] = row[index] ?? null; });
    return item;
  });
  res.json({ table, columns, pk, total, limit, offset, rows });
});

router.post('/databases/:db/tables/:table/rows', async (req, res) => {
  const { db, table } = req.params;
  if (!IDENT_RE.test(table)) return fail(res, 400, 'Nama tabel tidak valid');
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  let columns;
  let sets;
  try {
    columns = await tableColumns(cfg, db, table);
    sets = buildValues((req.body || {}).values, columns);
  } catch (e) {
    return fail(res, 400, e.message);
  }
  const result = await query(res, cfg, `INSERT INTO ${q(db)}.${q(table)} SET ${sets}`, {}, 'INSERT gagal');
  if (result) res.json({ ok: true });
});

router.put('/databases/:db/tables/:table/rows', async (req, res) => {
  const { db, table } = req.params;
  if (!IDENT_RE.test(table)) return fail(res, 400, 'Nama tabel tidak valid');
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  const body = req.body || {};
  let columns;
  let whereSql;
  let sets;
  try {
    columns = await tableColumns(cfg, db, table);
    whereSql = buildWhere(body.where, columns);
    sets = buildValues(body.values, columns);
  } catch (e) {
    return fail(res, 400, e.message);
  }
  const result = await query(res, cfg, `UPDATE ${q(db)}.${q(table)} SET ${sets} WHERE ${whereSql}`, {}, 'UPDATE gagal');
  if (result) res.json({ ok: true });
});

router.delete('/databases/:db/tables/:table/rows', async (req, res) => {
  const { db, table } = req.params;
  if (!IDENT_RE.test(table)) return fail(res, 400, 'Nama tabel tidak valid');
  let cfg;
  try {
    cfg = cfgFor(req, db);
  } catch (e) {
    return fail(res, e.status || 500, e.message);
  }
  let columns;
  let whereSql;
  try {
    columns = await tableColumns(cfg, db, table);
    whereSql = buildWhere((req.body || {}).where, columns);
  } catch (e) {
    return fail(res, 400, e.message);
  }
  const result = await query(res, cfg, `DELETE FROM ${q(db)}.${q(table)} WHERE ${whereSql}`, {}, 'DELETE gagal');
  if (result) res.json({ ok: true });
});

module.exports = router;
