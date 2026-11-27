const mysql = require('./mysql-client');
const dbStore = require('./db-store');

const IDENT_RE = /^[a-zA-Z0-9_$][a-zA-Z0-9_$-]{0,63}$/;
const GRANTS = 'CREATE, ALTER, DROP, SELECT, INSERT, UPDATE, DELETE';

function quoteIdent(name) {
  const value = String(name || '');
  if (!IDENT_RE.test(value)) throw new Error('Nama database/user tidak valid');
  return '`' + value + '`';
}

function quoteStr(value) {
  return "'" + String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "''")
    .replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r') + "'";
}

function checkName(name) {
  const value = String(name || '');
  if (!IDENT_RE.test(value)) throw new Error('Nama user database tidak valid');
  return value;
}

function checkPassword(password) {
  const value = String(password || '');
  if (value.length < 8 || /[\r\n\0]/.test(value)) throw new Error('Password database minimal 8 karakter dan tidak boleh mengandung baris baru');
  return value;
}

function resultError(result, message) {
  if (result.code === 0) return;
  throw new Error((result.stderr || message).trim());
}

function grantStatements(account, database) {
  const db = quoteIdent(database);
  return [
    `CREATE DATABASE IF NOT EXISTS ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    `GRANT ${GRANTS} ON ${db}.* TO ${account}`,
  ];
}

async function createUser(name, password) {
  const user = checkName(name);
  const pass = checkPassword(password);
  const account = quoteStr(user) + "@'localhost'";
  const secret = quoteStr(pass);
  const sql = [
    `CREATE USER IF NOT EXISTS ${account} IDENTIFIED BY ${secret}`,
    `ALTER USER ${account} IDENTIFIED BY ${secret}`,
    ...grantStatements(account, user),
    'FLUSH PRIVILEGES',
  ].join(';\n') + ';';
  const result = await mysql.rootQuery(sql);
  resultError(result, 'Gagal membuat user database');
  dbStore.saveUser(user, { host: 'localhost', username: user, password: pass, databases: [user] });
}

async function grantDatabase(name, database) {
  const user = checkName(name);
  const db = checkName(database);
  const account = quoteStr(user) + "@'localhost'";
  const sql = [...grantStatements(account, db), 'FLUSH PRIVILEGES'].join(';\n') + ';';
  const result = await mysql.rootQuery(sql);
  resultError(result, 'Gagal menambahkan database untuk user');
  dbStore.addUserDatabase(user, db);
}

async function revokeDatabase(name, database, options = {}) {
  const user = checkName(name);
  const db = checkName(database);
  const account = quoteStr(user) + "@'localhost'";
  const revoke = await mysql.rootQuery(`REVOKE ALL PRIVILEGES ON ${quoteIdent(db)}.* FROM ${account};`);
  if (revoke.code !== 0 && !/there is no such grant/i.test(revoke.stderr)) {
    throw new Error((revoke.stderr || 'Gagal mencabut akses database').trim());
  }
  if (options.dropDatabase !== false) {
    const drop = await mysql.rootQuery(`DROP DATABASE IF EXISTS ${quoteIdent(db)}; FLUSH PRIVILEGES;`);
    resultError(drop, 'Gagal menghapus database');
  }
  dbStore.removeUserDatabase(user, db);
}

async function updateUserPassword(name, password) {
  const user = checkName(name);
  const pass = checkPassword(password);
  const account = quoteStr(user) + "@'localhost'";
  const result = await mysql.rootQuery(`ALTER USER ${account} IDENTIFIED BY ${quoteStr(pass)}; FLUSH PRIVILEGES;`);
  resultError(result, 'Gagal memperbarui password database');
  const current = dbStore.getUser(user) || { host: 'localhost', databases: [] };
  dbStore.saveUser(user, {
    host: current.host || 'localhost',
    username: user,
    password: pass,
    databases: current.databases || [],
  });
}

async function removeUser(name) {
  const user = checkName(name);
  const account = quoteStr(user) + "@'localhost'";
  const cfg = dbStore.getUser(user);
  const statements = (cfg ? cfg.databases : []).map((database) => `DROP DATABASE IF EXISTS ${quoteIdent(database)}`);
  statements.push(`DROP USER IF EXISTS ${account}`);
  statements.push('FLUSH PRIVILEGES');
  const result = await mysql.rootQuery(statements.join(';\n') + ';');
  resultError(result, 'Gagal menghapus user database');
  dbStore.removeUser(user);
}

module.exports = { createUser, grantDatabase, revokeDatabase, updateUserPassword, removeUser };
