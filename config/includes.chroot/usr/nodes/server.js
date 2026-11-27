const os = require('os');
const path = require('path');
const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const { attachTerminal } = require('./src/terminal');
const { attachSiteShell, resolveForRequest } = require('./src/site-shell');
const auth = require('./src/auth');
const audit = require('./src/audit');
const panelAccounts = require('./src/panel-accounts');

const dashboardRoutes = require('./src/routes/dashboard');
const filesRoutes = require('./src/routes/files');
const filesExtra = require('./src/routes/files-extra');
const servicesRoutes = require('./src/routes/services');
const sitesRoutes = require('./src/routes/sites');
const sslRoutes = require('./src/routes/ssl');
const accountsRoutes = require('./src/routes/accounts');
const panelAccountsRoutes = require('./src/routes/panel-accounts');
const databaseRoutes = require('./src/routes/database');
const cloudRoutes = require('./src/routes/cloud');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.set('etag', false);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

app.use(auth.middleware);
auth.routes(app);

app.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// Audit log dipasang sebelum router /api/files supaya kode file manager yang
// sudah ada tidak perlu diubah. Middleware ini hanya mencatat lalu next().
app.use('/api/files', audit.files);

// Upload versi baru: batas keras 100MB/file. Route lama tetap menjadi fallback
// untuk operasi lain dan untuk klien yang belum memakai endpoint ini.
app.post('/api/files/upload', auth.requireAuth, filesExtra.uploadHandler);

app.use('/api/dashboard', auth.requireAuth, auth.requirePermission('dashboard'), dashboardRoutes);
app.use('/api/files', auth.requireAuth, panelAccounts.requireAnyPermission('files', 'sites'), filesRoutes);
app.use('/api/services', auth.requireAuth, auth.requirePermission('services'), servicesRoutes);
app.use('/api/sites', auth.requireAuth, auth.requirePermission('sites'), sitesRoutes);
app.use('/api/ssl', auth.requireAuth, auth.requirePermission('sites'), sslRoutes);
app.use('/api/accounts', auth.requireAuth, accountsRoutes);
app.use('/api/database', auth.requireAuth, auth.requirePermission('database'), databaseRoutes);
app.use('/api/panel-accounts', auth.requireAuth, panelAccountsRoutes);

// Audit log hanya bisa dibaca administrator.
app.use('/api/audit', auth.requireAuth, auth.requireAdmin, audit.routes);
// Cloud storage: auth per-route karena callback OAuth tidak membawa cookie sesi.
app.use('/api/cloud', audit.cloud);
app.use('/api/cloud', cloudRoutes.router);

app.get('/api/health', (req, res) => {
  res.json({ ok: true, hostname: os.hostname(), time: new Date().toISOString() });
});

app.use('/', auth.middleware, (req, res, next) => {
  if (req.path === '/' && !req.user) return res.redirect('/login');
  next();
});

// asset publik (css/js/vendor) tidak boleh bocor lewat wildcard sebelum cek status login:
// hanya file statis yang diizinkan; halaman SPA dilindungi di bawah ini.
app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (req, res) => {
  if (!req.user) return res.redirect('/login');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const server = http.createServer(app);

const wss = new WebSocketServer({ noServer: true });
attachTerminal(wss);
const siteWss = new WebSocketServer({ noServer: true });
attachSiteShell(siteWss);

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;
  if (pathname === '/terminal') {
    // terminal hanya untuk sesi login dengan izin terminal
    const username = auth.wsUser(req);
    if (!username || !auth.wsCan(req, 'terminal')) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, username);
    });
  } else if (pathname === '/site-shell') {
    const username = auth.wsUser(req);
    if (!username || !auth.wsCan(req, 'sites')) { socket.destroy(); return; }
    let site;
    try {
      site = resolveForRequest(url.searchParams.get('site'), username, auth.wsIsAdmin(req));
    } catch {
      socket.destroy();
      return;
    }
    siteWss.handleUpgrade(req, socket, head, (ws) => {
      siteWss.emit('connection', ws, req, username, site);
    });
  } else {
    socket.destroy();
  }
});

server.listen(PORT, HOST, () => {
  const who = process.getuid ? (process.getuid() === 0 ? 'root' : os.userInfo().username) : 'root';
  console.log(`CubeSH berjalan di http://localhost:${PORT}`);
  console.log(`Proses panel sebagai: ${who}${who !== 'root' ? ' (jalankan via sudo untuk kontrol penuh)' : ''}`);
  console.log('Login: akun Linux lokal — semua user dengan shell aktif bisa masuk');
});
