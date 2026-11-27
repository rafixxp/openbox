const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'storage');
const ADMIN_FILE = path.join(DIR, 'database-admin.json');
const USER_FILE = path.join(DIR, 'database-users.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function normalize(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return null;
  const rawList = Array.isArray(cfg.databases)
    ? cfg.databases
    : (cfg.database ? [cfg.database] : []);
  const databases = [...new Set(rawList.map((value) => String(value || '').trim()).filter(Boolean))];
  const database = typeof cfg.database === 'string' && cfg.database ? cfg.database : (databases[0] || '');
  const out = {
    host: typeof cfg.host === 'string' ? cfg.host : '',
    username: typeof cfg.username === 'string' ? cfg.username : '',
    password: typeof cfg.password === 'string' ? cfg.password : '',
    database,
    databases,
  };
  return out.username ? out : null;
}

function getAdmin() {
  return normalize(readJson(ADMIN_FILE, null));
}

function saveAdmin(cfg) {
  const value = normalize(cfg);
  if (!value) throw new Error('Konfigurasi database tidak valid');
  writeJson(ADMIN_FILE, value);
  return value;
}

function clearAdmin() {
  try {
    fs.unlinkSync(ADMIN_FILE);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

function allUsers() {
  const value = readJson(USER_FILE, {});
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function getUser(name) {
  return normalize(allUsers()[String(name || '')]);
}

function saveUser(name, cfg) {
  const value = normalize(cfg);
  if (!value) throw new Error('Konfigurasi user database tidak valid');
  const users = allUsers();
  users[String(name)] = value;
  writeJson(USER_FILE, users);
  return value;
}

function removeUser(name) {
  const users = allUsers();
  delete users[String(name)];
  writeJson(USER_FILE, users);
}

function addUserDatabase(name, database) {
  const value = String(database || '').trim();
  if (!value) throw new Error('Nama database tidak boleh kosong');
  const cfg = getUser(name);
  if (!cfg) throw new Error('User database tidak ditemukan');
  if (!cfg.databases.includes(value)) cfg.databases.push(value);
  cfg.database = cfg.databases[0] || '';
  return saveUser(name, cfg);
}

function removeUserDatabase(name, database) {
  const value = String(database || '').trim();
  const cfg = getUser(name);
  if (!cfg) throw new Error('User database tidak ditemukan');
  cfg.databases = cfg.databases.filter((item) => item !== value);
  cfg.database = cfg.databases[0] || '';
  return saveUser(name, cfg);
}

function setUserDatabases(name, list) {
  const cfg = getUser(name);
  if (!cfg) throw new Error('User database tidak ditemukan');
  cfg.databases = [...new Set((Array.isArray(list) ? list : []).map((value) => String(value || '').trim()).filter(Boolean))];
  cfg.database = cfg.databases[0] || '';
  return saveUser(name, cfg);
}

function removeDatabaseFromAll(database) {
  const value = String(database || '').trim();
  const users = allUsers();
  let changed = false;
  for (const [name, cfg] of Object.entries(users)) {
    const normalized = normalize(cfg);
    if (!normalized || !normalized.databases.includes(value)) continue;
    normalized.databases = normalized.databases.filter((item) => item !== value);
    normalized.database = normalized.databases[0] || '';
    users[name] = normalized;
    changed = true;
  }
  if (changed) writeJson(USER_FILE, users);
}

function configFor(req) {
  if (req && req.isAdmin) return getAdmin();
  return getUser(req && req.user);
}

function publicConfig(cfg) {
  const value = normalize(cfg);
  if (!value) return null;
  return {
    host: value.host,
    username: value.username,
    database: value.database,
    databases: value.databases,
    hasPassword: !!value.password,
  };
}

module.exports = {
  getAdmin,
  saveAdmin,
  clearAdmin,
  getUser,
  saveUser,
  removeUser,
  addUserDatabase,
  removeUserDatabase,
  setUserDatabases,
  removeDatabaseFromAll,
  configFor,
  publicConfig,
};
