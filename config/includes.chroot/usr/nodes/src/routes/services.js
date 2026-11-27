const express = require('express');
const { execFile } = require('child_process');
const auth = require('../auth');
const policy = require('../policy');

const router = express.Router();

const SERVICE_ALIASES = {
  'redis-server': 'redis',
  'mariadbd': 'mariadb',
  'mysqld': 'mysql',
  'php-fpm': 'php8.3-fpm',
  'rabbitmq': 'rabbitmq-server',
  'nginx-fpm': 'php-fpm'
};
const BLOCKED_UNIT_STATES = new Set(['masked', 'bad', 'not-found']);
const PRIVILEGE_TTL = 30000;

let privilegeCache = { at: 0, ok: false };

function isRoot() {
  return typeof process.getuid === 'function' ? process.getuid() === 0 : true;
}

/**
 * runPriv: eksekusi command; jika proses panel bukan root, coba via `sudo -n`
 * (tanpa password). Gagal tetap dikembalikan beserta stderr-nya.
 */
function runPriv(cmd, args) {
  const exec = (file, cargs) => new Promise((resolve) => {
    execFile(file, cargs, { timeout: 20000 }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code || 1) : 0, stdout, stderr, err });
    });
  });
  if (isRoot()) return exec(cmd, args);
  return exec('sudo', ['-n', cmd, ...args]);
}

function directRun(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15000 }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code || 1) : 0, stdout, stderr, err });
    });
  });
}

async function hasPrivilege() {
  if (isRoot()) return true;
  const now = Date.now();
  if (now - privilegeCache.at < PRIVILEGE_TTL) return privilegeCache.ok;
  const probe = await directRun('sudo', ['-n', 'true']);
  privilegeCache = { at: now, ok: probe.code === 0 };
  return privilegeCache.ok;
}

function parseUnitLine(line) {
  const parts = line.trim().split(/\s+/);
  if (!parts[0] || !parts[0].endsWith('.service')) return null;
  return {
    name: parts[0],
    load: parts[1] || '',
    active: parts[2] || '',
    sub: parts[3] || '',
    description: parts.slice(4).join(' ')
  };
}

function parseUnitFileLine(line) {
  const parts = line.trim().split(/\s+/);
  if (!parts[0] || !parts[0].endsWith('.service')) return null;
  return { name: parts[0], state: parts[1] || 'unknown', preset: parts[2] || '' };
}

function displayState(active, sub) {
  if (active === 'active' || active === 'reloading') return 'running';
  if (active === 'failed') return 'failed';
  if (active === 'inactive' && sub === 'exited') return 'exited';
  return 'stopped';
}

function controlBlock(name, systemd, unitFileState, systemdAvailable, privileged) {
  if (!systemd) return 'no-unit';
  if (!systemdAvailable) return 'systemd-unavailable';
  if (BLOCKED_UNIT_STATES.has(unitFileState)) return unitFileState;
  if (policy.isProtectedService(name)) return 'protected';
  if (!privileged) return 'no-privilege';
  return null;
}

function blockedMessage(name, state) {
  if (state === 'masked') return `${name} sedang masked. Jalankan 'systemctl unmask' sebelum mengaktifkannya.`;
  if (state === 'bad') return `Unit ${name} rusak (bad) dan tidak dapat dikontrol.`;
  return `${name} bukan unit systemd yang dapat dikontrol.`;
}

async function inspectUnit(unit) {
  const [fileRes, unitRes] = await Promise.all([
    directRun('systemctl', ['list-unit-files', unit, '--no-pager', '--no-legend']),
    directRun('systemctl', ['list-units', unit, '--all', '--no-pager', '--no-legend'])
  ]);

  let fileState = null;
  for (const line of (fileRes.stdout || '').split('\n')) {
    const parsed = parseUnitFileLine(line);
    if (parsed && parsed.name === unit) { fileState = parsed.state; break; }
  }

  let loadState = null;
  for (const line of (unitRes.stdout || '').split('\n')) {
    const parsed = parseUnitLine(line);
    if (parsed && parsed.name === unit) { loadState = parsed.load; break; }
  }

  return {
    exists: !!fileState || (!!loadState && loadState !== 'not-found'),
    fileState,
    loadState,
    blocked: BLOCKED_UNIT_STATES.has(fileState) || BLOCKED_UNIT_STATES.has(loadState)
  };
}

router.get('/', async (req, res) => {
  const [filesRes, unitsRes, psRes, privileged] = await Promise.all([
    directRun('systemctl', ['list-unit-files', '--type=service', '--all', '--no-pager', '--no-legend']),
    directRun('systemctl', ['list-units', '--type=service', '--all', '--no-pager', '--no-legend']),
    directRun('ps', ['-eo', 'pid,comm,%cpu,%mem,cmd', '--no-headers']),
    hasPrivilege()
  ]);

  const systemdAvailable = filesRes.code === 0 || unitsRes.code === 0;
  const services = new Map();

  if (filesRes.stdout) {
    for (const line of filesRes.stdout.split('\n')) {
      const unit = parseUnitFileLine(line);
      if (!unit) continue;
      services.set(unit.name, {
        name: unit.name,
        shortName: unit.name.replace(/\.service$/, ''),
        description: '',
        state: 'stopped',
        isActive: false,
        activeState: 'inactive',
        subState: 'dead',
        systemd: true,
        loaded: false,
        loadState: '',
        unitFileState: unit.state,
        preset: unit.preset,
        enabled: unit.state === 'enabled' || unit.state === 'enabled-runtime',
        type: 'systemd',
        protected: policy.isProtectedService(unit.name)
      });
    }
  }

  if (unitsRes.stdout) {
    for (const line of unitsRes.stdout.split('\n')) {
      const unit = parseUnitLine(line);
      if (!unit) continue;
      const known = services.get(unit.name) || {};
      const state = displayState(unit.active, unit.sub);
      services.set(unit.name, {
        name: unit.name,
        shortName: unit.name.replace(/\.service$/, ''),
        description: unit.description || known.description || `${unit.active} (${unit.sub})`,
        state,
        isActive: state === 'running',
        activeState: unit.active || 'unknown',
        subState: unit.sub || 'unknown',
        systemd: true,
        loaded: true,
        loadState: unit.load || '',
        unitFileState: known.unitFileState || null,
        preset: known.preset || '',
        enabled: !!known.enabled,
        type: 'systemd',
        protected: policy.isProtectedService(unit.name)
      });
    }
  }

  const psOut = [];
  if (psRes.stdout) {
    for (const line of psRes.stdout.split('\n')) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 5) {
        psOut.push({ pid: parseInt(parts[0], 10), comm: parts[1], cpu: parts[2], mem: parts[3], cmd: parts.slice(4).join(' ') });
      }
    }
  }

  const processGroups = new Map();
  for (const proc of psOut) {
    const comm = proc.comm;
    if (!comm || comm.startsWith('[') || comm.includes('/') || comm === 'ps') continue;
    const alias = SERVICE_ALIASES[comm] || comm;
    if (services.has(comm + '.service') || services.has(alias + '.service')) continue;
    if (!processGroups.has(comm)) processGroups.set(comm, []);
    processGroups.get(comm).push(proc);
  }

  for (const [proc, running] of processGroups) {
    services.set(proc, {
      name: proc,
      shortName: proc,
      description: `${proc} (${running.length} proses)`,
      state: 'running',
      isActive: true,
      activeState: 'running',
      subState: 'process',
      systemd: false,
      loaded: false,
      loadState: '',
      unitFileState: null,
      preset: '',
      enabled: false,
      type: 'process',
      protected: policy.isProtectedService(proc),
      pids: running.map((r) => r.pid),
      cpu: running.reduce((sum, r) => sum + parseFloat(r.cpu || 0), 0).toFixed(1),
      mem: running.reduce((sum, r) => sum + parseFloat(r.mem || 0), 0).toFixed(1),
      cmd: running[0].cmd
    });
  }

  const list = Array.from(services.values()).map((service) => {
    const block = controlBlock(service.name, service.systemd, service.unitFileState, systemdAvailable, privileged);
    return { ...service, controllable: !block, controlBlock: block };
  }).sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (a.systemd !== b.systemd) return a.systemd ? -1 : 1;
    if (a.controllable !== b.controllable) return a.controllable ? -1 : 1;
    return a.shortName.localeCompare(b.shortName);
  });

  res.json({
    services: list,
    manageable: privileged,
    privileged,
    iAmRoot: isRoot(),
    systemdAvailable,
    policy: policy.policySummary()
  });
});

router.post('/status', async (req, res) => {
  const { name } = req.body || {};
  if (!name || typeof name !== 'string' || !/^[a-zA-Z0-9_.@:-]+$/.test(name)) {
    return res.status(400).json({ error: 'Nama layanan tidak valid' });
  }
  const unit = name.endsWith('.service') ? name : name + '.service';
  const result = await directRun('systemctl', ['status', unit, '--no-pager']);
  const out = (result.stdout || '').trim();
  if (!out) return res.status(400).json({ error: 'Tidak ada keluaran status' });
  res.json({ name: unit, output: out });
});

router.post('/action', auth.requireAdmin, async (req, res) => {
  const { name, action } = req.body || {};
  if (!name || !['start', 'stop', 'restart', 'status'].includes(action)) {
    return res.status(400).json({ error: 'Parameter name & action (start|stop|restart|status) wajib' });
  }
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_.@:-]+$/.test(name)) {
    return res.status(400).json({ error: 'Nama layanan tidak valid' });
  }

  const unit = name.endsWith('.service') ? name : name + '.service';

  if (policy.isProtectedService(unit)) {
    return res.status(403).json({
      error: policy.COORDINATION_MESSAGE,
      policy: 'protected-service',
      service: unit.replace(/\.service$/, '')
    });
  }

  if (action !== 'status' && !await hasPrivilege()) {
    return res.status(403).json({
      error: 'Panel tidak memiliki hak akses systemd. Jalankan panel sebagai root atau siapkan sudo NOPASSWD untuk user panel.'
    });
  }

  const info = await inspectUnit(unit);
  if (info.blocked) {
    return res.status(400).json({ error: blockedMessage(name, info.fileState || info.loadState) });
  }
  if (!info.exists) {
    return res.status(400).json({
      error: `${name} bukan unit systemd (layanan tanpa unit / berbasis proses). Kontrol lewat alat layanannya sendiri, mis. supervisor/pm2.`
    });
  }

  const result = await runPriv('systemctl', [action, unit]);

  if (action === 'status') {
    const out = (result.stdout || '').trim() || (result.stderr || '').trim();
    if (!out) return res.status(400).json({ error: 'Tidak ada keluaran status' });
    return res.json({ ok: true, name: unit, action, output: out });
  }
  if (result.code !== 0) {
    const err = (result.stderr || 'Operasi gagal').trim();
    const hint = !isRoot() && /password|not permitted|denied/i.test(err)
      ? ' — hak akses tidak cukup: pastikan user panel punya sudo NOPASSWD atau jalankan panel sebagai root.'
      : '';
    return res.status(400).json({ error: err + hint, code: result.code });
  }
  res.json({ ok: true, name: unit, action, output: result.stdout.trim() });
});

module.exports = router;
