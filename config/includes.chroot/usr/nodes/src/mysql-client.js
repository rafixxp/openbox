const { execFile } = require('child_process');

function isRoot() {
  return typeof process.getuid === 'function' ? process.getuid() === 0 : true;
}

function run(cmd, args, options = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, {
      timeout: options.timeout || 30000,
      maxBuffer: options.maxBuffer || 1024 * 1024,
      env: options.env,
    }, (err, stdout, stderr) => {
      resolve({
        code: err ? ((err.code ?? 1) | 0 || 1) : 0,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
      });
    });
  });
}

function runPriv(cmd, args, options = {}) {
  if (isRoot()) return run(cmd, args, options);
  return run('sudo', ['-n', cmd, ...args], options);
}

function hostArgs(cfg, args) {
  const host = String(cfg.host || '').trim();
  if (!host) return;
  const match = /^([^:]+):(\d+)$/.exec(host);
  args.push('--host', match ? match[1] : host);
  if (match) args.push('--port', match[2]);
}

function query(cfg, sqlText, options = {}) {
  if (!cfg || !cfg.username) return Promise.resolve({ code: 1, stdout: '', stderr: 'Kredensial database belum dikonfigurasi' });
  const args = options.columnNames
    ? ['-B', '--connect-timeout=5']
    : ['-N', '-B', '--connect-timeout=5'];
  hostArgs(cfg, args);
  args.push('--user', String(cfg.username));
  if (options.database) args.push(String(options.database));
  args.push('-e', String(sqlText));
  const env = { ...process.env };
  if (cfg.password) env.MYSQL_PWD = String(cfg.password);
  else delete env.MYSQL_PWD;
  return run('mysql', args, {
    env,
    timeout: options.timeout || 30000,
    maxBuffer: options.maxBuffer,
  });
}

function rootQuery(sqlText, options = {}) {
  const args = ['-N', '-B', '--connect-timeout=5'];
  if (options.database) args.push(String(options.database));
  args.push('-e', String(sqlText));
  return runPriv('mysql', args, {
    timeout: options.timeout || 30000,
    maxBuffer: options.maxBuffer,
  });
}

module.exports = { query, rootQuery };
