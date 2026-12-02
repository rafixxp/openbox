const express = require('express');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');
const os = require('os');
const crypto = require('crypto');
const auth = require('../auth');
const policy = require('../policy');
const ownership = require('../site-ownership');

const exec = (cmd, args, options = {}) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: options.timeout || 120000 }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code || 1) : 0, stdout, stderr, err });
    });
  });

function isRoot() {
  return typeof process.getuid === 'function' ? process.getuid() === 0 : true;
}

function execPriv(cmd, args, options = {}) {
  if (isRoot()) return exec(cmd, args, options);
  return exec('sudo', ['-n', cmd, ...args], options);
}

const router = express.Router();
const LIVE_DIR = '/etc/letsencrypt/live';
const SSL_DIR = '/etc/nginx/ssl';
const NGINX_SITES_AVAILABLE = ['/etc/nginx/sites-available', '/etc/nginx/conf.d'];
const SAFE_NAME = /^[a-zA-Z0-9._-]+$/;

function certPaths(certName, certFile, keyFile) {
  if (!SAFE_NAME.test(certName)) return null;
  const leCert = `${LIVE_DIR}/${certName}/fullchain.pem`;
  const leKey = `${LIVE_DIR}/${certName}/privkey.pem`;
  const sslCert = `${SSL_DIR}/${certName}.crt`;
  const sslKey = `${SSL_DIR}/${certName}.key`;
  if (!certFile && !keyFile) {
    if (fs.existsSync(leCert) && fs.existsSync(leKey)) return { cert: leCert, key: leKey, provider: 'letsencrypt' };
    if (fs.existsSync(sslCert) && fs.existsSync(sslKey)) return { cert: sslCert, key: sslKey, provider: 'openssl' };
    return { cert: leCert, key: leKey, provider: 'letsencrypt' };
  }
  if (certFile === leCert && keyFile === leKey) return { cert: leCert, key: leKey, provider: 'letsencrypt' };
  if (certFile === sslCert && keyFile === sslKey) return { cert: sslCert, key: sslKey, provider: 'openssl' };
  return null;
}

function isNginxConfAllowed(file) {
  if (typeof file !== 'string' || !file) return false;
  return NGINX_SITES_AVAILABLE.some((dir) => file === path.join(dir, path.basename(file)));
}

function siteMeta(file, content) {
  const rootMatch = content.match(/root\s+([^;]+);/);
  const serverMatch = content.match(/server_name\s+([^;]+);/);
  return {
    root: rootMatch ? rootMatch[1].trim() : null,
    serverName: serverMatch ? serverMatch[1].trim() : null
  };
}

function canAccessSiteFile(req, file, content) {
  const meta = siteMeta(file, content);
  return ownership.canAccess(req, ownership.resolveOwner({ name: path.basename(file), root: meta.root, content }));
}

function nginxSslStatus(content, domain, paths) {
  const block = domain ? findServerBlock(content, domain) : null;
  const scope = block ? content.slice(block.start, block.end) : content;
  const cert = paths.cert;
  const key = paths.key;
  const certMatch = scope.match(/^\s*ssl_certificate\s+([^;]+);/m);
  const keyMatch = scope.match(/^\s*ssl_certificate_key\s+([^;]+);/m);
  const listenLines = scope.match(/^\s*listen\s+[^;]+;/gm) || [];
  const certificate = certMatch ? certMatch[1].trim() : null;
  const keyFile = keyMatch ? keyMatch[1].trim() : null;
  const listenSsl = listenLines.some((line) => /\bssl\b/.test(line) && /(?:^|[\s\]:])443(?:\s|;|$)/.test(line));
  return {
    hasSsl: !!(certificate && keyFile),
    certificate,
    key: keyFile,
    listenSsl,
    upToDate: certificate === cert && keyFile === key && listenSsl,
    expectedCertificate: cert,
    expectedKey: key
  };
}

function nginxInfo(req, file, certName, domain, paths) {
  const resolved = certPaths(certName, paths && paths.certFile, paths && paths.keyFile);
  if (!file || !isNginxConfAllowed(file) || !resolved) return { available: false };
  let content;
  try { content = fs.readFileSync(file, 'utf8'); } catch { return { available: false }; }
  if (!canAccessSiteFile(req, file, content)) return { available: false };
  const meta = siteMeta(file, content);
  const targetDomain = domain || (meta.serverName ? meta.serverName.split(/\s+/)[0] : null);
  return {
    available: true,
    file,
    domain: targetDomain,
    ...nginxSslStatus(content, targetDomain, resolved)
  };
}

function findServerBlock(content, domain) {
  const blocks = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) depth--;
      if (depth === 0 && start >= 0) {
        blocks.push({ start, end: i + 1 });
        start = -1;
      }
    }
  }
  const target = domain ? String(domain).split(/\s+/)[0] : '';
  const match = target && blocks.find((b) => {
    const body = content.slice(b.start, b.end);
    const serverMatch = body.match(/server_name\s+([^;]+);/);
    return serverMatch && serverMatch[1].trim().split(/\s+/).includes(target);
  });
  return match || blocks[0] || { start: 0, end: content.length };
}

function patchSslConfig(content, domain, paths) {
  const block = findServerBlock(content, domain);
  let body = content.slice(block.start, block.end);
  const cert = paths.cert;
  const key = paths.key;
  const anchor = /^(\s*)server_name\s+[^;]+;/m;
  const anchorMatch = body.match(anchor);
  const indent = anchorMatch ? anchorMatch[1] : '  ';
  let hasCert = false;
  let hasKey = false;
  body = body.replace(/^(\s*)ssl_certificate\s+([^;]+);/m, (line, spaces) => {
    hasCert = true;
    return `${spaces}ssl_certificate ${cert};`;
  });
  body = body.replace(/^(\s*)ssl_certificate_key\s+([^;]+);/m, (line, spaces) => {
    hasKey = true;
    return `${spaces}ssl_certificate_key ${key};`;
  });
  if (!hasCert || !hasKey) {
    const lines = `${hasCert ? '' : `${indent}ssl_certificate ${cert};\n`}${hasKey ? '' : `${indent}ssl_certificate_key ${key};`}`;
    if (anchorMatch) body = body.replace(anchor, (line) => `${line}\n${lines}`);
    else body = body.replace('{', (brace) => `${brace}\n${lines}`);
  }
  let hasHttpsListener = false;
  body = body.replace(/^(\s*listen\s+[^;]+);/gm, (line, head) => {
    if (/(?:^|[\s\]:])80(?:\s|$)/.test(head)) {
      return `${head.replace(/\s+ssl\b/g, '')};`;
    }
    if (!/(?:^|[\s\]:])443(?:\s|$)/.test(head)) return line;
    hasHttpsListener = true;
    return /\bssl\b/.test(head) ? line : `${head} ssl;`;
  });
  if (!hasHttpsListener) {
    body = body.replace('{', (brace) => `${brace}\n${indent}listen 443 ssl;`);
  }
  return content.slice(0, block.start) + body + content.slice(block.end);
}

async function writeNginxConfig(file, content) {
  if (isRoot()) {
    await fsp.writeFile(file, content, 'utf8');
    return;
  }

  const tempFile = path.join(os.tmpdir(), `cubesh-nginx-${process.pid}-${crypto.randomBytes(8).toString('hex')}`);
  try {
    await fsp.writeFile(tempFile, content, { encoding: 'utf8', mode: 0o600 });
    const copied = await execPriv('cp', ['--', tempFile, file]);
    if (copied.code !== 0) {
      throw new Error(((copied.stderr || copied.stdout) || 'Perintah sudo cp gagal').trim());
    }
  } finally {
    await fsp.unlink(tempFile).catch((err) => {
      if (err.code !== 'ENOENT') throw err;
    });
  }
}

async function applySslConfig(req, { file, domain, certName, certFile, keyFile }) {
  if (!policy.NGINX_MUTATIONS_ALLOWED) {
    return { ok: false, status: 403, error: policy.COORDINATION_MESSAGE, policy: 'nginx-mutations-locked' };
  }
  if (!isNginxConfAllowed(file)) {
    return { ok: false, status: 400, error: 'File konfigurasi nginx tidak valid' };
  }
  const paths = certPaths(certName, certFile, keyFile);
  if (!paths) {
    return { ok: false, status: 400, error: 'Nama sertifikat atau path tidak valid' };
  }
  if (!fs.existsSync(paths.cert) || !fs.existsSync(paths.key)) {
    return { ok: false, status: 404, error: 'Sertifikat belum tersedia' };
  }

  let original;
  try { original = await fsp.readFile(file, 'utf8'); }
  catch (err) { return { ok: false, status: 400, error: `Gagal membaca konfigurasi: ${err.message}` }; }
  if (!canAccessSiteFile(req, file, original)) {
    return { ok: false, status: 403, error: 'Akses ditolak: situs ini bukan milik Anda' };
  }

  const meta = siteMeta(file, original);
  const targetDomain = domain || (meta.serverName ? meta.serverName.split(/\s+/)[0] : path.basename(file));
  const patched = patchSslConfig(original, targetDomain, paths);
  const state = nginxSslStatus(patched, targetDomain, paths);
  if (patched === original) {
    return { ok: true, changed: false, state, output: 'Konfigurasi nginx sudah memakai sertifikat ini.' };
  }

  try { await writeNginxConfig(file, patched); }
  catch (err) {
    const hint = err.code === 'EACCES' || err.code === 'EPERM' ? ' (jalankan panel sebagai root)' : '';
    return { ok: false, status: 400, error: `Gagal menulis konfigurasi: ${err.message}${hint}` };
  }

  const test = await execPriv('nginx', ['-t'], { timeout: 30000 });
  const testOutput = ((test.stdout || '') + '\n' + (test.stderr || '')).trim();
  if (test.code !== 0) {
    try {
      await writeNginxConfig(file, original);
    } catch (restoreError) {
      return {
        ok: false,
        status: 500,
        error: `Konfigurasi nginx tidak valid dan pemulihan file gagal: ${restoreError.message}`,
        output: testOutput,
        changed: true
      };
    }
    return { ok: false, status: 400, error: `Konfigurasi nginx tidak valid: ${testOutput}`, output: testOutput, changed: false };
  }

  const reload = await execPriv('systemctl', ['reload', 'nginx']);
  const reloadOutput = ((reload.stdout || '') + '\n' + (reload.stderr || '')).trim();
  return {
    ok: reload.code === 0,
    status: reload.code === 0 ? 200 : 502,
    changed: true,
    state,
    output: [testOutput, reloadOutput].filter(Boolean).join('\n'),
    error: reload.code === 0 ? undefined : 'Reload nginx gagal'
  };
}

router.get('/certs', async (req, res) => {
  const certs = [];
  const seen = new Set();
  if (fs.existsSync(LIVE_DIR)) {
    for (const entry of fs.readdirSync(LIVE_DIR)) {
      const info = await certInfo(entry);
      if (info) { certs.push(info); seen.add(info.certName); }
    }
  }
  if (fs.existsSync(SSL_DIR)) {
    for (const entry of fs.readdirSync(SSL_DIR)) {
      if (!entry.endsWith('.crt')) continue;
      const name = entry.slice(0, -4);
      if (seen.has(name)) continue;
      const info = await certInfo(name);
      if (info) certs.push(info);
    }
  }
  const certbotCheck = await exec('certbot', ['--version']);
  res.json({
    certs,
    certbotInstalled: certbotCheck.code === 0 && (certbotCheck.stdout || certbotCheck.stderr).toLowerCase().includes('certbot'),
    certbotVersion: (certbotCheck.stdout + certbotCheck.stderr).trim(),
    certbotLocked: policy.CERTBOT_LOCKED,
    note: policy.CERTBOT_LOCKED ? policy.COORDINATION_MESSAGE : undefined
  });
});

router.get('/info', async (req, res) => {
  const domain = String(req.query.domain || '').trim();
  if (!domain) return res.status(400).json({ error: 'Parameter domain wajib' });
  const file = String(req.query.file || '').trim();
  const candidates = [domain, domain.split('.')[0]];
  for (const name of candidates) {
    const info = await certInfo(name);
    if (info) {
      const paths = { certFile: info.certFile, keyFile: info.keyFile };
      return res.json({ ...info, nginx: nginxInfo(req, file, name, domain, paths) });
    }
  }
  res.json({ found: false, domain, nginx: nginxInfo(req, file, domain, domain) });
});

router.post('/apply', auth.requirePermission('sites'), async (req, res) => {
  const result = await applySslConfig(req, {
    file: String(req.body.file || '').trim(),
    domain: String(req.body.domain || '').trim(),
    certName: String(req.body.certName || '').trim(),
    certFile: String(req.body.certFile || '').trim(),
    keyFile: String(req.body.keyFile || '').trim()
  });
  const { status, ...body } = result;
  res.status(status || 200).json(body);
});

router.post('/renew', auth.requirePermission('sites'), async (req, res) => {
  const certName = String(req.body.certName || '').trim();
  if (!certName || !SAFE_NAME.test(certName)) {
    return res.status(400).json({ error: 'certName tidak valid' });
  }
  if (!req.isAdmin) {
    const root = String(req.body.root || '').trim();
    if (!root || !ownership.canAccessWebDir(req, root)) {
      return res.status(403).json({ error: 'Akses ditolak: root situs tidak valid / bukan milik Anda' });
    }
  }
  const opensslCert = `${SSL_DIR}/${certName}.crt`;
  const leCert = `${LIVE_DIR}/${certName}/fullchain.pem`;
  if (fs.existsSync(opensslCert) && !fs.existsSync(leCert)) {
    const renewed = await issueWithOpenssl(certName);
    return res.json({
      ok: renewed.ok,
      output: renewed.output,
      provider: 'openssl',
      note: renewed.ok ? 'Sertifikat self-signed diperbarui via OpenSSL (365 hari).' : 'Pembaharuan OpenSSL gagal.'
    });
  }
  if (policy.CERTBOT_LOCKED) {
    return res.status(403).json({ error: policy.COORDINATION_MESSAGE, policy: 'certbot-locked' });
  }
  const result = await execPriv('certbot', ['renew', '--cert-name', certName, '--non-interactive'], { timeout: 300000 });
  res.json({
    ok: result.code === 0,
    output: ((result.stdout || '') + '\n' + (result.stderr || '')).trim()
  });
});

router.post('/issue', auth.requirePermission('sites'), async (req, res) => {
  if (policy.CERTBOT_LOCKED) {
    return res.status(403).json({ error: policy.COORDINATION_MESSAGE, policy: 'certbot-locked' });
  }
  const domain = String(req.body.domain || '').trim();
  const email = String(req.body.email || '').trim();
  const file = String(req.body.file || '').trim();
  if (!isValidDomain(domain)) {
    return res.status(400).json({ error: 'Domain tidak valid' });
  }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: 'Email tidak valid' });
  }
  let root = '';
  try { root = path.resolve(fs.realpathSync(String(req.body.root || '').trim())); } catch {}
  if (!root.startsWith('/var/www/')) {
    return res.status(400).json({ error: 'Webroot di dalam /var/www wajib diberikan' });
  }
  if (!req.isAdmin && !ownership.canAccessWebDir(req, root)) {
    return res.status(403).json({ error: 'Akses ditolak: root situs tidak valid / bukan milik Anda' });
  }

  const args = ['certonly', '--webroot', '-w', root, '-d', domain, '--non-interactive', '--agree-tos'];
  if (email) args.push('-m', email);
  else args.push('--register-unsafely-without-email');
  const result = await execPriv('certbot', args, { timeout: 300000 });
  const certbotOutput = ((result.stdout || '') + '\n' + (result.stderr || '')).trim();
  let output = certbotOutput;
  let certFile = '';
  let keyFile = '';
  let fallbackNote = '';
  if (result.code !== 0) {
    const fallback = await issueWithOpenssl(domain);
    certFile = fallback.certFile;
    keyFile = fallback.keyFile;
    output = [certbotOutput, 'Certbot gagal — memakai sertifikat self-signed dari OpenSSL.', fallback.output].filter(Boolean).join('\n');
    if (!fallback.ok) {
      return res.json({ ok: false, output, provider: 'openssl', note: 'Certbot gagal dan OpenSSL juga gagal.' });
    }
    fallbackNote = 'Certbot gagal; sertifikat self-signed OpenSSL berlaku 365 hari.';
  }

  const certName = certFile ? domain : await resolveCertName(domain);
  const paths = certPaths(certName, certFile, keyFile);
  const response = {
    ok: true,
    output,
    provider: paths.provider,
    certFile: paths.cert,
    keyFile: paths.key
  };
  if (!file) {
    response.note = fallbackNote || 'Sertifikat tersedia.';
    return res.json(response);
  }

  const applied = await applySslConfig(req, {
    file,
    domain,
    certName,
    certFile: paths.cert,
    keyFile: paths.key
  });
  response.applied = applied.ok;
  response.nginx = applied.state;
  if (applied.ok) {
    const appliedNote = applied.changed
      ? 'Konfigurasi nginx berhasil diperbarui.'
      : 'Konfigurasi nginx sudah memakai sertifikat ini.';
    response.note = fallbackNote ? `${fallbackNote} ${appliedNote}` : appliedNote;
  } else {
    response.note = `${fallbackNote ? fallbackNote + ' ' : ''}Sertifikat tersedia, tetapi konfigurasi nginx gagal diperbarui.`;
    response.error = applied.error;
  }
  res.json(response);
});

async function resolveCertName(domain) {
  const candidates = [domain, domain.split('.')[0]];
  for (const name of candidates) {
    if (fs.existsSync(path.join(LIVE_DIR, name, 'fullchain.pem'))) return name;
  }
  if (fs.existsSync(LIVE_DIR)) {
    for (const name of fs.readdirSync(LIVE_DIR)) {
      if (!SAFE_NAME.test(name) || candidates.includes(name)) continue;
      const info = await certInfo(name);
      if (info && !info.error && info.subject && info.subject.includes(domain)) return name;
    }
  }
  return domain;
}

async function issueWithOpenssl(domain) {
  const certFile = `${SSL_DIR}/${domain}.crt`;
  const keyFile = `${SSL_DIR}/${domain}.key`;
  const mkdir = await execPriv('mkdir', ['-p', SSL_DIR]);
  if (mkdir.code !== 0) {
    return {
      ok: false,
      certFile,
      keyFile,
      output: ((mkdir.stdout || '') + '\n' + (mkdir.stderr || '')).trim() || `Gagal membuat direktori ${SSL_DIR}`
    };
  }
  const args = ['req', '-x509', '-nodes', '-days', '365', '-newkey', 'rsa:2048',
    '-keyout', keyFile, '-out', certFile, '-subj', `/CN=${domain}`,
    '-addext', `subjectAltName=DNS:${domain}`];
  const result = await execPriv('openssl', args, { timeout: 120000 });
  return {
    ok: result.code === 0,
    certFile,
    keyFile,
    output: ((result.stdout || '') + '\n' + (result.stderr || '')).trim()
  };
}

function isValidDomain(domain) {
  if (typeof domain !== 'string' || domain.length > 253) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((label) =>
    label.length >= 1 && label.length <= 63 &&
    /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label)
  );
}

async function certInfo(name) {
  if (!SAFE_NAME.test(name)) return null;
  const paths = certPaths(name);
  if (!paths || !fs.existsSync(paths.cert)) return null;
  const dir = paths.provider === 'openssl' ? SSL_DIR : path.join(LIVE_DIR, name);
  const result = await exec('openssl', ['x509', '-noout', '-subject', '-issuer', '-dates', '-in', paths.cert]);
  if (result.code !== 0) {
    return {
      found: true, certName: name, provider: paths.provider, dir,
      certFile: paths.cert, keyFile: paths.key, error: 'Tidak bisa membaca sertifikat'
    };
  }
  const out = result.stdout;
  const subject = (out.match(/subject=(.*)/) || [])[1] || '';
  const issuer = (out.match(/issuer=(.*)/) || [])[1] || '';
  const notBefore = (out.match(/notBefore=(.*)/) || [])[1];
  const notAfter = (out.match(/notAfter=(.*)/) || [])[1];
  let daysLeft = null;
  if (notAfter) {
    const expiry = new Date(notAfter);
    daysLeft = Math.floor((expiry - new Date()) / 86400000);
  }
  return {
    found: true,
    certName: name,
    provider: paths.provider,
    dir,
    certFile: paths.cert,
    keyFile: paths.key,
    subject,
    issuer,
    notBefore,
    notAfter,
    daysLeft
  };
}

module.exports = router;
module.exports._test = { patchSslConfig, nginxSslStatus, isValidDomain };
