const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ownership = require('./site-ownership');

const SITES_AVAILABLE = ['/etc/nginx/sites-available', '/etc/nginx/conf.d'];
const WEB_ROOT = '/var/www';
const NAME_RE = /^[a-zA-Z0-9._-]+$/;
const USER_RE = /^[a-z_][a-z0-9_.-]{0,63}$/i;
const COMMANDS = {
  ls: 'ls',
  chmod: 'chmod',
  chown: 'chown',
  node: 'node',
  npm: 'npm',
  npx: 'npx',
  composer: 'composer',
};
const PATH_SCOPED = new Set(['ls', 'chmod', 'chown']);
const RUN_TIMEOUT_MS = 15 * 60 * 1000;

function isRoot() {
  return typeof process.getuid === 'function' ? process.getuid() === 0 : true;
}

function findSite(name) {
  const siteName = String(name || '');
  if (!NAME_RE.test(siteName)) throw new Error('Nama situs tidak valid');

  for (const dir of SITES_AVAILABLE) {
    const file = path.join(dir, siteName);
    if (!fs.existsSync(file)) continue;
    const content = fs.readFileSync(file, 'utf8');
    const rootMatch = content.match(/root\s+([^;]+);/);
    const rawRoot = rootMatch ? rootMatch[1].trim().replace(/^["']|["']$/g, '') : '';
    if (!rawRoot) throw new Error('Docroot tidak ditemukan di konfigurasi situs');
    const root = path.resolve(rawRoot);
    if (root !== WEB_ROOT && !root.startsWith(WEB_ROOT + path.sep)) {
      throw new Error('Docroot situs di luar /var/www');
    }
    let stat;
    try { stat = fs.statSync(root); } catch { throw new Error('Docroot tidak ditemukan: ' + root); }
    if (!stat.isDirectory()) throw new Error('Docroot bukan direktori: ' + root);
    return { name: siteName, file, root, owner: ownership.resolveOwner({ name: siteName, root, content }) };
  }
  throw new Error('Server block situs tidak ditemukan');
}

function resolveForRequest(name, username, isAdmin) {
  const site = findSite(name);
  if (!ownership.canAccess({ user: username, isAdmin }, site.owner)) {
    throw new Error('Akses ditolak: situs ini bukan milik Anda');
  }
  if (isRoot()) {
    const info = userInfo(site.owner);
    if (!info || info.uid === 0) {
      throw new Error('Pemilik situs harus akun Linux agar jail shell tidak berjalan sebagai root');
    }
  }
  return site;
}

function userInfo(username) {
  const user = String(username || '');
  if (!USER_RE.test(user)) return null;
  let lines;
  try { lines = fs.readFileSync('/etc/passwd', 'utf8').split('\n'); } catch { return null; }
  const line = lines.find((l) => l.split(':')[0] === user);
  if (!line) return null;
  const [, , uid, gid, , home] = line.split(':');
  return { username: user, uid: Number(uid), gid: Number(gid), home };
}

function tokenize(input) {
  const tokens = [];
  let current = '';
  let quote = null;
  let escaped = false;
  for (const ch of input) {
    if (escaped) { current += ch; escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (/\s/.test(ch)) {
      if (current) { tokens.push(current); current = ''; }
      continue;
    }
    if (';&|<>`'.includes(ch)) throw new Error(`Karakter "${ch}" tidak diizinkan di jail shell`);
    current += ch;
  }
  if (escaped || quote) throw new Error('Tanda kutip atau escape belum ditutup');
  if (current) tokens.push(current);
  return tokens;
}

function validatePathArgs(name, args, root) {
  if (!PATH_SCOPED.has(name)) return;
  for (const arg of args) {
    if (arg.startsWith('-')) continue;
    if (name === 'chown' && arg.includes(':') && !arg.includes('/')) continue;
    if (!arg.startsWith('/') && !arg.startsWith('.') && !arg.includes('/')) continue;
    const resolved = path.resolve(root, arg);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      throw new Error('Path di luar docroot tidak diizinkan: ' + arg);
    }
  }
}

function spawnCommand(executable, args, site) {
  const info = userInfo(site.owner);
  const home = (info && info.home) || os.homedir();
  const runUser = site.owner || os.userInfo().username;
  const env = {
    HOME: home,
    USER: runUser,
    LOGNAME: runUser,
    PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    LANG: 'C.UTF-8',
    npm_config_cache: path.join(home, '.npm'),
    COMPOSER_HOME: path.join(home, '.composer'),
  };
  const hasSetpriv = fs.existsSync('/usr/bin/setpriv') || fs.existsSync('/bin/setpriv');
  const canDrop = isRoot() && info && info.uid > 0 && Number.isInteger(info.gid) && hasSetpriv;
  if (canDrop) {
    return spawn('setpriv', [
      `--reuid=${info.uid}`,
      `--regid=${info.gid}`,
      '--clear-groups',
      executable,
      ...args,
    ], { cwd: site.root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  }
  return spawn(executable, args, { cwd: site.root, env, stdio: ['ignore', 'pipe', 'pipe'] });
}

function send(ws, text) {
  if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'data', data: text }));
}

function attachSiteShell(wss) {
  wss.on('connection', (ws, req, username, site) => openSession(ws, username, site));
}

function openSession(ws, username, site) {
  let input = '';
  let child = null;
  let timer = null;
  let lastOut = '';

  const write = (text) => {
    const value = String(text).replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    lastOut = value.slice(-1);
    send(ws, value);
  };
  const ensureLine = () => { if (lastOut && lastOut !== '\n') write('\r\n'); };
  const prompt = () => write(`\x1b[32m${site.name}\x1b[0m:jail$ `);
  const stopChild = () => {
    clearTimeout(timer);
    if (child && !child.killed) {
      try { child.kill('SIGTERM'); } catch {}
    }
  };

  write(`Jail Shell — ${site.name}\r\n`);
  write('Ketik help untuk bantuan, exit untuk keluar.\r\n');
  prompt();

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type !== 'data' || typeof msg.data !== 'string') return;

    for (const ch of msg.data) {
      const code = ch.charCodeAt(0);
      if (code === 3) {
        const hadChild = !!child;
        stopChild();
        input = '';
        write('^C\r\n');
        if (!hadChild) prompt();
        continue;
      }
      if (child) continue;
      if (code === 4) {
        write('Keluar dari Jail Shell.\r\n');
        ws.close();
        return;
      }
      if (ch === '\r' || ch === '\n') {
        write('\r\n');
        const command = input.trim().replace(/\s+/g, ' ');
        input = '';
        execute(command);
      } else if (code === 127) {
        if (input.length) { input = input.slice(0, -1); write('\b \b'); }
      } else if (code >= 32) {
        input += ch;
        write(ch);
      }
    }
  });

  ws.on('close', stopChild);

  function execute(rawCommand) {
    if (!rawCommand) { prompt(); return; }
    let tokens;
    try {
      tokens = tokenize(rawCommand);
    } catch (err) {
      write(`\x1b[31m${err.message}\x1b[0m\r\n`);
      prompt();
      return;
    }
    if (!tokens.length) { prompt(); return; }

    const command = tokens[0];
    const args = tokens.slice(1);
    if (command === 'exit') {
      write('Keluar dari Jail Shell.\r\n');
      ws.close();
      return;
    }
    if (command === 'help') {
      const supported = [...Object.keys(COMMANDS), 'clear', 'exit'];
      write('Perintah yang didukung:\r\n  ' + supported.join('\r\n  ') + '\r\n');
      prompt();
      return;
    }
    if (command === 'clear') {
      write('\x1b[2J\x1b[H');
      prompt();
      return;
    }

    const executable = COMMANDS[command];
    if (!executable) {
      write(`\x1b[31mPerintah "${command}" tidak diizinkan di jail ini.\x1b[0m\r\n`);
      write(`Perintah tersedia: ${Object.keys(COMMANDS).join(', ')}\r\n`);
      prompt();
      return;
    }
    try {
      validatePathArgs(command, args, site.root);
    } catch (err) {
      write(`\x1b[31m${err.message}\x1b[0m\r\n`);
      prompt();
      return;
    }

    let done = false;
    child = spawnCommand(executable, args, site);

    const finish = (code, quiet = false) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child = null;
      if (!quiet) {
        ensureLine();
        write(`\x1b[90m[proses selesai — kode ${code}]\x1b[0m\r\n`);
      }
      prompt();
    };

    const pipeOutput = (data) => write(data.toString());
    child.stdout.on('data', pipeOutput);
    child.stderr.on('data', pipeOutput);
    child.on('error', (err) => {
      ensureLine();
      write(`\x1b[31mGagal menjalankan ${command}: ${err.message}\x1b[0m\r\n`);
      finish(1, true);
    });
    child.on('close', (code, signal) => {
      if (signal) {
        ensureLine();
        write(`\x1b[33m[proses dihentikan: ${signal}]\x1b[0m\r\n`);
      }
      finish(code === null ? 1 : code, !!signal);
    });
    timer = setTimeout(() => {
      ensureLine();
      write('\x1b[33mBatas waktu 15 menit tercapai, proses dihentikan.\x1b[0m\r\n');
      stopChild();
    }, RUN_TIMEOUT_MS);
  }
}

module.exports = { attachSiteShell, findSite, resolveForRequest };
