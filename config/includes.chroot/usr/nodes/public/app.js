/* CubeSH frontend — SPA */
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const STATE = {
  filesRoot: localStorage.getItem('np-root') || '',
  filesPath: localStorage.getItem('np-path') || '/',
};

let ME = null;
let dashboardInterval = null;

function startDashboardRefresh(el) {
  if (dashboardInterval) clearInterval(dashboardInterval);
  if (!ME || !ME.role) return;
  dashboardInterval = setInterval(async () => {
    try {
      const d = await api('/api/dashboard');
      if (!d) return;
      const kpiElements = el.querySelectorAll('[data-dashboard-kpi]');
      if (kpiElements.length >= 4) {
        kpiElements[0].textContent = `${Math.round(d.cpu.loadPercent)}%`;
        kpiElements[1].textContent = `${Math.round(d.memory.usePercent)}%`;
        kpiElements[2].textContent = discRoot(d.disks);
        kpiElements[3].textContent = fmtUptime(d.uptime);
      }
      const uptimeTextEl = el.querySelector('.uptime-text');
      if (uptimeTextEl) uptimeTextEl.textContent = d.uptimeText || '';
      const bootEl = el.querySelector('.boot-time');
      if (bootEl) bootEl.textContent = d.bootTime || '';
      const updatedEl = el.querySelector('.dash-updated');
      if (updatedEl) updatedEl.textContent = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) {
      // console.error('Dashboard refresh error:', e);
    }
  }, 10000);
}

function stopDashboardRefresh() {
  if (dashboardInterval) {
    clearInterval(dashboardInterval);
    dashboardInterval = null;
  }
}

function discRoot(disks) {
  const root = disks.find((x) => x.mount === '/') || disks[0];
  if (!root) return '-';
  return root.usePercent !== null && root.usePercent !== undefined
    ? `${root.usePercent}%`
    : `${fmtBytes(root.used)} / ${fmtBytes(root.total)}`;
}

async function api(url, options) {
  const res = await fetch(url, options);
  let data = null;
  try { data = await res.json(); } catch {}
  if (res.status === 401) { location.href = '/login'; throw new Error('Sesi berakhir'); }
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toast-area').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function fmtBytes(bytes, digits = 1) {
  if (bytes === null || bytes === undefined) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = Number(bytes);
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

function fmtUptime(sec) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- file manager helpers (dipakai juga oleh fileBrowser) ---------- */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const CLIPBOARD_KEY = 'np-clipboard-history';
const CLIPBOARD_MAX = 20;

function basenameOf(p) {
  const parts = String(p || '').replace(/\/+$/, '').split('/');
  return parts[parts.length - 1] || '/';
}

/** Gabungkan direktori relatif (selalu diawali '/') dengan nama item. */
function relJoin(dir, name) {
  const clean = String(dir || '/').replace(/\/+$/, '');
  return (clean === '' ? '' : clean) + '/' + String(name || '').replace(/^\/+/, '');
}

function fmtWhen(value) {
  if (!value) return '';
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) return '';
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'baru saja';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} menit lalu`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} jam lalu`;
  return new Date(value).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });
}

function readClipboardHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(CLIPBOARD_KEY) || '[]');
    return Array.isArray(value) ? value.filter((e) => e && e.rel && e.name) : [];
  } catch {
    return [];
  }
}

function writeClipboardHistory(list) {
  try {
    localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(list.slice(0, CLIPBOARD_MAX)));
  } catch {
    /* storage penuh / mode privat */
  }
}

function normalizeRelPath(value, baseRoot = '') {
  let raw = String(value || '').trim();
  if (!raw) return '/';
  raw = raw.replace(/\\/g, '/').replace(/\/+/g, '/');
  const base = String(baseRoot || '').replace(/\/+$/, '');
  if (base && (raw === base || raw.startsWith(base + '/'))) {
    raw = raw.slice(base.length) || '/';
  }
  if (!raw || raw === '/') return '/';
  if (raw.split('/').includes('..')) return null;
  const body = raw.replace(/^\/+|\/+$/g, '');
  return '/' + body + (body ? '/' : '');
}

/**
 * Validasi nama file/folder. Mengembalikan pesan error atau string kosong.
 */
function validateEntryName(name, opts = {}) {
  const value = String(name ?? '');
  const items = Array.isArray(opts.items) ? opts.items : [];
  const original = opts.original || '';
  if (!value) return 'Nama wajib diisi';
  if (value !== value.trim()) return 'Nama tidak boleh diawali atau diakhiri spasi';
  if (value.length > 255) return 'Nama maksimal 255 karakter';
  if (/[\/\\\0]/.test(value)) return 'Nama tidak boleh mengandung /, \\, atau karakter null';
  if (value === '.' || value === '..') return 'Nama "." dan ".." tidak boleh dipakai';
  if (value.endsWith('.')) return 'Nama tidak boleh berakhir dengan titik';
  if (items.some((item) => item.name === value && item.name !== original)) {
    return `"${value}" sudah ada di folder ini`;
  }
  return '';
}

/** Dialog konfirmasi async berbasis modal panel (bukan confirm() bawaan). */
function confirmDialog({ title = 'Konfirmasi', message = '', detail = '', confirmText = 'Lanjutkan', danger = false } = {}) {
  return new Promise((resolve) => {
    const md = modal({
      title: esc(title),
      body: `<p style="margin:0 0 8px">${message}</p>${
        detail ? `<p class="muted" style="font-size:12px;margin:0">${detail}</p>` : ''
      }`,
      footer: `<button class="btn" id="cf-cancel">Batal</button><button class="btn ${
        danger ? 'btn-danger' : 'btn-primary'
      }" id="cf-ok">${esc(confirmText)}</button>`,
    });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      closeModal();
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') finish(false);
    };
    document.addEventListener('keydown', onKey, true);
    $('#cf-cancel', md).addEventListener('click', () => finish(false));
    $('#cf-ok', md).addEventListener('click', () => finish(true));
    const overlay = $('.modal-overlay', md);
    if (overlay) {
      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) finish(false);
      });
    }
    const ok = $('#cf-ok', md);
    if (ok) ok.focus();
  });
}

function getInitials(value) {
  const words = String(value || '').trim().split(/\\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 2) : words.slice(0, 2).map((w) => w[0]).join('')).toUpperCase();
}

function applyTheme(theme) {
  const selected = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = selected;
  localStorage.setItem('np-theme', selected);
  const label = $('#theme-switch-label');
  if (label) label.textContent = selected === 'dark' ? 'Dark' : 'Light';
  const toggle = $('#theme-switch');
  if (toggle) {
    toggle.setAttribute('aria-checked', String(selected === 'dark'));
    toggle.setAttribute('aria-label', selected === 'dark' ? 'Gunakan tema terang' : 'Gunakan tema gelap');
  }
}

function modal({ title, body, footer, wide }) {
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-overlay">
      <div class="modal ${wide ? 'modal-wide' : ''}">
        <div class="modal-header">${title ?? esc(title)}</div>
        <div class="modal-body">${body}</div>
        <div class="modal-footer">${footer || ''}</div>
      </div>
    </div>`;
  return root;
}

function closeModal() { $('#modal-root').innerHTML = ''; }

/* ============ DASHBOARD ============ */
async function renderDashboard(el) {
  el.innerHTML = `<div class="empty"><span class="spinner"></span>&nbsp; Memuat informasi server...</div>`;
  let d;
  try { d = await api('/api/dashboard'); }
  catch (e) { el.innerHTML = `<div class="card"><div class="empty">Gagal memuat: ${esc(e.message)}</div></div>`; return; }

  const isAdmin = !!(ME && ME.role === 'admin');

    const ICON_STROKE = 
 'class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  const DI = {
    cpu: `<svg ${ICON_STROKE}><path d="M6 6h.01M6 18h.01M18 6h.01M18 18h.01"/><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/></svg>`,
    ram: `<svg ${ICON_STROKE}><path d="M6 19v-3M10 19v-3M14 19v-3M18 19v-3"/><rect x="3" y="5" width="18" height="11" rx="2"/><path d="M8 9h.01M12 9h.01M16 9h.01"/></svg>`,
    disk: `<svg ${ICON_STROKE}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M7 21v-2M17 21v-2M12 21v-2M12 14.5l-1-1.7"/></svg>`,
    uptime: `<svg ${ICON_STROKE}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
    system: `<svg ${ICON_STROKE}><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></svg>`,
    refresh: `<svg ${ICON_STROKE}><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
    network: `<svg ${ICON_STROKE}><path d="M12 2a10 10 0 1 0 10 10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/><path d="M22 12a10 10 0 0 1-10 10"/></svg>`,
    process: `<svg ${ICON_STROKE}><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>`,
    session: `<svg ${ICON_STROKE}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>`,
  };

  const barLevel = (pct) => Number(pct) >= 85 ? ' bar-danger' : Number(pct) >= 65 ? ' bar-warn' : '';
  const rootDisk = d.disks.find((x) => x.mount === '/') || d.disks[0];
  const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const kpi = [
    { icon: DI.cpu, label: 'CPU', value: `${d.cpu.loadPercent}%`, sub: `${(d.cpu.brand || '').split(' ')[0]} · ${d.cpu.cores} core` },
    { icon: DI.ram, label: 'RAM', value: `${d.memory.usePercent}%`, sub: `${fmtBytes(d.memory.used)} / ${fmtBytes(d.memory.total)}` },
    { icon: DI.disk, label: 'Disk (/)', value: `${discRoot(d.disks)}`, sub: rootDisk ? `${fmtBytes(rootDisk.used)} / ${fmtBytes(rootDisk.total)}` : '-' },
    { icon: DI.uptime, label: 'Uptime', value: fmtUptime(d.uptime), sub: d.uptimeText || d.time.timezoneName || '', live: true },
  ];

  el.innerHTML = `
    <div class="dash-overview">
      <div>
        <div class="dash-eyebrow">Ringkasan server</div>
        <h2 class="dash-greeting">${esc(d.host.hostname)}</h2>
        <p class="dash-meta">${esc(d.host.distro)} ${esc(d.host.release)} · ${esc(d.time.localDate)} (${esc(d.time.timezone)})</p>
      </div>
      <div class="dash-status"><span class="dash-dot"></span> Live · refresh 10 detik</div>
    </div>

    <div class="grid grid-kpi dash-kpis">
      ${kpi.map((k) => `
        <div class="card kpi-card"><div class="card-body">
          <div class="kpi-label"><span class="kpi-icon">${k.icon}</span>${k.label}</div>
          <div class="kpi-value" data-dashboard-kpi>${esc(k.value)}</div>
          <div class="kpi-sub${k.live ? ' uptime-text' : ''}">${esc(k.sub)}</div>
        </div></div>`).join('')}
    </div>

    <div class="card">
      <div class="card-header">
        <span class="card-title">${DI.system} Detail Sistem</span>
        <button class="btn btn-sm" onclick="location.reload()">${DI.refresh} Refresh</button>
      </div>
      <div class="card-body">
        <dl class="kv dash-kv">
          <dt>Hostname</dt><dd>${esc(d.host.hostname)}</dd>
          <dt>Sistem</dt><dd>${esc(d.host.distro)} ${esc(d.host.release)} (${esc(d.host.codename || '')})</dd>
          <dt>Kernel</dt><dd>${esc(d.host.kernel)}</dd>
          <dt>Arsitektur</dt><dd>${esc(d.host.arch)}</dd>
          <dt>Waktu</dt><dd>${esc(d.time.localDate)} (${esc(d.time.timezone)})</dd>
          <dt>Boot</dt><dd class="boot-time">${esc(d.bootTime || '-')}</dd>
          <dt>Load Average</dt><dd>${d.cpu.loadAvg.map((x) => x.toFixed(2)).join(' / ')}</dd>
          <dt>Suhu CPU</dt><dd>${d.cpu.temperature ? d.cpu.temperature + '°C' : 'Tidak tersedia'}</dd>
          <dt>Swap</dt><dd>${fmtBytes(d.memory.swapUsed)} / ${fmtBytes(d.memory.swapTotal)}${d.memory.swapTotal ? ` (${d.memory.swapPercent}%)` : ''}</dd>
        </dl>
      </div>
    </div>

    <div class="grid grid-2 dash-panels">
      <div class="card">
        <div class="card-header"><span class="card-title">${DI.ram} Memori</span><span class="muted mono">${d.memory.usePercent}%</span></div>
        <div class="card-body">
          <div class="bar dash-bar${barLevel(d.memory.usePercent)}"><span style="width:${d.memory.usePercent}%"></span></div>
          <div class="metric-legend"><span>0%</span><span>${d.memory.usePercent}% terpakai</span><span>100%</span></div>
          <dl class="kv" style="margin-top:14px">
            <dt>Terpakai</dt><dd>${fmtBytes(d.memory.used)}</dd>
            <dt>Active</dt><dd>${fmtBytes(d.memory.active)}</dd>
            <dt>Tersedia</dt><dd>${fmtBytes(d.memory.available)}</dd>
          </dl>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">${DI.disk} Disk</span><span class="muted">${d.disks.length} mount</span></div>
        <div class="card-body">
          ${d.disks.map((disk) => `
            <div class="dash-disk">
              <div class="dash-disk-head">
                <span class="mono">${esc(disk.mount)}</span>
                <span class="muted">${fmtBytes(disk.used)} / ${fmtBytes(disk.total)}${disk.usePercent !== null ? ` · ${disk.usePercent}%` : ''}</span>
              </div>
              <div class="bar dash-bar${barLevel(disk.usePercent || 0)}"><span style="width:${disk.usePercent || 0}%"></span></div>
            </div>`).join('')}
        </div>
      </div>
    </div>

    ${isAdmin ? `
    <div class="card">
      <div class="card-header"><span class="card-title">${DI.network} Jaringan</span></div>
      <div class="card-body table-scroll dash-table-wrap">
        <table class="dash-table">
          <thead><tr><th>Interface</th><th>IP</th><th>MAC</th><th>↓ RX</th><th>↑ TX</th><th>Total RX/TX</th></tr></thead>
          <tbody>
            ${d.network.interfaces.map((iface) => {
              const st = d.network.stats.find((s) => s.iface === iface.iface);
              return `<tr>
                <td class="mono">${esc(iface.iface)}</td>
                <td class="mono">${esc(iface.ip4)}</td>
                <td class="mono muted">${esc(iface.mac)}</td>
                <td class="mono">${st ? fmtBytes(st.rxSec) + '/s' : '-'}</td>
                <td class="mono">${st ? fmtBytes(st.txSec) + '/s' : '-'}</td>
                <td class="mono muted">${st ? `${fmtBytes(st.rxBytes)} / ${fmtBytes(st.txBytes)}` : '-'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>` : ''}

    ${isAdmin ? `
    <div class="grid grid-2 dash-panels">
      <div class="card">
        <div class="card-header"><span class="card-title">${DI.process} Proses Teratas (CPU)</span><span class="muted mono">${d.processes.all} proses total</span></div>
        <div class="card-body table-scroll dash-table-wrap">
          <table class="dash-table">
            <thead><tr><th>PID</th><th>Nama</th><th>User</th><th>CPU %</th><th>MEM %</th></tr></thead>
            <tbody>
              ${d.processes.top.map((p) => `<tr>
                <td class="mono muted">${p.pid}</td>
                <td class="mono">${esc(p.name)}</td>
                <td class="mono muted">${esc(p.user || '')}</td>
                <td class="mono">${p.cpu}</td>
                <td class="mono">${p.mem}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">${DI.session} Sesi &amp; Software</span></div>
        <div class="card-body table-scroll dash-table-wrap">
          <table class="dash-table">
            <thead><tr><th>Komponen</th><th>Versi / Detail</th></tr></thead>
            <tbody>
              <tr><td>Node.js</td><td class="mono">${esc(d.versions.node || '-')}</td></tr>
              <tr><td>Nginx</td><td class="mono">${esc(d.versions.nginx || '-')}</td></tr>
              <tr><td>Git</td><td class="mono">${esc(d.versions.git || '-')}</td></tr>
              <tr><td>Docker</td><td class="mono">${esc(d.versions.docker || '-')}</td></tr>
              <tr><td>OpenSSL</td><td class="mono">${esc(d.versions.openssl || '-')}</td></tr>
              ${d.users.map((u) => `<tr><td>User: ${esc(u.user)}</td><td class="mono muted">${esc(u.terminal || '')} · ${esc(u.login || '')} · ${esc(u.ip || '')}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>` : ''}

    <p class="dash-foot">Data diperbarui otomatis · <span class="dash-updated">${esc(now)}</span></p>
  `;
}

/* ===== CodeMirror (editor kode, lazy) ===== */
let cmPromise = null;
const CM_FILES = [
  'codemirror.min.js',
  'addon-matchbrackets.min.js',
  'addon-closebrackets.min.js',
  'mode-xml.min.js',
  'mode-javascript.min.js',
  'mode-css.min.js',
  'mode-htmlmixed.min.js',
  'mode-markdown.min.js',
  'mode-yaml.min.js',
  'mode-nginx.min.js',
  'mode-shell.min.js',
  'mode-properties.min.js',
  'mode-python.min.js',
  'mode-clike.min.js',
  'mode-php.min.js',
  'mode-sql.min.js',
];
const CM_MODES = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'javascript', tsx: 'javascript', json: { name: 'javascript', json: true },
  css: 'css', scss: 'css', less: 'css',
  html: 'htmlmixed', htm: 'htmlmixed', xml: 'xml', svg: 'xml', vue: 'htmlmixed',
  php: 'application/x-httpd-php',
  md: 'markdown', markdown: 'markdown',
  yaml: 'yaml', yml: 'yaml',
  conf: 'nginx', nginx: 'nginx', vhost: 'nginx',
  sh: 'shell', bash: 'shell', zsh: 'shell',
  env: 'properties', ini: 'properties', properties: 'properties', toml: 'properties',
  service: 'properties', socket: 'properties',
  py: 'python', pyw: 'python',
  c: 'clike', h: 'clike', cpp: 'clike', cc: 'clike', hpp: 'clike',
  cxx: 'clike', hxx: 'clike', java: 'clike', cs: 'clike', go: 'clike', rs: 'clike', scala: 'clike',
  sql: 'sql',
};
const CM_LABELS = {
  javascript: 'JavaScript', json: 'JSON', css: 'CSS', htmlmixed: 'HTML', xml: 'XML',
  'application/x-httpd-php': 'PHP', markdown: 'Markdown', yaml: 'YAML', nginx: 'Nginx',
  shell: 'Shell', properties: 'INI/Props', python: 'Python', clike: 'C-like', sql: 'SQL',
  plaintext: 'Teks biasa',
};
function cmModeFor(name) {
  const n = String(name || '').toLowerCase();
  if (n.startsWith('.') || /^(cmakelists|dockerfile|makefile|procfile)$/i.test(n)) {
    if (/^\.env/.test(n) || n.startsWith('.env')) return 'properties';
    if (/dockerfile/i.test(n)) return 'shell';
    if (/makefile/i.test(n)) return { name: 'makefile' };
    return 'plaintext';
  }
  const dotIdx = n.lastIndexOf('.');
  const ext = dotIdx === -1 ? '' : n.slice(dotIdx + 1);
  return CM_MODES[ext] || 'plaintext';
}
function cmModeLabel(name) {
  const mode = cmModeFor(name);
  const label = typeof mode === 'string' ? mode : mode.name;
  return CM_LABELS[label] ? CM_LABELS[label] + ' (' + label + ')' : label;
}
function ensureCodeMirror() {
  if (window.CodeMirror) return Promise.resolve();
  if (cmPromise) return cmPromise;
  cmPromise = new Promise((resolve, reject) => {
    if (!document.getElementById('cm-css')) {
      const link = document.createElement('link');
      link.id = 'cm-css';
      link.rel = 'stylesheet';
      link.href = '/vendor/cm/codemirror.min.css';
      document.head.appendChild(link);
    }
    let i = 0;
    (function next() {
      if (i >= CM_FILES.length) {
        if (window.CodeMirror) return resolve();
        return reject(new Error('skrip tidak lengkap'));
      }
      const s = document.createElement('script');
      s.src = '/vendor/cm/' + CM_FILES[i];
      s.async = false;
      s.onload = () => { i++; next(); };
      s.onerror = () => reject(new Error('Tidak bisa memuat /vendor/cm/' + CM_FILES[i]));
      document.head.appendChild(s);
    })();
  });
  cmPromise.catch(() => { cmPromise = null; });
  return cmPromise;
}

/* ============ FILE BROWSER (reusable) ============ */
const ICONS = {
  dir: '<svg class="file-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  up: '<svg class="file-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="M9 12l3-3 3 3"/><path d="M12 9v6"/></svg>',
  file: '<svg class="file-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7.5L15.5 3z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
  link: '<svg class="file-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
};

/**
 * Browser file reusable. opts: { root, compact, onChange }
 * Mengelola state di localStorage bila bukan mode compact.
 */
function fileBrowser(container, opts = {}) {
  // Pemanggil boleh memberi `persist` eksplisit; fallback ke perilaku lama.
  const persist = opts.persist ?? !opts.compact;
  let root = opts.root ?? STATE.filesRoot;
  let pathStr = opts.path ?? (persist ? STATE.filesPath : '/');
  let clipboardHistory = readClipboardHistory().filter((entry) => entry.root === root);
  let clipboard = clipboardHistory[0] || null;
  let selected = null;
  let currentItems = [];
  let dragDepth = 0;

  container.innerHTML = `
    <div class="fm-toolbar">
      ${persist ? `
      <label class="fm-field">
        <span>Root</span>
        <input class="input" id="fb-root" value="${esc(root)}" placeholder="Home direktori">
      </label>` : `
      <span class="mono muted">${esc(root)}</span>`}
      <div class="fm-actions">
        <button class="btn btn-sm" data-act="newfile">+ File</button>
        <button class="btn btn-sm" data-act="newdir">+ Folder</button>
        <button class="btn btn-sm btn-primary" data-act="upload">Upload</button>
        <button class="btn btn-sm" data-act="cloud">Cloud</button>
        ${ME && ME.isAdmin ? '<button class="btn btn-sm" data-act="logs" title="Log aktivitas file manager">Log</button>' : ''}
        <span class="fb-paste-group">
          <button class="btn btn-sm" data-act="paste" disabled title="Tempel dari clipboard">Tempel</button>
          <button class="btn btn-sm" data-act="clipboard" title="Riwayat clipboard" disabled>Riwayat</button>
        </span>
      </div>
    </div>
    <div class="fm-navbar">
      <div class="fb-crumbs crumbs"></div>
      <div class="fm-filters">
        <input class="input" id="fb-goto" placeholder="Lompat ke path..." title="Ketik path relatif lalu Enter">
        <input class="input" id="fb-search" placeholder="Cari di folder ini...">
      </div>
    </div>
    <div class="card-header fb-selection" data-empty="1">
      <span class="muted fb-selection-name">Pilih item di tabel untuk aksi cepat</span>
      <span class="f-sel-buttons">
        <button class="btn btn-sm" data-f="open" disabled title="Buka file / edit / preview">Buka</button>
        <button class="btn btn-sm" data-f="download" disabled>Download</button>
        <button class="btn btn-sm" data-f="rename" disabled>Rename</button>
        <button class="btn btn-sm" data-f="move" disabled title="Pindahkan ke folder lain">Pindah</button>
        <button class="btn btn-sm" data-f="copy" disabled title="Salin item">Salin</button>
        <button class="btn btn-sm" data-f="cut" disabled title="Potong item">Potong</button>
        <button class="btn btn-sm" data-f="dup" disabled>Duplikat</button>
        <button class="btn btn-sm" data-f="perm" disabled>Izin</button>
        <button class="btn btn-sm" data-f="cloud" disabled title="Unggah file ke cloud storage">Ke Cloud</button>
        <button class="btn btn-sm" data-f="compress" disabled>Arsipkan</button>
        <button class="btn btn-sm" data-f="extract" disabled>Ekstrak</button>
        <button class="btn btn-sm btn-danger" data-f="del" disabled>Hapus</button>
      </span>
    </div>
    <div class="fb-dropzone">
      <div class="fb-table"><div class="empty"><span class="spinner"></span></div></div>
      <div class="fb-drop-hint"><strong>Lepaskan file di sini</strong><span>Upload ke folder yang sedang dibuka · maks 100MB/file</span></div>
    </div>`;

  function setSelButtons(enabled) {
    $$('.fb-selection [data-f]', container).forEach((b) => {
      const f = b.dataset.f;
      const need = { open: true, download: true, rename: true, move: true, copy: true, cut: true, dup: true, perm: true, cloud: true, compress: true, extract: true, del: true };
      let on = enabled;
      if (enabled && selected) {
        if (f === 'extract') on = isArchive(selected.name) && selected.type !== 'dir';
        if (f === 'open') on = selected.type !== 'dir' && (selected.isText || isImage(selected.name));
        if (f === 'download') on = selected.type !== 'dir';
        if (f === 'cloud') on = selected.type !== 'dir';
      }
      b.disabled = !on || !need[f];
    });
    const bar = $('.fb-selection', container);
    if (bar) bar.dataset.empty = enabled && selected ? '0' : '1';
    const label = $('.fb-selection-name', container);
    if (selected) label.innerHTML = `Dipilih: <span class="mono">${esc(selected.name)}</span>`;
    else label.innerHTML = 'Pilih item di tabel untuk aksi cepat';
  }

  const rootInput = $('#fb-root', container);
  if (rootInput) {
    rootInput.value = root;
    rootInput.addEventListener('change', (e) => {
      root = e.target.value;
      pathStr = '/';
      STATE.filesRoot = root;
      STATE.filesPath = '/';
      localStorage.setItem('np-root', root);
      localStorage.setItem('np-path', '/');
      syncClipboardForRoot();
      load();
    });
  }

  $$('[data-act]', container).forEach((b) => {
    if (b.dataset.act === 'newfile') b.addEventListener('click', () => promptCreate('file'));
    if (b.dataset.act === 'newdir') b.addEventListener('click', () => promptCreate('dir'));
    if (b.dataset.act === 'upload') b.addEventListener('click', () => uploadFile());
    if (b.dataset.act === 'paste') b.addEventListener('click', () => paste());
    if (b.dataset.act === 'clipboard') b.addEventListener('click', () => clipboardPrompt());
    if (b.dataset.act === 'cloud') b.addEventListener('click', () => cloudPrompt());
    if (b.dataset.act === 'logs') b.addEventListener('click', () => logsPrompt());
  });

  $$('.fb-selection [data-f]', container).forEach((b) => b.addEventListener('click', () => act(b.dataset.f)));
  $('#fb-search', container).addEventListener('input', () => renderRows());

  const gotoInput = $('#fb-goto', container);
  if (gotoInput) {
    gotoInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const next = normalizeRelPath(gotoInput.value, root);
      if (!next) return toast('Path tidak boleh mengandung ".."', 'error');
      pathStr = next;
      gotoInput.value = '';
      load();
    });
  }

  wireDropzone();

  function syncClipboardForRoot() {
    clipboardHistory = readClipboardHistory().filter((entry) => entry.root === root);
    clipboard = clipboardHistory[0] || null;
  }

  function rememberClipboard(entry) {
    const saved = { ...entry, root, createdAt: new Date().toISOString() };
    const rest = readClipboardHistory().filter(
      (item) => !(item.root === saved.root && item.rel === saved.rel && item.mode === saved.mode)
    );
    writeClipboardHistory([saved, ...rest].slice(0, CLIPBOARD_MAX));
    syncClipboardForRoot();
  }

  function forgetClipboard(entry) {
    const rest = readClipboardHistory().filter(
      (item) => !(item.root === entry.root && item.rel === entry.rel && item.mode === entry.mode)
    );
    writeClipboardHistory(rest);
    syncClipboardForRoot();
  }

  function isArchive(name) { return /\.(zip|tar|tar\.gz|tgz|tar\.bz2|tbz2|tar\.xz)$/i.test(name || ''); }
  function isImage(name) { return /\.(png|jpe?g|gif|webp|svg|ico|bmp)$/i.test(name || ''); }

  load();

  async function load() {
    const tbody = $('.fb-table', container);
    tbody.innerHTML = `<div class="empty"><span class="spinner"></span></div>`;
    selected = null;
    let data;
    try {
      data = await api(`/api/files/browse?path=${encodeURIComponent(pathStr)}&root=${encodeURIComponent(root)}`);
    } catch (e) {
      tbody.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
      return;
    }
    if (persist) { STATE.filesPath = pathStr; localStorage.setItem('np-path', pathStr); }
    if (data.root && data.root !== root) {
      root = data.root;
      syncClipboardForRoot();
    }
    if (rootInput) rootInput.value = data.root;

    // Path ringkas: chip root + breadcrumb relatif. Path absolut hanya di tooltip.
    const rootLabel = basenameOf(data.root) || data.root;
    const shown = data.path && data.path !== '/' ? data.path.replace(/^\/|\/$/g, '').split('/') : [];
    let acc = '';
    const crumbHTML = [
      `<a href="#" data-nav="/" class="fb-home" title="Root: ${esc(data.root)}">🏠 ${esc(rootLabel)}</a>`,
    ];
    shown.forEach((part, i) => {
      acc += '/' + part;
      if (i === shown.length - 1) {
        crumbHTML.push(`<span class="current mono" title="${esc(data.absolute || data.path)}">${esc(part)}</span>`);
      } else {
        crumbHTML.push(`<a href="#" data-nav="${esc(acc)}/">${esc(part)}</a>`);
      }
    });

    $('.fb-crumbs', container).innerHTML = `
      ${crumbHTML.map((c, i) => `<span class="sep">${i ? '/' : ''}</span>${c}`).join('')}
      <button type="button" class="btn btn-sm fb-copy-path" data-copy-path="${esc(data.absolute || data.root)}" title="Salin path lengkap">Salin path</button>`;

    $$('a[data-nav]', container).forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      pathStr = a.dataset.nav;
      load();
    }));

    $$('button[data-copy-path]', container).forEach((button) => button.addEventListener('click', async () => {
      const value = button.dataset.copyPath || '';
      try {
        await navigator.clipboard.writeText(value);
        toast('Path lengkap disalin');
      } catch {
        toast(value, '');
      }
    }));

    currentItems = data.items;

    renderRows();
  }

  function filteredItems() {
    const q = ($('#fb-search', container)?.value || '').toLowerCase();
    if (!q) return currentItems;
    return currentItems.filter((it) => it.name.toLowerCase().includes(q));
  }

  function pathUp() {
    const parts = pathStr.split('/').filter(Boolean);
    parts.pop();
    return '/' + (parts.length ? parts.join('/') + '/' : '');
  }

  function updatePasteButton() {
    const pasteButton = $('[data-act="paste"]', container);
    if (!pasteButton) return;
    pasteButton.disabled = !clipboard;
    pasteButton.title = clipboard
      ? `Tempel ${clipboard.mode === 'copy' ? 'salinan' : 'pindahan'} "${clipboard.name}"`
      : 'Clipboard kosong';
    const historyButton = $('[data-act="clipboard"]', container);
    if (historyButton) {
      historyButton.textContent = clipboardHistory.length ? `Riwayat (${clipboardHistory.length})` : 'Riwayat';
      historyButton.disabled = clipboardHistory.length === 0;
    }
  }

  function renderRows() {
    updatePasteButton();
    setSelButtons(false);

    const tbody = $('.fb-table', container);
    const items = filteredItems();
    const atRoot = pathStr === '/';

    const upRow = atRoot ? '' : `<tr class="row-up" data-up="1">
        <td class="td-name">${ICONS.up} <span class="muted" style="font-weight:600">..</span> <span class="muted" style="font-size:11px">— naik satu direktori</span></td>
        <td class="mono muted" style="width:90px"></td>
        <td class="mono muted" style="width:160px"></td>
        <td class="mono muted" style="width:80px"></td>
        <td style="width:230px" class="actions-cell"></td>
      </tr>`;

    if (items.length === 0) {
      tbody.innerHTML = `<table><tbody>` + upRow + `<tr class="empty-row"><td colspan="5"><div class="empty">${currentItems.length ? 'Tidak ada item yang cocok' : 'Folder kosong'}</div></td></tr></tbody></table>`;
      wireUpRow();
      updatePasteButton();
      return;
    }

    tbody.innerHTML = `<table><thead><tr>
        <th>Nama</th><th style="width:90px">Ukuran</th><th style="width:160px">Modifikasi</th><th style="width:80px">Izin</th><th style="width:230px">Aksi</th>
      </tr></thead><tbody>` + upRow + items.map((item, idx) => {
          const isDir = item.type === 'dir';
          const size = isDir ? duCell(item.name) : fmtBytes(item.size);
          const rel = (pathStr === '/' ? '' : pathStr) + item.name;
          const selectedCls = selected && selected.name === item.name ? ' class="row-selected"' : '';
          return `<tr${selectedCls} data-idx="${idx}" data-item-rel="${esc(rel)}" data-item-name="${esc(item.name)}" data-item-type="${esc(item.type)}" draggable="true"${
            isDir ? ` data-drop-rel="${esc(rel)}"` : ''
          }>
            <td class="td-name">${ICONS[item.type] || ICONS.file} ${isDir
              ? `<a href="#" data-open="${esc(item.name)}" style="color:inherit;text-decoration:none;font-weight:500">${esc(item.name)}</a>`
              : `${isImage(item.name) ? `<a href="#" data-preview="${esc(item.name)}" title="Preview" style="color:inherit">${esc(item.name)}</a>` : `<span ${item.isText ? '' : 'style="color:var(--muted)"'}>${esc(item.name)}</span>`}`}</td>
            <td class="mono muted td-size" style="width:90px">${size}</td>
            <td class="mono muted" style="width:160px">${item.modified ? new Date(item.modified).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : ''}</td>
            <td class="mono muted" style="width:80px">${item.permissions || ''}</td>
            <td class="actions-cell td-actions">
              ${!isDir && item.isText ? `<button class="btn btn-sm" data-act2="open" data-n="${esc(item.name)}" data-rel="${esc(rel)}">Buka</button>` : ''}
              <button class="btn btn-sm" data-act2="rename" data-n="${esc(item.name)}" data-rel="${esc(rel)}">Rename</button>
              <button class="btn btn-sm btn-danger" data-act2="del" data-n="${esc(item.name)}" data-rel="${esc(rel)}" data-type="${esc(item.type)}">Hapus</button>
            </td>
          </tr>`;
        }).join('') + `</tbody></table>`;

    wireUpRow();

    $$('a[data-open]', tbody).forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      pathStr = (pathStr === '/' ? '' : pathStr) + a.dataset.open + '/';
      load();
    }));

    $$('a[data-preview]', tbody).forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      const rel = (pathStr === '/' ? '' : pathStr) + a.dataset.preview;
      previewImage(a.dataset.preview, rel);
    }));

    $$('button[data-act2]', tbody).forEach((btn) => btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const name = btn.dataset.n;
      const rel = btn.dataset.rel;
      const act = btn.dataset.act2;
      try {
        if (act === 'open') {
          await openItem(name, rel);
        } else if (act === 'rename') {
          await renamePrompt(name, rel);
        } else if (act === 'del') {
          const isDir = btn.dataset.type === 'dir';
          const ok = await confirmDialog({
            title: isDir ? 'Hapus folder' : 'Hapus file',
            message: `Hapus <span class="mono">${esc(name)}</span>?`,
            detail: isDir
              ? 'Folder beserta seluruh isinya akan dihapus permanen dan tidak bisa dikembalikan.'
              : 'File akan dihapus permanen dan tidak bisa dikembalikan.',
            confirmText: 'Hapus',
            danger: true,
          });
          if (!ok) return;
          await api('/api/files/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root, path: rel }) });
          toast(`"${name}" dihapus`);
        }
        load();
      } catch (err) { toast(err.message, 'error'); }
    }));

    $$('a[data-du]', tbody).forEach((a) => a.addEventListener('click', async (e) => {
      e.preventDefault();
      const rel = (pathStr === '/' ? '' : pathStr) + a.dataset.du;
      const cell = a.closest('td');
      cell.innerHTML = '<span class="spinner"></span>';
      try {
        const r = await api(`/api/files/du?path=${encodeURIComponent(rel)}&root=${encodeURIComponent(root)}`);
        cell.textContent = fmtBytes(r.bytes);
      } catch (err) {
        cell.textContent = '—';
        toast(err.message, 'error');
      }
    }));

    $$('tr[data-idx]', tbody).forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.closest('a') || e.target.closest('button')) return;
      const item = filteredItems()[parseInt(tr.dataset.idx, 10)];
      selected = item;
      $$('.fb-table tr', container).forEach((r) => r.classList.remove('row-selected'));
      tr.classList.add('row-selected');
      setSelButtons(true);
    }));

    // Double-click: buka folder atau edit file teks.
    $$('tr[data-idx]', tbody).forEach((tr) => tr.addEventListener('dblclick', async (e) => {
      if (e.target.closest('a') || e.target.closest('button')) return;
      const item = filteredItems()[parseInt(tr.dataset.idx, 10)];
      if (!item) return;
      const rel = tr.dataset.itemRel;
      if (item.type === 'dir') {
        pathStr = rel.endsWith('/') ? rel : rel + '/';
        load();
      } else if (item.isText) {
        await openEditor(item.name, rel);
      } else if (isImage(item.name)) {
        await previewImage(item.name, rel);
      }
    }));

    // Drag internal: pindahkan file/folder ke folder lain di tabel.
    $$('tr[data-idx]', tbody).forEach((tr) => {
      tr.addEventListener('dragstart', (e) => {
        if (e.target.closest('a') || e.target.closest('button')) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-cubesh-item', JSON.stringify({
          rel: tr.dataset.itemRel,
          name: tr.dataset.itemName,
          type: tr.dataset.itemType,
        }));
        e.dataTransfer.setData('text/plain', tr.dataset.itemName);
        tr.classList.add('row-dragging');
      });
      tr.addEventListener('dragend', () => tr.classList.remove('row-dragging'));
      if (tr.dataset.dropRel) {
        tr.addEventListener('dragover', (e) => {
          if (!Array.from(e.dataTransfer.types || []).includes('application/x-cubesh-item')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          tr.classList.add('row-drop-target');
        });
        tr.addEventListener('dragleave', () => tr.classList.remove('row-drop-target'));
        tr.addEventListener('drop', async (e) => {
          const raw = e.dataTransfer.getData('application/x-cubesh-item');
          if (!raw) return;
          e.preventDefault();
          e.stopPropagation();
          tr.classList.remove('row-drop-target');
          let item;
          try { item = JSON.parse(raw); } catch { return; }
          if (!item || !item.rel || item.rel === tr.dataset.dropRel) return;
          const sourceRel = item.rel.startsWith('/') ? item.rel : '/' + item.rel;
          const targetRel = tr.dataset.dropRel.startsWith('/') ? tr.dataset.dropRel : '/' + tr.dataset.dropRel;
          if (targetRel.startsWith(sourceRel.replace(/\/$/, '') + '/')) {
            return toast('Folder tidak bisa dipindah ke dalam dirinya sendiri', 'error');
          }
          try {
            const dest = relJoin(tr.dataset.dropRel, item.name);
            await api('/api/files/move', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ root, from: item.rel, to: dest }),
            });
            toast(`"${item.name}" dipindah ke ${tr.dataset.dropRel}`);
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      }
    });
  }

  function wireUpRow() {
    const tbody = $('.fb-table', container);
    $$('.row-up[data-up]', tbody).forEach((row) => row.addEventListener('click', (e) => {
      if (e.target.closest('a') || e.target.closest('button')) return;
      e.preventDefault();
      pathStr = pathUp();
      load();
    }));
  }

  function wireDropzone() {
    const zone = $('.fb-dropzone', container);
    if (!zone) return;
    const hasFiles = (event) =>
      !!(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files'));

    zone.addEventListener('dragenter', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      zone.classList.add('fb-drop-active');
    });

    zone.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      const row = event.target.closest('tr[data-drop-rel]');
      $$('.fb-table tr', container).forEach((r) => {
        r.classList.toggle('row-drop-target', r === row);
      });
    });

    zone.addEventListener('dragleave', (event) => {
      if (!hasFiles(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth > 0) return;
      zone.classList.remove('fb-drop-active');
      $$('.fb-table tr', container).forEach((r) => r.classList.remove('row-drop-target'));
    });

    zone.addEventListener('drop', async (event) => {
      if (!hasFiles(event)) return; // drag internal ditangani baris folder
      event.preventDefault();
      dragDepth = 0;
      zone.classList.remove('fb-drop-active');
      $$('.fb-table tr', container).forEach((r) => r.classList.remove('row-drop-target'));
      const row = event.target.closest('tr[data-drop-rel]');
      const targetPath = row ? row.dataset.dropRel.replace(/\/+$/, '') + '/' : pathStr;
      const files = Array.from(event.dataTransfer.files || []);
      if (!files.length) return toast('Tidak ada file yang dijatuhkan', 'error');
      await uploadFiles(files, targetPath);
    });
  }

  function duCell(name) {
    const rel = (pathStr === '/' ? '' : pathStr) + name;
    return `<a href="#" data-du="${esc(name)}" title="Hitung ukuran folder (du)" class="muted" style="text-decoration:underline dotted">± ukuran</a>`;
  }

  async function openItem(name, rel) {
    const item = (selected && selected.name === name) || currentItems.find((i) => i.name === name);
    if (isImage(name)) return previewImage(name, rel);
    if (item && item.isText) return openEditor(name, rel);
  }

  async function previewImage(name, rel) {
    try {
      const img = await api(`/api/files/preview?path=${encodeURIComponent(rel)}&root=${encodeURIComponent(root)}`);
      modal({
        title: `Preview: ${esc(name)}`,
        wide: true,
        body: `<div style="text-align:center"><img src="${img.data}" alt="${esc(name)}" style="max-width:100%;max-height:60vh" /></div>`,
        footer: `<button class="btn btn-primary" onclick="closeModal()">Tutup</button>`,
      });
    } catch (e) { toast(e.message, 'error'); }
  }

  async function act(f) {
    if (!selected) return toast('Pilih dulu sebuah item', 'error');
    const name = selected.name;
    const rel = (pathStr === '/' ? '' : pathStr) + name;
    try {
      if (f === 'open') {
        await openItem(name, rel);
      } else if (f === 'copy') {
        rememberClipboard({ mode: 'copy', rel, name });
        updatePasteButton();
        toast(`Disalin: "${name}" — pilih folder lain, lalu klik Tempel`);
      } else if (f === 'cut') {
        rememberClipboard({ mode: 'cut', rel, name });
        updatePasteButton();
        toast(`Dipotong: "${name}" — pilih tujuan, lalu klik Tempel`);
      } else if (f === 'dup') {
        const r = await api('/api/files/copy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root, from: rel, to: rel }) });
        toast(`Duplikat: "${r.to}"`);
      } else if (f === 'download') {
        location.href = `/api/files/download?path=${encodeURIComponent(rel)}&root=${encodeURIComponent(root)}`;
      } else if (f === 'compress') {
        await compressPrompt(name, rel);
      } else if (f === 'extract') {
        const r = await api('/api/files/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root, path: rel }) });
        toast(`Diekstrak ke "${r.dest}"`);
      } else if (f === 'perm') {
        await permPrompt(name, rel);
      } else if (f === 'rename') {
        await renamePrompt(name, rel);
      } else if (f === 'move') {
        await movePrompt(name, rel);
      } else if (f === 'cloud') {
        await cloudUploadPrompt(name, rel);
      } else if (f === 'del') {
        const isDir = selected.type === 'dir';
        const ok = await confirmDialog({
          title: isDir ? 'Hapus folder' : 'Hapus file',
          message: `Hapus <span class="mono">${esc(name)}</span>?`,
          detail: isDir
            ? 'Folder beserta seluruh isinya akan dihapus permanen dan tidak bisa dikembalikan.'
            : 'File akan dihapus permanen dan tidak bisa dikembalikan.',
          confirmText: 'Hapus',
          danger: true,
        });
        if (!ok) return;
        await api('/api/files/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root, path: rel }) });
        toast(`"${name}" dihapus`);
      }
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function paste(entry = clipboard) {
    if (!entry) return toast('Clipboard kosong', 'error');
    if (entry.root && entry.root !== root) {
      return toast('Item clipboard berasal dari root lain. Buka root tersebut untuk menempel.', 'error');
    }
    try {
      const dest = relJoin(pathStr, entry.name.split('/').pop());
      const endpoint = entry.mode === 'copy' ? '/api/files/copy' : '/api/files/move';
      const r = await api(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root, from: entry.rel, to: dest }) });
      toast(`${entry.mode === 'copy' ? 'Disalin' : 'Dipindah'} ke "${r.to}"`);
      if (entry.mode === 'cut') forgetClipboard(entry);
      updatePasteButton();
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  function clipboardPrompt() {
    syncClipboardForRoot();
    if (!clipboardHistory.length) return toast('Riwayat clipboard kosong', 'error');

    const md = modal({
      title: 'Riwayat Clipboard',
      wide: true,
      body: `<div id="clip-list"></div>`,
      footer: `
        <button class="btn btn-sm btn-danger" id="clip-clear">Bersihkan riwayat</button>
        <button class="btn" onclick="closeModal()">Tutup</button>`,
    });

    function sourceDir(entry) {
      const normalized = String(entry.rel || '').replace(/^\/+|\/+$/g, '');
      const parts = normalized.split('/');
      parts.pop();
      return '/' + (parts.filter(Boolean).join('/') + (parts.length ? '/' : ''));
    }

    function draw() {
      const list = $('#clip-list', md);
      if (!list) return;
      if (!clipboardHistory.length) {
        list.innerHTML = '<div class="empty">Riwayat clipboard kosong</div>';
        return;
      }
      list.innerHTML = clipboardHistory.map((entry, index) => `
        <div class="clip-item">
          <span class="clip-mode ${entry.mode === 'cut' ? 'cut' : ''}">${entry.mode === 'cut' ? 'Pindah' : 'Salin'}</span>
          <div class="clip-meta">
            <div class="clip-name mono">${esc(entry.name)}</div>
            <div class="muted">dari <span class="mono">${esc(sourceDir(entry))}</span> · ${esc(fmtWhen(entry.createdAt))}</div>
          </div>
          <div class="clip-actions">
            <button class="btn btn-sm" data-clip-paste="${index}">Tempel</button>
            <button class="btn btn-sm btn-danger" data-clip-del="${index}" title="Hapus dari riwayat">Hapus</button>
          </div>
        </div>`).join('');
      $$('[data-clip-paste]', md).forEach((button) => button.addEventListener('click', async () => {
        const entry = clipboardHistory[Number(button.dataset.clipPaste)];
        if (!entry) return;
        closeModal();
        await paste(entry);
      }));
      $$('[data-clip-del]', md).forEach((button) => button.addEventListener('click', () => {
        const entry = clipboardHistory[Number(button.dataset.clipDel)];
        if (!entry) return;
        forgetClipboard(entry);
        updatePasteButton();
        draw();
      }));
    }

    $('#clip-clear', md).addEventListener('click', () => {
      const rest = readClipboardHistory().filter((entry) => entry.root !== root);
      writeClipboardHistory(rest);
      syncClipboardForRoot();
      updatePasteButton();
      draw();
      toast('Riwayat clipboard dibersihkan');
    });

    draw();
  }

  async function compressPrompt(name, rel) {
    const md = modal({
      title: `Arsipkan: ${esc(name)}`,
      body: `
        <div class="field"><label>Format</label>
          <select class="select" id="cp-format">
            <option value="zip">zip (${esc(name)}.zip)</option>
            <option value="targz">tar.gz (${esc(name)}.tar.gz)</option>
          </select>
        </div>
        <p class="muted" style="font-size:12px">Arsip ditempatkan di folder yang sama. Jika <span class="mono">zip</span> tidak terpasang, otomatis fallback ke <span class="mono">tar.gz</span>.</p>`,
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="cp-ok">Arsipkan</button>`,
    });
    $('#cp-ok', md).addEventListener('click', async () => {
      try {
        const r = await api('/api/files/compress', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root, path: rel, format: $('#cp-format').value }) });
        closeModal(); toast(`Arsip dibuat: "${r.output}" (${fmtBytes(r.size)}, ${r.format})`);
        load();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  async function permPrompt(name, rel) {
    const isDir = selected && selected.type === 'dir';
    const md = modal({
      title: `Izin Akses: ${esc(name)}`,
      body: `
        <div class="field"><label>Mode oktal (contoh 644 / 755)</label>
          <input class="input mono" id="pm-mode" value="${esc(selected.permissions || (isDir ? '755' : '644'))}" maxLength="4" inputmode="numeric">
          <div class="fb-presets">
            ${['644', '755', '700', '775', '600'].map((mode) => `<button type="button" class="btn btn-sm" data-mode="${mode}">${mode}</button>`).join('')}
          </div>
          <div class="field-error" id="pm-error"></div>
        </div>
        ${isDir ? '<div class="field"><label class="checkline"><input type="checkbox" id="pm-rec"> Terapkan berulang ke seluruh isi folder (recursive)</label></div>' : ''}`,
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="pm-ok">Terapkan</button>`,
    });

    $$('[data-mode]', md).forEach((button) => button.addEventListener('click', () => {
      $('#pm-mode', md).value = button.dataset.mode;
    }));

    $('#pm-ok', md).addEventListener('click', async () => {
      const mode = $('#pm-mode', md).value.trim();
      const error = $('#pm-error', md);
      if (!/^[0-7]{3,4}$/.test(mode)) {
        error.textContent = 'Mode harus 3–4 digit oktal, contoh 644 atau 755';
        return;
      }
      error.textContent = '';
      try {
        const r = await api('/api/files/chmod', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root, path: rel, mode, recursive: !!$('#pm-rec', md)?.checked }) });
        closeModal(); toast(`Izin diubah ke ${r.mode}`);
        load();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  async function openEditor(name, rel) {
    let content;
    try { content = await api(`/api/files/read?path=${encodeURIComponent(rel)}&root=${encodeURIComponent(root)}`); }
    catch (e) { return toast(e.message, 'error'); }

    const md = modal({
      title: `Edit — <span class="mono">${esc(name)}</span> <span class="muted" style="font-weight:400">(${fmtBytes(content.size)})</span>`,
      wide: true,
      body: `<textarea class="input" id="ed-content" spellcheck="false" style="min-height:420px">${esc(content.content)}</textarea>`,
      footer: `
        <span class="muted mono editor-status" style="margin-right:auto;align-self:center"></span>
        <button class="btn" onclick="closeModal()">Tutup</button>
        <button class="btn btn-sm" id="ed-reload">Reload</button>
        <button class="btn btn-primary" id="ed-save">Simpan</button>`,
    });

    function status(msg) {
      const el = $('.editor-status', md);
      if (el) el.textContent = msg;
    }

    let cm = null;
    try {
      await ensureCodeMirror();
      cm = window.CodeMirror.fromTextArea($('#ed-content', md), {
        lineNumbers: true,
        mode: cmModeFor(name),
        indentUnit: 2,
        tabSize: 2,
        lineWrapping: false,
        matchBrackets: true,
        autoCloseBrackets: true,
        styleActiveLine: false,
      });
      cm.setSize('100%', '440px');
      cm.focus();
      status(`${cmModeLabel(name)} · ${fmtBytes(content.size)}`);
    } catch {
      status('mode textarea (CodeMirror gagal dimuat)');
      $('#ed-content', md).focus();
    }

    function value() { return cm ? cm.getValue() : $('#ed-content', md).value; }

    $('#ed-save', md).addEventListener('click', async () => {
      const btn = $('#ed-save', md);
      btn.disabled = true; btn.textContent = 'Menyimpan...';
      try {
        await api('/api/files/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root, path: rel, content: value() }) });
        status('Tersimpan ✓');
        toast('File tersimpan');
        load();
      } catch (e) { toast(e.message, 'error'); }
      btn.disabled = false; btn.textContent = 'Simpan';
    });

    $('#ed-reload', md).addEventListener('click', async () => {
      try {
        const fresh = await api(`/api/files/read?path=${encodeURIComponent(rel)}&root=${encodeURIComponent(root)}`);
        if (cm) cm.setValue(fresh.content);
        else $('#ed-content', md).value = fresh.content;
        status('Reload ✓');
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  async function renamePrompt(name, rel) {
    const isDir = selected && selected.type === 'dir';
    const md = modal({
      title: 'Ganti Nama',
      body: `<div class="field"><label>Nama baru</label>
        <input class="input" id="rn-name" value="${esc(name)}" maxlength="255">
        <div class="field-error" id="rn-error"></div>
      </div>`,
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="rn-ok">Rename</button>`,
    });

    const input = $('#rn-name', md);
    input.focus();
    const dot = name.lastIndexOf('.');
    if (!isDir && dot > 0) input.setSelectionRange(0, dot);
    else input.select();

    const submit = async () => {
      const next = input.value;
      const error = validateEntryName(next, { items: currentItems, original: name });
      const errorEl = $('#rn-error', md);
      if (error) {
        errorEl.textContent = error;
        input.focus();
        return;
      }
      errorEl.textContent = '';
      if (next === name) {
        closeModal();
        return;
      }
      try {
        await api('/api/files/rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ root, from: rel, to: posixDir(rel) + next }),
        });
        closeModal();
        load();
        toast('Berhasil di-rename');
      } catch (e) {
        errorEl.textContent = e.message;
      }
    };

    $('#rn-ok', md).addEventListener('click', submit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    });
  }

  function posixDir(rel) {
    const dir = rel.replace(/\/$/, '').split('/').slice(0, -1).join('/');
    return dir === '' ? '/' : dir + '/';
  }

  function isTextExt(name) {
    const base = basenameOf(name);
    return (
      !base.includes('.') ||
      /\.(txt|md|markdown|json|js|mjs|cjs|ts|tsx|jsx|css|html?|php|py|sh|bash|ya?ml|xml|ini|conf|env|log|sql|toml|service|c|cpp|h|go|rb|rs)$/i.test(base)
    );
  }

  function promptCreate(type) {
    const isFile = type === 'file';
    const presets = [
      ['.txt', 'Text (.txt)'],
      ['.md', 'Markdown (.md)'],
      ['.json', 'JSON (.json)'],
      ['.js', 'JavaScript (.js)'],
      ['.ts', 'TypeScript (.ts)'],
      ['.css', 'CSS (.css)'],
      ['.html', 'HTML (.html)'],
      ['.php', 'PHP (.php)'],
      ['.py', 'Python (.py)'],
      ['.sh', 'Shell (.sh)'],
      ['.yml', 'YAML (.yml)'],
      ['.xml', 'XML (.xml)'],
      ['.ini', 'INI (.ini)'],
      ['.conf', 'Config (.conf)'],
      ['.env', '.env'],
      ['', 'Tanpa ekstensi / custom'],
    ];

    const md = modal({
      title: isFile ? 'File Baru' : 'Folder Baru',
      body: `
        <div class="field"><label>Nama${isFile ? ' file' : ' folder'}</label>
          <input class="input" id="nc-name" maxlength="255" placeholder="${isFile ? 'contoh: catatan' : 'contoh: arsip-2026'}">
          <div class="field-error" id="nc-error"></div>
        </div>
        ${isFile ? `
          <div class="field"><label>Format</label>
            <select class="select" id="nc-format">${presets.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join('')}</select>
            <div class="field-hint muted">Ekstensi otomatis ditambahkan jika nama belum punya ekstensi.</div>
          </div>
          <div class="field"><label class="checkline"><input type="checkbox" id="nc-open" checked> Langsung buka editor setelah dibuat</label></div>
        ` : ''}`,
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="nc-ok">Buat</button>`,
    });

    const input = $('#nc-name', md);
    input.focus();

    const submit = async () => {
      let name = input.value;
      const errorEl = $('#nc-error', md);
      let error = validateEntryName(name, { items: currentItems });
      if (error) {
        errorEl.textContent = error;
        input.focus();
        return;
      }

      if (isFile) {
        const format = $('#nc-format', md).value;
        const hasExtension = basenameOf(name).lastIndexOf('.') > 0 || name.startsWith('.');
        if (format && !hasExtension) name += format;
        // ".env" cukup ditulis "env" atau ".env".
        if (format === '.env' && name === 'env.env') name = '.env';
        error = validateEntryName(name, { items: currentItems });
        if (error) {
          errorEl.textContent = error;
          return;
        }
      }

      errorEl.textContent = '';
      const openAfter = isFile && !!$('#nc-open', md)?.checked;
      try {
        await api('/api/files/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ root, path: relJoin(pathStr, name), type }),
        });
        closeModal();
        await load();
        toast(`"${name}" berhasil dibuat`);
        if (isFile && openAfter && isTextExt(name)) {
          await openEditor(name, relJoin(pathStr, name));
        }
      } catch (e) {
        errorEl.textContent = e.message;
      }
    };

    $('#nc-ok', md).addEventListener('click', submit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    });
  }

  async function movePrompt(name, rel) {
    const md = modal({
      title: `Pindahkan: ${esc(name)}`,
      body: `<div class="field"><label>Folder tujuan (relatif terhadap root)</label>
          <input class="input mono" id="mv-dest" value="${esc(pathStr)}" placeholder="/contoh/folder">
          <div class="field-hint muted">Kosongkan untuk root. Nama file/folder tetap dipertahankan.</div>
          <div class="field-error" id="mv-error"></div>
        </div>`,
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="mv-ok">Pindahkan</button>`,
    });

    const input = $('#mv-dest', md);
    input.focus();
    input.select();

    const submit = async () => {
      const errorEl = $('#mv-error', md);
      const destDir = normalizeRelPath(input.value, root);
      if (destDir === null) {
        errorEl.textContent = 'Path tujuan tidak boleh mengandung ".."';
        return;
      }
      const dest = relJoin(destDir, name);
      const relNorm = rel.startsWith('/') ? rel : '/' + rel;
      if (dest === relNorm) {
        errorEl.textContent = 'Item sudah berada di folder tersebut';
        return;
      }
      if (selected && selected.type === 'dir' && dest.startsWith(relNorm.replace(/\/$/, '') + '/')) {
        errorEl.textContent = 'Folder tidak bisa dipindah ke dalam dirinya sendiri';
        return;
      }
      errorEl.textContent = '';
      try {
        await api('/api/files/move', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ root, from: rel, to: dest }),
        });
        closeModal();
        load();
        toast(`"${name}" dipindah ke ${destDir}`);
      } catch (e) {
        errorEl.textContent = e.message;
      }
    };

    $('#mv-ok', md).addEventListener('click', submit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    });
  }

  async function cloudPrompt() {
    let data;
    try {
      data = await api('/api/cloud/providers');
    } catch (e) {
      return toast(e.message, 'error');
    }

    const md = modal({
      title: 'Cloud Storage',
      wide: true,
      body: `<div id="cloud-providers"></div>`,
      footer: `<button class="btn" onclick="closeModal()">Tutup</button>`,
    });

    async function refresh() {
      try {
        data = await api('/api/cloud/providers');
        draw();
      } catch (e) {
        toast(e.message, 'error');
      }
    }

    function draw() {
      const box = $('#cloud-providers', md);
      if (!box) return;
      box.innerHTML = data.providers.map((provider) => {
        const status = provider.connected
          ? '<span class="badge badge-success">terhubung</span>'
          : provider.configured
            ? '<span class="badge">siap dihubungkan</span>'
            : '<span class="badge badge-danger">belum dikonfigurasi</span>';
        return `
          <div class="provider-row">
            <div class="provider-info">
              <span class="provider-icon">${provider.id === 'google' ? 'G' : 'O'}</span>
              <div>
                <div class="provider-name">${esc(provider.label)} ${status}</div>
                <div class="muted">${provider.connected ? 'File cloud dapat diimpor ke folder aktif.' : 'Hubungkan akun untuk menelusuri dan mengimpor file.'}</div>
                ${provider.configured ? '' : `<div class="provider-env mono muted">Set ${provider.env.map(esc).join(' · ')} lalu restart panel.</div>`}
              </div>
            </div>
            <div class="provider-actions">
              ${provider.connected
                ? `<button class="btn btn-sm btn-primary" data-cloud-browse="${esc(provider.id)}">Telusuri & Impor</button>
                   <button class="btn btn-sm" data-cloud-disconnect="${esc(provider.id)}">Putuskan</button>`
                : provider.configured
                  ? `<button class="btn btn-sm btn-primary" data-cloud-connect="${esc(provider.id)}">Hubungkan</button>`
                  : `<button class="btn btn-sm" disabled>Perlu konfigurasi</button>`}
            </div>
          </div>`;
      }).join('');

      $$('[data-cloud-connect]', md).forEach((button) => button.addEventListener('click', () => {
        location.href = `/api/cloud/${encodeURIComponent(button.dataset.cloudConnect)}/connect`;
      }));
      $$('[data-cloud-browse]', md).forEach((button) => button.addEventListener('click', () => {
        cloudBrowser(button.dataset.cloudBrowse);
      }));
      $$('[data-cloud-disconnect]', md).forEach((button) => button.addEventListener('click', async () => {
        const provider = button.dataset.cloudDisconnect;
        const ok = await confirmDialog({
          title: 'Putuskan cloud',
          message: `Putuskan koneksi <span class="mono">${esc(provider)}</span> dari akun ini?`,
          confirmText: 'Putuskan',
          danger: true,
        });
        if (!ok) return;
        try {
          await api(`/api/cloud/${encodeURIComponent(provider)}/disconnect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          });
          toast('Koneksi cloud diputuskan');
          await refresh();
        } catch (e) {
          toast(e.message, 'error');
        }
      }));
    }

    draw();
  }

  async function cloudBrowser(provider) {
    const stack = [{ id: '', name: 'Root' }];
    const md = modal({
      title: `Cloud: ${esc(provider)}`,
      wide: true,
      body: `<div id="cloud-body"><div class="empty"><span class="spinner"></span></div></div>`,
      footer: `<button class="btn" onclick="closeModal()">Tutup</button>`,
    });

    async function loadFolder() {
      const body = $('#cloud-body', md);
      if (!body) return;
      const current = stack[stack.length - 1];
      body.innerHTML = `<div class="empty"><span class="spinner"></span></div>`;
      try {
        const data = await api(
          `/api/cloud/${encodeURIComponent(provider)}/items?folderId=${encodeURIComponent(current.id)}`
        );
        const crumbs = stack
          .map((folder, index) =>
            index === stack.length - 1
              ? `<span class="current">${esc(folder.name)}</span>`
              : `<a href="#" data-cloud-crumb="${index}">${esc(folder.name)}</a>`
          )
          .join('<span class="sep">/</span>');

        body.innerHTML = `
          <div class="cloud-breadcrumb">${crumbs}</div>
          <div class="cloud-list">
            ${data.items.length
              ? data.items.map((item) => `
                <div class="cloud-item">
                  <span class="cloud-icon">${item.type === 'dir' ? '📁' : '📄'}</span>
                  <div class="cloud-meta">
                    <div class="cloud-name mono">${esc(item.name)}</div>
                    <div class="muted">${item.type === 'dir' ? 'Folder' : fmtBytes(item.size)}${item.modified ? ` · ${esc(fmtWhen(item.modified))}` : ''}</div>
                  </div>
                  <div class="cloud-actions">
                    ${item.type === 'dir'
                      ? `<button class="btn btn-sm" data-cloud-open="${esc(item.id)}" data-cloud-name="${esc(item.name)}">Buka</button>`
                      : `<button class="btn btn-sm btn-primary" data-cloud-import="${esc(item.id)}" data-cloud-name="${esc(item.name)}" data-cloud-mime="${esc(item.mime || '')}" data-cloud-size="${Number(item.size || 0)}">Impor</button>`}
                  </div>
                </div>`).join('')
              : '<div class="empty">Folder kosong</div>'}
          </div>`;

        $$('[data-cloud-crumb]', md).forEach((link) => link.addEventListener('click', (event) => {
          event.preventDefault();
          stack.length = Number(link.dataset.cloudCrumb) + 1;
          loadFolder();
        }));
        $$('[data-cloud-open]', md).forEach((button) => button.addEventListener('click', () => {
          stack.push({ id: button.dataset.cloudOpen, name: button.dataset.cloudName });
          loadFolder();
        }));
        $$('[data-cloud-import]', md).forEach((button) => button.addEventListener('click', async () => {
          const name = button.dataset.cloudName;
          button.disabled = true;
          button.textContent = 'Mengimpor...';
          try {
            const result = await api(`/api/cloud/${encodeURIComponent(provider)}/import`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: button.dataset.cloudImport,
                name,
                path: relJoin(pathStr, name),
                root,
                mime: button.dataset.cloudMime,
              }),
            });
            toast(`"${result.name}" diimpor (${fmtBytes(result.size)})`);
            load();
          } catch (e) {
            toast(e.message, 'error');
          } finally {
            button.disabled = false;
            button.textContent = 'Impor';
          }
        }));
      } catch (e) {
        body.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
      }
    }

    loadFolder();
  }

  async function cloudUploadPrompt(name, rel) {
    let data;
    try {
      data = await api('/api/cloud/providers');
    } catch (e) {
      return toast(e.message, 'error');
    }
    const connected = data.providers.filter((provider) => provider.connected);
    if (!connected.length) {
      toast('Belum ada cloud yang terhubung. Hubungkan dulu di tombol Cloud.', 'error');
      return cloudPrompt();
    }

    const md = modal({
      title: `Unggah ke Cloud: ${esc(name)}`,
      body: `
        <div class="field"><label>Provider</label>
          <select class="select" id="cu-provider">${connected.map((provider) => `<option value="${esc(provider.id)}">${esc(provider.label)}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Folder ID tujuan (opsional)</label>
          <input class="input mono" id="cu-folder" placeholder="Kosongkan untuk root cloud">
          <div class="field-hint muted">ID folder bisa dilihat dari URL folder di Google Drive/OneDrive.</div>
          <div class="field-error" id="cu-error"></div>
        </div>`,
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="cu-ok">Unggah</button>`,
    });

    $('#cu-ok', md).addEventListener('click', async () => {
      const provider = $('#cu-provider', md).value;
      const parentId = $('#cu-folder', md).value.trim();
      const errorEl = $('#cu-error', md);
      const button = $('#cu-ok', md);
      button.disabled = true;
      button.textContent = 'Mengunggah...';
      try {
        const result = await api(`/api/cloud/${encodeURIComponent(provider)}/export`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ root, path: rel, name, parentId }),
        });
        closeModal();
        toast(`"${result.name}" diunggah ke cloud (${fmtBytes(result.size)})`);
      } catch (e) {
        errorEl.textContent = e.message;
        button.disabled = false;
        button.textContent = 'Unggah';
      }
    });
  }

  async function logsPrompt() {
    let data;
    try {
      data = await api('/api/audit?limit=200&action=files');
    } catch (e) {
      return toast(e.message, 'error');
    }

    const rows = data.entries.length
      ? data.entries.map((entry) => `
        <tr>
          <td class="mono muted" style="white-space:nowrap">${esc(fmtWhen(entry.ts))}</td>
          <td class="mono">${esc(entry.user || '-')}</td>
          <td><span class="badge ${entry.ok ? 'badge-success' : 'badge-danger'}">${entry.ok ? 'ok' : 'gagal'}</span></td>
          <td class="mono">${esc(entry.action || '')}</td>
          <td class="mono td-path" title="${esc(entry.target || '')}">${esc(entry.target || entry.path || '')}</td>
          <td class="mono muted">${entry.durationMs != null ? `${entry.durationMs}ms` : ''}</td>
        </tr>`).join('')
      : '<tr><td colspan="6"><div class="empty">Belum ada log</div></td></tr>';

    modal({
      title: 'Log Aktivitas File Manager',
      wide: true,
      body: `
        <div class="log-meta muted">Menampilkan ${data.entries.length} aksi terakhir · <span class="mono">${esc(data.logFile)}</span></div>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Waktu</th><th>User</th><th>Status</th><th>Aksi</th><th>Target</th><th>Durasi</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`,
      footer: `<button class="btn" id="log-refresh">Muat ulang</button><button class="btn" onclick="closeModal()">Tutup</button>`,
    });

    $('#log-refresh').addEventListener('click', () => {
      closeModal();
      logsPrompt();
    });
  }

  function uploadFile() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.multiple = true;
    inp.onchange = () => uploadFiles(Array.from(inp.files || []));
    inp.click();
  }

  async function uploadFiles(files, targetPath = pathStr) {
    if (!files.length) return;
    const oversized = files.filter((file) => file.size > MAX_UPLOAD_BYTES);
    const valid = files.filter((file) => file.size <= MAX_UPLOAD_BYTES);

    if (oversized.length) {
      toast(
        `${oversized.length} file dilewati: melebihi batas 100MB/file (${oversized
          .slice(0, 3)
          .map((file) => file.name)
          .join(', ')}${oversized.length > 3 ? ', …' : ''})`,
        'error'
      );
    }
    if (!valid.length) return;

    toast(`Mengunggah ${valid.length} file...`);
    let ok = 0;
    for (const file of valid) {
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('path', relJoin(targetPath, file.name));
        fd.append('root', root);
        await api('/api/files/upload', { method: 'POST', body: fd });
        ok += 1;
      } catch (e) {
        toast(`Gagal upload "${file.name}": ${e.message}`, 'error');
      }
    }
    if (ok) toast(`${ok} file berhasil diupload`);
    load();
  }
}

async function renderFiles(el) {
  el.innerHTML = `<div class="card fm-card" id="fm-card"></div>`;
  fileBrowser($('#fm-card', el), { root: STATE.filesRoot, path: STATE.filesPath, persist: true });
}


/* ============ ACCOUNT ============ */
async function renderAccount(el) {
  const meData = ME || {};
  const isAdmin = !!meData.isAdmin;

  el.innerHTML = `
    <div class="account-page">
      <section class="card">
        <div class="card-header"><span class="card-title">Profil Akun</span>${isAdmin ? '<span class="badge badge-danger">admin</span>' : '<span class="badge">user</span>'}</div>
        <div class="card-body">
          <div class="account-hero">
            <span class="account-hero-avatar" id="profile-avatar">${esc(getInitials(meData?.fullName || meData?.username))}</span>
            <div class="account-hero-text">
              <div class="account-hero-name" id="profile-name">${esc(meData?.fullName || meData?.username || '-')}</div>
              <div class="muted mono" id="profile-username">@${esc(meData?.username || '-')}</div>
            </div>
          </div>
          <dl class="account-details" id="me-kv">
            <div><dt>Nama lengkap</dt><dd>Memuat...</dd></div>
          </dl>
        </div>
      </section>
      <section class="card">
        <div class="card-header"><span class="card-title">Preferensi</span></div>
        <div class="card-body">
          <div class="account-setting-row">
            <div class="account-setting-label"><strong>Tampilan</strong><small>Pilih tema antarmuka CubeSH.</small></div>
            <button type="button" class="theme-switch" id="theme-switch" role="switch" aria-checked="false" aria-label="Gunakan tema gelap">
              <span class="theme-switch-track"><span class="theme-switch-thumb"></span></span>
              <span class="theme-switch-label" id="theme-switch-label">Light</span>
            </button>
          </div>
        </div>
      </section>
      <section class="card">
        <div class="card-header"><span class="card-title">Ganti Password Linux</span></div>
        <div class="card-body">
          <p class="muted" style="font-size:12px;margin-bottom:14px">Password akun Linux <span class="mono">${esc(meData?.username || '-')}</span> dipakai untuk login panel dan SSH.</p>
          <div class="account-form">
            <div class="field"><label>Password saat ini</label><input class="input" id="pw-current" type="password" autocomplete="current-password"></div>
            <div class="field"><label>Password baru</label><input class="input" id="pw-new" type="password" autocomplete="new-password"></div>
            <div class="field"><label>Konfirmasi password baru</label><input class="input" id="pw-confirm" type="password" autocomplete="new-password"></div>
            <button class="btn btn-primary" id="pw-save">Simpan</button>
          </div>
        </div>
      </section>
    </div>
  `;

  try {
    const me = await api('/api/auth/me');
    $('#me-kv').innerHTML = `
      <div><dt>Nama lengkap</dt><dd>${esc(me.user.fullName || 'Belum diatur')}</dd></div>
      <div><dt>Username Linux</dt><dd class="mono">${esc(me.user.username)}</dd></div>
      <div><dt>Home</dt><dd class="mono">${esc(me.user.home || '-')}</dd></div>
      <div><dt>Shell</dt><dd class="mono">${esc(me.user.shell || '-')}</dd></div>
      <div><dt>Role</dt><dd>${me.user.isAdmin ? 'Administrator' : 'User biasa'}</dd></div>
      <div><dt>Status sesi</dt><dd><span class="badge badge-success">aktif</span></dd></div>`;
    $('#profile-name').textContent = me.user.fullName || me.user.username;
    $('#profile-username').textContent = '@' + me.user.username;
    $('#profile-avatar').textContent = getInitials(me.user.fullName || me.user.username);
  } catch {
    $('#me-kv').innerHTML = '<div><dt>Info</dt><dd>tidak bisa memuat</dd></div>';
  }

  $('#theme-switch').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });
  applyTheme(localStorage.getItem('np-theme') || document.documentElement.dataset.theme || 'light');

  $('#pw-save').addEventListener('click', async () => {
    const current = $('#pw-current').value;
    const next = $('#pw-new').value;
    const confirm = $('#pw-confirm').value;
    if (next !== confirm) return toast('Konfirmasi password baru tidak cocok', 'error');
    try {
      await api('/api/auth/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current, next }) });
      toast('Password Linux berhasil diubah');
      $('#pw-current').value = ''; $('#pw-new').value = ''; $('#pw-confirm').value = '';
    } catch (e) { toast(e.message, 'error'); }
  });

  async function loadAccounts() {
    const tb = $('#acc-table');
    tb.innerHTML = `<div class="empty"><span class="spinner"></span>&nbsp; Memuat akun...</div>`;
    let data;
    try { data = await api('/api/accounts'); }
    catch (e) { tb.innerHTML = `<div class="empty" style="color:var(--danger)">${esc(e.message)}</div>`; return; }

    let html = '';
    if (!data.iAmRoot) {
      html += `<div class="card-note" style="color:var(--danger)">Server panel tidak berjalan sebagai root / sudo NOPASSWD &mdash; operasi tulis akan ditolak sistem. Data tetap bisa dibaca.</div>`;
    }
    if (data.users.length === 0) {
      tb.innerHTML = html + `<div class="empty">Tidak ada akun user biasa</div>`;
      return;
    }
    html += `<div class="table-scroll"><table>
      <thead><tr><th>Akun</th><th>UID</th><th>Home</th><th>Shell</th><th>Sudo</th><th>Password</th><th style="width:210px">Aksi</th></tr></thead>
      <tbody>
        ${data.users.map((u) => `<tr>
          <td><span class="mono" style="font-weight:600">${esc(u.name)}</span>${u.gecos ? `<div class="muted" style="font-size:11px">${esc(u.gecos)}</div>` : ''}</td>
          <td class="mono muted">${u.uid}</td>
          <td class="mono muted td-path">${esc(u.home || '-')}</td>
          <td class="mono muted">${esc(u.shell || '-')}</td>
          <td>${u.sudo ? '<span class="badge badge-danger">sudo</span>' : '<span class="muted">–</span>'}</td>
          <td>${u.status === 'locked' ? '<span class="badge badge-danger">locked</span>' : u.status === 'none' ? '<span class="badge">tanpa password</span>' : '<span class="badge badge-success">ok</span>'}</td>
          <td class="actions-cell td-actions">
            <button class="btn btn-sm" data-a="edit" data-n="${esc(u.name)}">Edit</button>
            <button class="btn btn-sm" data-a="lock" data-n="${esc(u.name)}" data-lock="${u.status === 'locked' ? '1' : ''}">${u.status === 'locked' ? 'Unlock' : 'Lock'}</button>
            ${u.name === (ME && ME.username) ? '' : `<button class="btn btn-sm btn-danger" data-a="del" data-n="${esc(u.name)}">Hapus</button>`}
          </td>
        </tr>`).join('')}
      </tbody></table></div>`;
    tb.innerHTML = html;

    $$('[data-a]', tb).forEach((btn) => btn.addEventListener('click', () => act(btn)));
  }

  async function act(btn) {
    const name = btn.dataset.n;
    if (btn.dataset.a === 'del') {
      openModal({
        title: 'Hapus akun',
        body: `<div class="confirm-danger"><strong>Anda yakin ingin menghapus akun ini?</strong><p>Akun Linux <span class="mono">${esc(name)}</span> akan dihapus dan tidak dapat dipulihkan melalui CubeSH.</p></div>
          <label class="checkline"><input type="checkbox" id="del-home"> Hapus juga home directory beserta isinya</label>`,
        footer: `<button class="btn btn-sm" id="del-cancel">Batal</button><button class="btn btn-sm btn-danger" id="del-ok" disabled>Ya, hapus akun</button>`,
      });
      $('#del-cancel').addEventListener('click', closeModal);
      $('#del-ok').disabled = true;
      $('#del-home').addEventListener('change', () => { /* opsi penghapusan home tidak menjadi persetujuan */ });
      const delConfirm = document.createElement('label');
      delConfirm.className = 'checkline delete-ack';
      delConfirm.innerHTML = '<input type="checkbox" id="del-ack"> Saya memahami bahwa akun akan dihapus';
      $('.modal-body').appendChild(delConfirm);
      $('#del-ack').addEventListener('change', () => { $('#del-ok').disabled = !$('#del-ack').checked; });
      $('#del-ok').addEventListener('click', async () => {
        const rmHome = $('#del-home').checked ? '?removeHome=1' : '';
        await doReq(() => api(`/api/accounts/${encodeURIComponent(name)}${rmHome}`, { method: 'DELETE' }), closeModal, loadAccounts);
      });
      return;
    }
    if (btn.dataset.a === 'lock') {
      const lockIt = !btn.dataset.lock;
      await doReq(() => api(`/api/accounts/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked: lockIt }) }), null, loadAccounts);
      return;
    }
    if (btn.dataset.a === 'edit') {
      let data;
      try { data = await api('/api/accounts'); } catch (e) { return toast(e.message, 'error'); }
      const u = data.users.find((x) => x.name === name);
      if (!u) return toast('Akun tidak ditemukan', 'error');
      openModal({
        title: `Edit akun · ${esc(name)}`,
        wide: true,
        body: `
          <div class="field"><label>Nama lengkap (gecos)</label><input class="input" id="e-gecos" value="${esc(u.gecos)}"></div>
          <div class="field"><label>Shell</label><input class="input" id="e-shell" value="${esc(u.shell)}"></div>
          <div class="field"><label>Home directory</label><input class="input" id="e-home" value="${esc(u.home)}"></div>
          <div class="field"><label class="checkline"><input type="checkbox" id="e-sudo" ${u.sudo ? 'checked' : ''}> Memberi akses sudo</label></div>
          <div class="field"><label>Password baru (kosongkan agar tidak berubah)</label><input class="input" id="e-pass" type="password" autocomplete="new-password"></div>`,
        footer: `<button class="btn btn-sm" id="e-cancel">Batal</button><button class="btn btn-sm btn-primary" id="e-save">Simpan</button>`,
      });
      $('#e-cancel').addEventListener('click', closeModal);
      $('#e-save').addEventListener('click', async () => {
        const payload = {};
        if ($('#e-gecos').value !== u.gecos) payload.gecos = $('#e-gecos').value;
        if ($('#e-shell').value && $('#e-shell').value !== u.shell) payload.shell = $('#e-shell').value;
        if ($('#e-home').value && $('#e-home').value !== u.home) payload.home = $('#e-home').value;
        if ($('#e-sudo').checked !== u.sudo) payload.sudo = $('#e-sudo').checked;
        if ($('#e-pass').value) payload.password = $('#e-pass').value;
        if (Object.keys(payload).length === 0) { closeModal(); return; }
        await doReq(() => api(`/api/accounts/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }), closeModal, loadAccounts);
      });
    }
  }


}

async function doReq(fn, closeModalFn, refresh) {
  try {
    await fn();
    toast('Berhasil');
    if (closeModalFn) closeModalFn();
    if (refresh) await refresh();
  } catch (e) {
    toast(e.message, 'error');
  }
}

/* ============ MANAJEMEN AKUN LINUX (CRUD user lokal) ============ */
async function renderManageAccounts(el) {
  if (!ME || !ME.permissions || !ME.permissions.includes('account')) {
    el.innerHTML = `<div class="card"><div class="empty">Anda tidak memiliki izin untuk mengelola akun.</div></div>`;
    return;
  }

  el.innerHTML = `
    <div class="card">
      <div class="card-header" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="card-title">Akun Linux</span>
        <div style="display:flex;gap:8px">
          <button class="btn btn-sm" id="ma-refresh">Refresh</button>
          <button class="btn btn-sm btn-primary" id="ma-new">+ Tambah Akun</button>
        </div>
      </div>
      <div style="padding:0" id="ma-table"><div class="empty"><span class="spinner"></span>&nbsp; Memuat akun...</div></div>
    </div>`;

  const tb = $('#ma-table');
  const self = ME.username;
  const defaultPerms = ['dashboard', 'files'];
  let meta = { roles: { admin: 'Administrator', user: 'User' }, permissions: {}, allPermissions: [] };

  async function load() {
    tb.innerHTML = `<div class="empty"><span class="spinner"></span>&nbsp; Memuat akun...</div>`;
    let data;
    try { data = await api('/api/accounts'); }
    catch (e) { tb.innerHTML = `<div class="empty" style="color:var(--danger)">${esc(e.message)}</div>`; return; }
    meta = {
      roles: data.roles || meta.roles,
      permissions: data.permissions || meta.permissions,
      allPermissions: data.allPermissions || Object.keys(data.permissions || meta.permissions),
    };

    let html = '';
    if (!data.iAmRoot) {
      html += `<p class="muted" style="font-size:12px;margin:0 0 10px;color:var(--danger)">Server panel tidak berjalan sebagai root / sudo NOPASSWD — operasi tulis akan ditolak sistem.</p>`;
    }
    if (!data.users.length) {
      tb.innerHTML = html + `<div class="empty">Belum ada akun user. Klik "+ Tambah Akun".</div>`;
      return;
    }

    html += `<div class="table-scroll borderless-rows"><table id="ma-accounts-table">
      <colgroup>
        <col style="width:14%"><col style="width:6%"><col style="width:17%"><col style="width:13%">
        <col style="width:8%"><col style="width:14%"><col style="width:8%"><col style="width:20%">
      </colgroup>
      <thead><tr>
        <th>Akun</th><th>UID</th><th>Home</th><th>Shell</th><th>Role</th><th>Izin</th><th>Status</th><th style="text-align:right">Aksi</th>
      </tr></thead>
      <tbody>
        ${data.users.map((u) => `<tr>
          <td><span class="mono" style="font-weight:600">${esc(u.name)}</span>${u.name === self ? ' <span class="badge badge-success">Anda</span>' : ''}${u.gecos ? `<div class="muted" style="font-size:11px">${esc(u.gecos)}</div>` : ''}</td>
          <td class="mono muted">${u.uid}</td>
          <td class="mono muted" style="word-break:break-all">${esc(u.home || '-')}</td>
          <td class="mono muted">${esc(u.shell || '-')}</td>
          <td><span class="badge ${u.role === 'admin' ? 'badge-danger' : ''}">${esc(u.role)}</span></td>
          <td class="muted" style="font-size:12px">${(u.permissions || []).map((p) => esc(meta.permissions[p] || p)).join(', ') || '—'}</td>
          <td>${
            u.status === 'locked' ? '<span class="badge badge-danger">locked</span>'
            : u.status === 'none' ? '<span class="badge">tanpa password</span>'
            : '<span class="badge badge-success">aktif</span>'
          }</td>
          <td><div class="actions-cell">
            <button class="btn btn-sm" data-ma="edit" data-n="${esc(u.name)}">Edit</button>
            ${u.name === self ? '' : `
              <button class="btn btn-sm" data-ma="lock" data-n="${esc(u.name)}" data-lock="${u.status === 'locked' ? '1' : ''}">${u.status === 'locked' ? 'Unlock' : 'Lock'}</button>
              <button class="btn btn-sm btn-danger" data-ma="del" data-n="${esc(u.name)}">Hapus</button>`}
          </div></td>
        </tr>`).join('')}
      </tbody></table></div>`;
    tb.innerHTML = html;
    $$('[data-ma]', tb).forEach((btn) => btn.addEventListener('click', () => act(btn)));
  }

  function roleOptions(selected) {
    return Object.entries(meta.roles).map(([key, label]) =>
      `<option value="${esc(key)}" ${key === selected ? 'selected' : ''}>${esc(label)} (${esc(key)})</option>`).join('');
  }

  function permCheckboxes(selected = []) {
    if (!meta.allPermissions.length) return `<p class="muted" style="font-size:12px;margin:0">Daftar izin tidak tersedia.</p>`;
    return meta.allPermissions.map((key) =>
      `<label class="checkline" style="display:block;padding:3px 0"><input type="checkbox" value="${esc(key)}" ${selected.includes(key) ? 'checked' : ''}> ${esc(meta.permissions[key] || key)} <span class="muted mono" style="font-size:11px">${esc(key)}</span></label>`).join('');
  }

  function selectedPerms(md, container) {
    return [...md.querySelectorAll(`${container} input[type="checkbox"]:checked`)].map((cb) => cb.value);
  }

  function bindRoleToggle(md, roleSelector, permSelector, initial) {
    const roleEl = md.querySelector(roleSelector);
    const boxes = [...md.querySelectorAll(`${permSelector} input[type="checkbox"]`)];
    let remembered = initial.slice();
    roleEl.addEventListener('change', () => {
      if (roleEl.value === 'admin') {
        remembered = selectedPerms(md, permSelector);
        boxes.forEach((cb) => { cb.checked = true; cb.disabled = true; });
      } else {
        boxes.forEach((cb) => { cb.checked = remembered.includes(cb.value); cb.disabled = false; });
      }
    });
    if (roleEl.value === 'admin') boxes.forEach((cb) => { cb.checked = true; cb.disabled = true; });
  }

  async function openCreate() {
    if (!meta.allPermissions.length) await load();
    const md = modal({
      title: 'Tambah Akun Linux',
      wide: true,
      body: `
        <div class="field"><label>Username</label><input class="input" id="ma-name" placeholder="contoh: budi" autocomplete="off"></div>
        <div class="field"><label>Nama lengkap (opsional)</label><input class="input" id="ma-gecos" placeholder="contoh: Budi Santoso"></div>
        <div class="field"><label>Shell</label><input class="input" id="ma-shell" value="/bin/bash"></div>
        <div class="field"><label>Home directory (opsional)</label><input class="input" id="ma-home" placeholder="kosongkan = otomatis /home/username"></div>
        <div class="field"><label>Role</label><select class="select" id="ma-role">${roleOptions('user')}</select></div>
        <div class="field"><label>Izin akses fitur</label>
          <div id="ma-perms" style="max-height:190px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:8px">${permCheckboxes(defaultPerms)}</div>
          <p class="muted" style="font-size:12px;margin:6px 0 0">Centang fitur yang boleh diakses user. Role <strong>admin</strong> otomatis mendapat semua izin.</p>
        </div>
        <div class="field"><label>Password (minimal 8 karakter)</label><input class="input" id="ma-pass" type="password" autocomplete="new-password"></div>
        <div class="field"><label>Konfirmasi password</label><input class="input" id="ma-pass2" type="password" autocomplete="new-password"></div>
        <div class="field"><label class="checkline"><input type="checkbox" id="ma-dbuser"> tambahkan user database</label>
          <p class="muted" style="font-size:12px;margin:6px 0 0">Database awal &amp; user memakai nama akun; password database sama dengan password akun. Database lain bisa ditambahkan dari menu Database.</p></div>
        <p class="muted" style="font-size:12px;margin:0">Akun dibuat sebagai user biasa (tanpa sudo) dengan home directory sendiri.</p>`,
      footer: `<button class="btn" id="ma-cancel">Batal</button><button class="btn btn-primary" id="ma-save">Buat</button>`,
    });
    bindRoleToggle(md, '#ma-role', '#ma-perms', defaultPerms);
    $('#ma-cancel', md).addEventListener('click', closeModal);
    $('#ma-save', md).addEventListener('click', async () => {
      const name = $('#ma-name', md).value.trim();
      const pass = $('#ma-pass', md).value;
      if (!name) return toast('Username wajib diisi', 'error');
      if (!/^[a-z_][a-z0-9_-]{0,31}$/i.test(name)) return toast('Format username tidak valid', 'error');
      if (pass.length < 8) return toast('Password minimal 8 karakter', 'error');
      if (pass !== $('#ma-pass2', md).value) return toast('Konfirmasi password tidak cocok', 'error');
      const payload = {
        name,
        gecos: $('#ma-gecos', md).value.trim(),
        shell: $('#ma-shell', md).value.trim() || '/bin/bash',
        role: $('#ma-role', md).value,
        permissions: selectedPerms(md, '#ma-perms'),
        password: pass,
        createDbUser: $('#ma-dbuser', md).checked,
      };
      const home = $('#ma-home', md).value.trim();
      if (home) payload.home = home;
      $('#ma-save', md).disabled = true;
      try {
        await api('/api/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        closeModal(); toast(`Akun "${name}" berhasil dibuat`); load();
      } catch (e) { toast(e.message, 'error'); $('#ma-save', md).disabled = false; }
    });
  }

  async function openEdit(name) {
    let data;
    try { data = await api('/api/accounts'); }
    catch (e) { return toast(e.message, 'error'); }
    meta = {
      roles: data.roles || meta.roles,
      permissions: data.permissions || meta.permissions,
      allPermissions: data.allPermissions || Object.keys(data.permissions || meta.permissions),
    };
    const u = data.users.find((x) => x.name === name);
    if (!u) return toast('Akun tidak ditemukan', 'error');

    const md = modal({
      title: `Edit akun · ${esc(name)}`,
      wide: true,
      body: `
        <div class="field"><label>Nama lengkap</label><input class="input" id="ma-e-gecos" value="${esc(u.gecos)}"></div>
        <div class="field"><label>Shell</label><input class="input" id="ma-e-shell" value="${esc(u.shell)}"></div>
        <div class="field"><label>Home directory</label><input class="input" id="ma-e-home" value="${esc(u.home)}"></div>
        <div class="field"><label>Role</label><select class="select" id="ma-e-role">${roleOptions(u.role || 'user')}</select></div>
        <div class="field"><label>Izin akses fitur</label>
          <div id="ma-e-perms" style="max-height:190px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:8px">${permCheckboxes(u.permissions || [])}</div>
          <p class="muted" style="font-size:12px;margin:6px 0 0">Centang fitur yang boleh diakses user. Role <strong>admin</strong> otomatis mendapat semua izin.</p>
        </div>
        <div class="field"><label>Password baru (kosongkan jika tidak diubah)</label><input class="input" id="ma-e-pass" type="password" autocomplete="new-password"></div>`,
      footer: `<button class="btn" id="ma-e-cancel">Batal</button><button class="btn btn-primary" id="ma-e-save">Simpan</button>`,
    });
    bindRoleToggle(md, '#ma-e-role', '#ma-e-perms', (u.permissions || []).length ? u.permissions : defaultPerms);
    $('#ma-e-cancel', md).addEventListener('click', closeModal);
    $('#ma-e-save', md).addEventListener('click', async () => {
      const payload = {};
      const gecos = $('#ma-e-gecos', md).value.trim();
      if (gecos !== u.gecos) payload.gecos = gecos;
      const shell = $('#ma-e-shell', md).value.trim();
      if (shell && shell !== u.shell) payload.shell = shell;
      const home = $('#ma-e-home', md).value.trim();
      if (home && home !== u.home) payload.home = home;
      payload.role = $('#ma-e-role', md).value;
      payload.permissions = selectedPerms(md, '#ma-e-perms');
      const pass = $('#ma-e-pass', md).value;
      if (pass) payload.password = pass;
      if (!Object.keys(payload).length) { closeModal(); return; }
      $('#ma-e-save', md).disabled = true;
      try {
        await api(`/api/accounts/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        closeModal(); toast('Akun diperbarui'); load();
      } catch (e) { toast(e.message, 'error'); $('#ma-e-save', md).disabled = false; }
    });
  }

  async function act(btn) {
    const name = btn.dataset.n;
    if (btn.dataset.ma === 'edit') return openEdit(name);

    if (btn.dataset.ma === 'lock') {
      const lockIt = btn.dataset.lock !== '1';
      btn.disabled = true;
      try {
        await api(`/api/accounts/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked: lockIt }) });
        toast(`Akun "${name}" ${lockIt ? 'dikunci' : 'dibuka'}`); load();
      } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
      return;
    }

    if (btn.dataset.ma === 'del') {
      const md = modal({
        title: 'Hapus akun',
        body: `<p style="margin:0 0 10px">Hapus akun <b>${esc(name)}</b>? Tindakan ini tidak dapat dibatalkan.</p>
          <div class="field"><label class="checkline"><input type="checkbox" id="ma-del-home"> Hapus juga home directory &amp; isinya</label></div>`,
        footer: `<button class="btn" id="ma-del-cancel">Batal</button><button class="btn btn-danger" id="ma-del-ok">Hapus</button>`,
      });
      $('#ma-del-cancel', md).addEventListener('click', closeModal);
      $('#ma-del-ok', md).addEventListener('click', async () => {
        const rmHome = $('#ma-del-home', md).checked;
        $('#ma-del-ok', md).disabled = true;
        try {
          await api(`/api/accounts/${encodeURIComponent(name)}${rmHome ? '?removeHome=1' : ''}`, { method: 'DELETE' });
          closeModal(); toast(`Akun "${name}" dihapus`); load();
        } catch (e) { toast(e.message, 'error'); $('#ma-del-ok', md).disabled = false; }
      });
    }
  }

  $('#ma-new').addEventListener('click', openCreate);
  $('#ma-refresh').addEventListener('click', load);
  load();
}

/* ============ PANEL ACCOUNTS (CRUD + role & permission) ============ */
async function renderPanelAccounts(el) {
  if (!ME || !ME.permissions || !ME.permissions.includes('account')) {
    el.innerHTML = `<div class="card"><div class="empty">Anda tidak memiliki izin untuk mengelola akun panel.</div></div>`;
    return;
  }
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Memuat daftar akun...</div></div>`;
  let data;
  try { data = await api('/api/panel-accounts'); }
  catch (e) { el.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

  const perms = data.permissions || {};
  const roles = data.roles || { admin: 'admin', user: 'user' };

  function permCheckboxes(selected = []) {
    return Object.entries(perms).map(([key, label]) =>
      `<label class="checkline" style="display:inline-block;margin-right:14px"><input type="checkbox" value="${esc(key)}" ${selected.includes(key) ? 'checked' : ''}> ${esc(label)}</label>`
    ).join('');
  }

  el.innerHTML = `
    <div class="card-header" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <span class="card-title">Daftar Akun Panel</span>
      <button class="btn btn-sm btn-primary" id="pa-new">+ Tambah Akun</button>
    </div>
    <div class="card-body" style="padding:0" id="pa-list">
      <div class="empty"><span class="spinner"></span>&nbsp; Memuat...</div>
    </div>`;

  async function load() {
    let d;
    try { d = await api('/api/panel-accounts'); } catch (e) { $('#pa-list').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    const accounts = d.accounts || [];
    const self = ME ? ME.username : '';
    if (accounts.length === 0) {
      $('#pa-list').innerHTML = `<div class="empty">Belum ada akun panel</div>`;
      return;
    }
    $('#pa-list').innerHTML = `<div class="table-scroll"><table>
      <thead><tr><th>Username</th><th>Nama Lengkap</th><th>Role</th><th>Permission</th><th>Status</th><th style="width:230px">Aksi</th></tr></thead>
      <tbody>
        ${accounts.map((a) => `<tr>
          <td><span class="mono" style="font-weight:600">${esc(a.username)}</span>${a.username === self ? ' <span class="badge badge-success">Anda</span>' : ''}</td>
          <td class="muted">${esc(a.fullName || '-')}</td>
          <td><span class="badge ${a.role === 'admin' ? 'badge-danger' : ''}">${esc(a.role)}</span></td>
          <td class="muted" style="font-size:12px">${(a.permissions || []).length ? (a.permissions || []).join(', ') : '—'}</td>
          <td>${a.active ? '<span class="badge badge-success">aktif</span>' : '<span class="badge">nonaktif</span>'}</td>
          <td class="actions-cell">
            <button class="btn btn-sm" data-pa="edit" data-n="${esc(a.username)}">Edit</button>
            ${a.username === self ? '' : `<button class="btn btn-sm btn-danger" data-pa="del" data-n="${esc(a.username)}">Hapus</button>`}
          </td>
        </tr>`).join('')}
      </tbody></table></div>`;

    $$('[data-pa]', $('#pa-list')).forEach((btn) => btn.addEventListener('click', () => paAct(btn)));
  }

  async function paAct(btn) {
    const name = btn.dataset.n;
    if (btn.dataset.pa === 'del') {
      const ok = await confirmDialog({ title: 'Hapus akun', message: `Hapus akun panel <span class="mono">${esc(name)}</span>?`, confirmText: 'Hapus', danger: true });
      if (!ok) return;
      try {
        await api(`/api/panel-accounts/${encodeURIComponent(name)}`, { method: 'DELETE' });
        toast('Akun dihapus');
        load();
      } catch (e) { toast(e.message, 'error'); }
      return;
    }
    if (btn.dataset.pa === 'edit') {
      let d;
      try { d = await api('/api/panel-accounts'); } catch (e) { return toast(e.message, 'error'); }
      const a = (d.accounts || []).find((x) => x.name === name || x.username === name);
      if (!a) return toast('Akun tidak ditemukan', 'error');
      const md = modal({
        title: `Edit akun · ${esc(a.username)}`,
        wide: true,
        body: `
          <div class="field"><label>Username</label><input class="input" id="ea-user" value="${esc(a.username)}" disabled></div>
          <div class="field"><label>Nama lengkap</label><input class="input" id="ea-fullname" value="${esc(a.fullName)}"></div>
          <div class="field"><label>Role</label>
            <select class="select" id="ea-role">${Object.entries(roles).map(([k, v]) => `<option value="${esc(k)}" ${a.role === k ? 'selected' : ''}>${esc(v)} (${esc(k)})</option>`).join('')}</select>
          </div>
          <div class="field"><label>Permission (fitur yang bisa diakses)</label>
            <div id="ea-perms" style="display:flex;flex-wrap:wrap;gap:8px">${permCheckboxes(a.permissions || [])}</div>
            <p class="muted" style="font-size:12px;margin-top:6px">Role <strong>admin</strong> otomatis mendapat semua permission.</p>
          </div>
          <div class="field"><label class="checkline"><input type="checkbox" id="ea-active" ${a.active !== false ? 'checked' : ''}> Akun aktif</label></div>
          <div class="field"><label>Password baru (kosongkan agar tidak berubah)</label><input class="input" id="ea-pass" type="password" autocomplete="new-password"></div>`,
        footer: `<button class="btn btn-sm" id="ea-cancel">Batal</button><button class="btn btn-sm btn-primary" id="ea-save">Simpan</button>`,
      });
      const eaPerms = md.querySelectorAll('#ea-perms input[type="checkbox"]');
      $('#ea-role').addEventListener('change', () => {
        const isAdminRole = $('#ea-role').value === 'admin';
        eaPerms.forEach((cb) => { cb.disabled = isAdminRole; });
      });
      $('#ea-cancel').addEventListener('click', closeModal);
      $('#ea-save').addEventListener('click', async () => {
        const role = $('#ea-role').value;
        const checked = [...md.querySelectorAll('#ea-perms input[type="checkbox"]:checked')].map((cb) => cb.value);
        const payload = { role, fullName: $('#ea-fullname').value, active: $('#ea-active').checked, permissions: role === 'admin' ? [] : checked };
        if ($('#ea-pass').value) payload.password = $('#ea-pass').value;
        try {
          await api(`/api/panel-accounts/${encodeURIComponent(a.username)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
          closeModal(); toast('Akun diperbarui'); load();
        } catch (e) { toast(e.message, 'error'); }
      });
      return;
    }
  }

  $('#pa-new').addEventListener('click', () => {
    const md = modal({
      title: 'Tambah Akun Panel',
      wide: true,
      body: `
        <div class="field"><label>Username</label><input class="input" id="na-user" placeholder="cth: andi"></div>
        <div class="field"><label>Nama lengkap</label><input class="input" id="na-fullname" placeholder="opsional"></div>
        <div class="field"><label>Role</label>
          <select class="select" id="na-role">${Object.entries(roles).map(([k, v]) => `<option value="${esc(k)}">${esc(v)} (${esc(k)})</option>`).join('')}</select>
        </div>
        <div class="field"><label>Permission (fitur yang bisa diakses)</label>
          <div id="na-perms" style="display:flex;flex-wrap:wrap;gap:8px">${permCheckboxes(panelDefaultPerms)}</div>
          <p class="muted" style="font-size:12px;margin-top:6px">Role <strong>admin</strong> otomatis mendapat semua permission.</p>
        </div>
        <div class="field"><label class="checkline"><input type="checkbox" id="na-active" checked> Akun aktif</label></div>
        <div class="field"><label>Password (minimal 6 karakter)</label><input class="input" id="na-pass" type="password" autocomplete="new-password" required></div>`,
      footer: `<button class="btn btn-sm" id="na-cancel">Batal</button><button class="btn btn-sm btn-primary" id="na-save">Buat</button>`,
    });
    const naPerms = md.querySelectorAll('#na-perms input[type="checkbox"]');
    $('#na-role').addEventListener('change', () => {
      const isAdminRole = $('#na-role').value === 'admin';
      naPerms.forEach((cb) => { cb.disabled = isAdminRole; });
    });
    $('#na-cancel').addEventListener('click', closeModal);
    $('#na-save').addEventListener('click', async () => {
      const role = $('#na-role').value;
      const checked = [...md.querySelectorAll('#na-perms input[type="checkbox"]:checked')].map((cb) => cb.value);
      const payload = {
        username: $('#na-user').value.trim(),
        password: $('#na-pass').value,
        role,
        fullName: $('#na-fullname').value,
        active: $('#na-active').checked,
        permissions: role === 'admin' ? [] : checked,
      };
      if (!payload.username) return toast('Username wajib diisi', 'error');
      if (!/^[a-z_][a-z0-9_.-]{0,63}$/i.test(payload.username)) return toast('Format username tidak valid', 'error');
      if (!payload.password || payload.password.length < 6) return toast('Password minimal 6 karakter', 'error');
      try {
        await api('/api/panel-accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        closeModal(); toast('Akun berhasil dibuat'); load();
      } catch (e) { toast(e.message, 'error'); }
    });
  });

  load();
}

const panelDefaultPerms = ['dashboard', 'files'];

/* ============ SERVICES ============ */
const servicesUi = { search: '', status: 'all', control: 'all' };
const SERVICE_CONTROL_LABELS = {
  protected: 'Dilindungi',
  masked: 'Masked',
  bad: 'Unit rusak',
  'no-unit': 'Tanpa unit',
  'no-privilege': 'Perlu hak akses',
  'systemd-unavailable': 'Tanpa systemctl',
};

async function renderServices(el) {
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Mendeteksi layanan...</div></div>`;
  let data;
  try { data = await api('/api/services'); }
  catch (e) { el.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

  const canManage = !!ME?.isAdmin;
  const canAct = (s) => canManage && s.controllable;
  const systemdCount = data.services.filter((s) => s.systemd).length;
  const activeCount = data.services.filter((s) => s.isActive).length;
  const controllableCount = data.services.filter(canAct).length;
  const selected = (value, current) => value === current ? ' selected' : '';

  el.innerHTML = `
    <div class="grid grid-kpi">
      <div class="card"><div class="card-body"><div class="kpi-label"><span class="kpi-icon">${SI.layers}</span>Unit systemd</div><div class="kpi-value">${systemdCount}</div><div class="kpi-sub">terdaftar di systemctl</div></div></div>
      <div class="card"><div class="card-body"><div class="kpi-label"><span class="kpi-icon">${SI.settings}</span>Dapat dikontrol</div><div class="kpi-value">${controllableCount}</div><div class="kpi-sub">bisa dijalankan dari panel</div></div></div>
      <div class="card"><div class="card-body"><div class="kpi-label"><span class="kpi-icon">${SI.play}</span>Aktif</div><div class="kpi-value">${activeCount}</div><div class="kpi-sub">unit + proses berjalan</div></div></div>
      <div class="card"><div class="card-body"><div class="kpi-label"><span class="kpi-icon">${SI.stop}</span>Nonaktif</div><div class="kpi-value">${data.services.length - activeCount}</div><div class="kpi-sub">tidak berjalan</div></div></div>
    </div>
    <div class="card">
      <div class="card-header">
        <span class="card-title">${SI.server} Layanan systemctl</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <input class="input" id="svc-filter" placeholder="Cari layanan..." style="width:180px" value="${esc(servicesUi.search)}">
          <select class="input" id="svc-status-filter" style="width:150px">
            <option value="all"${selected('all', servicesUi.status)}>Semua status</option>
            <option value="active"${selected('active', servicesUi.status)}>Aktif</option>
            <option value="inactive"${selected('inactive', servicesUi.status)}>Nonaktif</option>
          </select>
          <select class="input" id="svc-control-filter" style="width:180px">
            <option value="all"${selected('all', servicesUi.control)}>Semua kontrol</option>
            <option value="yes"${selected('yes', servicesUi.control)}>Dapat dikelola</option>
            <option value="no"${selected('no', servicesUi.control)}>Hanya pantau</option>
          </select>
          <button class="btn btn-sm btn-primary" id="svc-refresh">Refresh</button>
        </div>
      </div>
      <div class="card-body table-scroll svc-scroll borderless-rows" style="padding:0" id="svc-table"></div>
    </div>`;

  const tb = $('#svc-table');
  function syncFilters() {
    servicesUi.search = $('#svc-filter')?.value ?? servicesUi.search;
    servicesUi.status = $('#svc-status-filter')?.value ?? servicesUi.status;
    servicesUi.control = $('#svc-control-filter')?.value ?? servicesUi.control;
  }
  function manageNote() {
    const notes = [];
    if (!data.systemdAvailable) notes.push('systemctl tidak terdeteksi pada sistem ini. Daftar berikut hanya berisi proses yang berjalan.');
    if (!canManage) notes.push('Aksi start/stop/restart hanya untuk administrator. Anda hanya bisa memantau status dan detail.');
    else if (!data.privileged) notes.push('Panel tidak memiliki hak akses systemd (root atau sudo NOPASSWD). Semua layanan hanya bisa dipantau.');
    if (notes.length === 0) return '';
    return `<div class="card-note" style="font-size:12px;color:var(--muted)">${notes.join('<br>')}</div>`;
  }
  function controlBadge(s) {
    if (canAct(s)) {
      const state = s.unitFileState ? esc(s.unitFileState) : 'loaded';
      return `<span class="badge badge-success" title="Unit dapat dijalankan dari panel">dapat dikelola</span><div class="muted" style="font-size:11px;margin-top:3px">${state}${s.enabled ? ' · boot' : ''}</div>`;
    }
    const label = s.controllable && !canManage ? 'Perlu admin' : (SERVICE_CONTROL_LABELS[s.controlBlock] || 'Hanya pantau');
    return `<span class="badge" title="${esc(label)} — aksi tidak tersedia">${esc(label)}</span>`;
  }
  function stateBadge(s) {
    const label = s.systemd ? `${s.activeState} (${s.subState})` : `running (${s.type})`;
    const cls = s.isActive ? 'badge-success' : s.state === 'failed' ? 'badge-danger' : '';
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  }
  function draw() {
    syncFilters();
    const q = servicesUi.search.trim().toLowerCase();
    const list = data.services.filter((s) => {
      if (q && !`${s.shortName} ${s.description || ''}`.toLowerCase().includes(q)) return false;
      if (servicesUi.status === 'active' && !s.isActive) return false;
      if (servicesUi.status === 'inactive' && s.isActive) return false;
      if (servicesUi.control === 'yes' && !canAct(s)) return false;
      if (servicesUi.control === 'no' && canAct(s)) return false;
      return true;
    });
    let lastActive = null;
    const rows = list.map((s) => {
      const group = lastActive !== s.isActive
        ? `<tr class="svc-group"><td colspan="5">${s.isActive ? 'Aktif' : 'Nonaktif'}</td></tr>`
        : '';
      lastActive = s.isActive;
      return group + `<tr>
        <td class="mono" style="font-weight:600">${esc(s.shortName)}<div class="muted" style="font-size:11px;font-weight:400">${esc(s.name)}</div></td>
        <td style="max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(s.description)}">${esc(s.description || '-')}</td>
        <td>${stateBadge(s)}</td>
        <td>${controlBadge(s)}</td>
        <td class="actions-cell">
          ${canAct(s) ? `
          <button class="btn btn-sm btn-primary" data-do="start" data-id="${esc(s.name)}" ${s.isActive ? 'disabled' : ''}>${SI.play} Start</button>
          <button class="btn btn-sm" data-do="stop" data-id="${esc(s.name)}" ${!s.isActive ? 'disabled' : ''}>${SI.stop} Stop</button>
          <button class="btn btn-sm" data-do="restart" data-id="${esc(s.name)}">${SI.restart} Restart</button>` : ''}
          <button class="btn btn-sm" data-do="detail" data-id="${esc(s.name)}">${SI.info} Detail</button>
        </td>
      </tr>`;
    }).join('');
    tb.innerHTML = manageNote() + (list.length === 0 ? `<div class="empty">Tidak ada layanan yang cocok dengan filter ini</div>` :
      `<table>
        <thead><tr><th>Layanan</th><th>Deskripsi</th><th>Status</th><th>Kontrol</th><th style="width:300px">Aksi</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`);

    $$('button[data-do]', tb).forEach((b) => b.addEventListener('click', async () => {
      const action = b.dataset.do, name = b.dataset.id;
      const service = data.services.find((s) => s.name === name);
      if (action === 'detail') { showDetail(service); return; }
      const original = b.innerHTML;
      b.disabled = true;
      b.textContent = `${action}…`;
      try {
        await api('/api/services/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, action }) });
        toast(`${name} — ${action} berhasil`);
        renderServices(el);
      } catch (e) {
        toast(e.message, 'error');
        b.disabled = false;
        b.innerHTML = original;
      }
    }));
  }

  function showDetail(service) {
    if (!service?.systemd) {
      modal({
        title: `Detail: ${esc(service?.shortName || '-')}`,
        wide: true,
        body: `<pre class="code">PID: ${esc((service?.pids || []).join(', ') || '-')}\nCPU: ${esc(service?.cpu ?? '-')}%\nMemori: ${esc(service?.mem ?? '-')}%\nPerintah: ${esc(service?.cmd || '-')}</pre>`,
        footer: `<button class="btn btn-primary" onclick="closeModal()">OK</button>`,
      });
      return;
    }
    api('/api/services/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: service.name.replace(/\.service$/, '') }) })
      .then((r) => {
        modal({
          title: `Detail: ${esc(service.shortName)}`,
          wide: true,
          body: `<pre class="code">${esc(r.output || 'Tidak ada keluaran')}</pre>`,
          footer: `<button class="btn btn-primary" onclick="closeModal()">OK</button>`,
        });
      })
      .catch((e) => {
        modal({ title: 'Detail', body: `<pre class="code">${esc(e.message)}</pre>`, footer: `<button class="btn btn-primary" onclick="closeModal()">OK</button>` });
      });
  }

  $('#svc-filter').addEventListener('input', draw);
  $('#svc-status-filter').addEventListener('change', draw);
  $('#svc-control-filter').addEventListener('change', draw);
  $('#svc-refresh').addEventListener('click', () => { syncFilters(); renderServices(el); });
  draw();
}

/* ============ SITES (list) ============ */
const SI = {
  globe: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg>`,
  layers: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 2 7l10 5 10-5-10-5Z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/></svg>`,
  folder: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`,
  git: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>`,
  server: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6h.01M6 18h.01"/></svg>`,
  play: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>`,
  stop: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>`,
  restart: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
  info: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1"/></svg>`,
  trash: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6M14 11v6"/></svg>`,
  pull: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 1-9 9 9 9 0 0 1-9-9 9 9 0 0 1 9-9 9 9 0 0 1 9 9Z"/><path d="M9 13v-3M15 13v-3"/><path d="M12 20a5 5 0 0 0 5-5"/></svg>`,
  plus: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5v14"/></svg>`,
  settings: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>`,
  lock: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
};

function ownerOptions(owners, selected) {
  return `<option value="">— belum ditetapkan —</option>` + (owners || []).map((u) =>
    `<option value="${esc(u.username)}"${u.username === selected ? ' selected' : ''}>${esc(u.username)}${u.fullName ? ` (${esc(u.fullName)})` : ''}</option>`).join('');
}

async function renderSites(el) {
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Memuat websites...</div></div>`;
  let data;
  try { data = await api('/api/sites'); }
  catch (e) { el.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

  const mutationsLocked = !!data.mutationsLocked;
  const canAddSite = !!ME?.isAdmin || (ME?.permissions || []).includes('sites');
  el.innerHTML = `
    <div class="grid grid-kpi">
      <div class="card"><div class="card-body"><div class="kpi-label"><span class="kpi-icon">${SI.globe}</span>Nginx</div>
        <div class="kpi-value" style="display:flex;align-items:center;gap:8px">
          <span class="badge ${data.nginxActive ? 'badge-success' : 'badge-danger'}">${data.nginxActive ? 'running' : 'stopped'}</span>
        </div>
        <div class="kpi-sub">${data.nginxSitesDir ? esc(data.nginxSitesDir) : 'sites dir tidak ditemukan'}</div>
      </div></div>
      <div class="card"><div class="card-body"><div class="kpi-label"><span class="kpi-icon">${SI.layers}</span>Server blocks</div><div class="kpi-value">${data.sites.length}</div><div class="kpi-sub">konfigurasi nginx</div></div></div>
      <div class="card"><div class="card-body"><div class="kpi-label"><span class="kpi-icon">${SI.folder}</span>Docroot</div><div class="kpi-value">${data.webDirs.length}</div><div class="kpi-sub">folder di /var/www</div></div></div>
      <div class="card"><div class="card-body"><div class="kpi-label"><span class="kpi-icon">${SI.git}</span>Git repos</div><div class="kpi-value">${data.webDirs.filter((w) => w.hasGit).length}</div><div class="kpi-sub">terintegrasi git</div></div></div>
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">${SI.globe} Websites</span>
        ${canAddSite ? `<button class="btn btn-sm btn-primary" id="site-add" ${mutationsLocked ? 'disabled' : ''}>${SI.plus} Website Baru</button>` : ''}
      </div>
      <div class="card-body borderless-rows" style="padding:0">
        ${sitesTable(data.sites)}
      </div>
    </div>`;

  const addBtn = $('#site-add');
  if (addBtn) addBtn.addEventListener('click', () => showAddSite(data.assignableUsers || []));

  $$('select[data-owner-for]').forEach((sel) => sel.addEventListener('change', async () => {
    try {
      await api('/api/sites/owner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: sel.dataset.ownerFor, owner: sel.value }),
      });
      toast('Pemilik situs diperbarui');
      renderSites(el);
    } catch (e) { toast(e.message, 'error'); }
  }));

  $$('button[data-delconf]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`Hapus konfigurasi "${b.dataset.delconf}"?`)) return;
    try {
      await api('/api/sites/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: b.dataset.delconf }) });
      toast('Konfigurasi dihapus');
      renderSites(el);
    } catch (e) { toast(e.message, 'error'); }
  }));

  function sitesTable(sites) {
    if (sites.length === 0) return `<div class="empty">Belum ada server block nginx</div>`;
    return `<table>
        <thead><tr><th>File</th><th>Server name</th><th>Status</th><th>Pemilik</th><th style="width:210px">Aksi</th></tr></thead>
        <tbody>
          ${sites.map((s) => {
            const name = s.filename;
            return `<tr>
            <td class="mono"><a href="#/site/${esc(name)}" style="color:inherit;text-decoration:none">${esc(s.filename)}</a></td>
            <td class="mono">${esc(s.serverName || '-')}</td>
            <td><span class="badge ${s.enabled ? 'badge-success' : ''}">${s.enabled ? 'enabled' : 'disabled'}</span></td>
            <td class="mono">
              ${ME?.isAdmin ? `<select class="input" style="padding:4px 6px" data-owner-for="${esc(name)}">${ownerOptions(data.assignableUsers, s.owner)}</select>` : esc(s.owner || '—')}
            </td>
            <td class="actions-cell">
              <a class="btn btn-sm btn-primary" href="#/site/${esc(name)}">${SI.info} Detail</a>
              ${!mutationsLocked ? `<button class="btn btn-sm btn-danger" data-delconf="${esc(s.file)}">${SI.trash} Hapus conf</button>` : ''}
            </td>
          </tr>`;
          }).join('')}
        </tbody>
      </table>`;
  }

}

function deleteSite(name, onDone, opts = {}) {
  const dir = opts.dir || `/var/www/${name}`;
  const file = opts.file || `/etc/nginx/sites-available/${name}`;
  const md = modal({
    title: `Hapus website: ${esc(name)}`,
    body: `
      <p style="margin-bottom:12px">Pilih apa saja yang ingin dihapus:</p>
      <div class="field"><label><input type="checkbox" id="del-conf" checked> Konfigurasi nginx (sites-available &amp; enabled)</label></div>
      <div class="field"><label><input type="checkbox" id="del-dir" checked> Folder <span class="mono">${esc(dir)}</span></label></div>`,
    footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-danger" id="del-go">Hapus</button>`,
  });
  $('#del-go', md).addEventListener('click', async () => {
    try {
      await api('/api/sites/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dir,
          deleteDir: $('#del-dir').checked,
          file: $('#del-conf').checked ? file : undefined,
        }),
      });
      closeModal(); toast('Website dihapus'); onDone && onDone();
    } catch (e) { toast(e.message, 'error'); }
  });
}

function showAddSite(owners = []) {
  const md = modal({
    title: 'Website Baru',
    body: `
      <div class="field"><label>Nama (dipakai sebagai slug)</label><input class="input" id="site-name" placeholder="appku"></div>
      <div class="field"><label>Domain / server_name</label><input class="input" id="site-domain" placeholder="appku.com"></div>
      <div class="field"><label>Git URL (kosongkan jika tidak menggunakan git)</label><input class="input mono" id="site-git" placeholder="https://github.com/user/repo.git"></div>
      <div class="field"><label>Branch</label><input class="input mono" id="site-branch" placeholder="main" value="main"></div>
      <div class="field"><label>Port listen</label><input class="input mono" id="site-port" placeholder="80" value="80"></div>
      <div class="field"><label>Docroot kustom (opsional)</label><input class="input mono" id="site-root" placeholder="/var/www/<nama>"></div>
      ${ME?.isAdmin ? `<div class="field"><label>Pemilik situs</label><select class="input" id="site-owner">${ownerOptions(owners, ME?.username)}</select></div>` : `<div class="field"><label>Pemilik situs</label><div class="muted">${esc(ME?.username || '-')} (akun Anda)</div></div>`}
    `,
    footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="site-go">Tambah</button>`,
  });
  $('#site-name', md).focus();
  $('#site-go', md).addEventListener('click', async () => {
    const name = $('#site-name').value.trim();
    const domain = $('#site-domain').value.trim();
    const gitUrl = $('#site-git').value.trim();
    const branch = $('#site-branch').value.trim();
    const port = $('#site-port').value.trim();
    const docroot = $('#site-root').value.trim();
    if (!name) return toast('Nama wajib diisi', 'error');
    $('#site-go').disabled = true; $('#site-go').textContent = 'Memproses...';
    try {
      const r = await api('/api/sites/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, serverName: domain, gitUrl, branch, port, root: docroot, owner: ME?.isAdmin ? $('#site-owner').value : ME?.username }),
      });
      closeModal();
      toast(`Website "${r.name}" berhasil dibuat — lanjut ke konfigurasi`);
      location.hash = `#/site/${name}`;
    } catch (e) {
      toast(e.message, 'error');
      $('#site-go').disabled = false; $('#site-go').textContent = 'Tambah';
    }
  });
}

/* ============ SITE DETAIL ============ */
async function renderSiteDetail(el, name, tab) {
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Memuat detail website...</div></div>`;
  jailCleanup();
  let data;
  try { data = await api('/api/sites'); }
  catch (e) { el.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

  const site = data.sites.find((s) => s.filename === name);
  const dir = data.webDirs.find((w) => w.name === name);
  if (!site && !dir) {
    el.innerHTML = `<div class="card"><div class="empty">Website "${esc(name)}" tidak ditemukan.
      <br><a href="#/sites" style="color:inherit;text-decoration:underline">Kembali ke daftar</a></div></div>`;
    return;
  }

  const tabs = ['overview', 'files', 'git', 'nginx', 'ssl', 'shell'];
  const titles = { overview: 'Overview', files: 'Files', git: 'Git', nginx: 'Nginx', ssl: 'SSL', shell: 'Jail Shell' };
  const active = tabs.includes(tab) ? tab : 'overview';
  const canMutate = !!site && !data.mutationsLocked;

  el.innerHTML = `
    <div class="site-head">
      <div>
        <div class="site-title-row">
          <h2 class="site-title mono">${esc(name)}</h2>
          ${site ? `<span class="badge ${site.enabled ? 'badge-success' : ''}">${site.enabled ? 'enabled' : 'disabled'}</span>` : ''}
          ${data.nginxActive ? '<span class="badge badge-success">nginx running</span>' : '<span class="badge badge-danger">nginx stopped</span>'}
        </div>
        <div class="site-sub">${site ? `server_name: <span class="mono">${esc(site.serverName || '-')}</span> · listen: <span class="mono">${esc(site.listen || '-')}</span> · docroot: <span class="mono">${esc(site.root || (dir ? dir.path : '-'))}</span>` : ''}
        </div>
      </div>
      <div style="display:flex;gap:8px">
        ${canMutate ? `<button class="btn btn-sm" id="sd-toggle">${site.enabled ? 'Disable' : 'Enable'}</button>` : ''}
        ${canMutate ? `<button class="btn btn-sm btn-danger" id="sd-delete">Hapus Website</button>` : ''}
      </div>
    </div>

    <div class="tabs">
      ${tabs.map((t) => `<button data-tab="${t}" class="${t === active ? 'active' : ''}">${titles[t]}</button>`).join('')}
    </div>

    <div id="site-tab-content"></div>`;

  $$('.tabs button').forEach((b) => b.addEventListener('click', () => {
    location.hash = `#/site/${name}/${b.dataset.tab}`;
  }));

  const delBtn = $('#sd-delete');
  if (delBtn) delBtn.addEventListener('click', () => deleteSite(name, () => { location.hash = '#/sites'; }, { dir: docroot(), file: site.file }));
  const toggle = $('#sd-toggle');
  if (toggle) toggle.addEventListener('click', async () => {
    if (!site) return;
    toggle.disabled = true;
    try {
      const r = await api('/api/sites/toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: site.file, enable: !site.enabled }) });
      toast(r.ok ? `Server block ${r.enabled ? 'enabled' : 'disabled'}` : 'Reload nginx gagal', r.ok ? '' : 'error');
      renderSiteDetail(el, name, active);
    } catch (e) { toast(e.message, 'error'); toggle.disabled = false; }
  });

  const content = $('#site-tab-content');
  if (active === 'overview') fillOverview(content);
  else if (active === 'files') fillFiles(content);
  else if (active === 'git') fillGit(content);
  else if (active === 'nginx') fillNginx(content);
  else if (active === 'ssl') fillSsl(content);
  else if (active === 'shell') fillJailShell(content, name);

  function docroot() {
    return (site && site.root) || (dir && dir.path) || `/var/www/${name}`;
  }

  function fillOverview(container) {
    container.innerHTML = `
      <div class="grid grid-2">
        <div class="card"><div class="card-header"><span class="card-title">Ringkasan</span></div><div class="card-body"><dl class="kv">
          <dt>Nama</dt><dd>${esc(name)}</dd>
          <dt>Server name</dt><dd>${esc(site?.serverName || '-')}</dd>
          <dt>Docroot</dt><dd>${esc(docroot())}</dd>
          <dt>Listen</dt><dd>${esc(site?.listen || '-')}</dd>
           <dt>Status konfig</dt><dd>${site ? (site.enabled ? 'enabled' : 'disabled') : 'tanpa server block'}</dd>
           <dt>Pemilik</dt><dd>${esc(site?.owner || dir?.owner || '—')}</dd>
           <dt>Git</dt><dd>${dir?.hasGit ? `${esc(dir.gitUrl || '-')} (${esc(dir.branch || '')})` : 'tidak ada'}</dd>

        </dl></div></div>
        <div class="card"><div class="card-header"><span class="card-title">Aksi Cepat</span></div><div class="card-body" style="display:flex;flex-direction:column;gap:10px">
          <button class="btn" data-goto="files">${SI.folder} Kelola file website</button>
          <button class="btn" data-goto="git">${SI.pull} Git Pull</button>
          <button class="btn" data-goto="nginx">${SI.settings} Edit konfigurasi nginx</button>
          <button class="btn" data-goto="ssl">${SI.lock} SSL / sertifikat</button>
          <button class="btn" data-goto="shell">${SI.server} Jail Shell (node/npm/composer)</button>
        </div></div>
      </div>`;
    $$('[data-goto]', container).forEach((b) => b.addEventListener('click', () => location.hash = `#/site/${name}/${b.dataset.goto}`));
  }

  function fillFiles(container) {
    container.innerHTML = `<div class="card" id="sdt-files"></div>`;
    fileBrowser($('#sdt-files', container), { root: docroot(), path: '/', persist: false });
  }

  async function fillGit(container) {
    container.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span></div></div>`;
    let g;
    try { g = await api(`/api/sites/git-info?dir=${encodeURIComponent(docroot())}`); }
    catch (e) { container.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

    if (!g.hasGit) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header"><span class="card-title">Git</span></div>
          <div class="empty">
            Folder ini belum dihubungkan dengan repository Git.
            <div style="margin-top:14px">
              <button class="btn btn-primary" id="git-connect">Hubungkan Repo</button>
            </div>
          </div>
        </div>`;
      const gconn = $('#git-connect', container);
      if (gconn) gconn.addEventListener('click', () => connectRepo());
      return;
    }

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <span class="card-title">Repository</span>
          <button class="btn btn-sm btn-primary" id="git-pull">Git Pull</button>
        </div>
        <div class="card-body"><dl class="kv">
          <dt>Remote origin</dt><dd>${esc(g.gitUrl || '-')}</dd>
          <dt>Branch</dt><dd>${esc(g.branch || '-')}</dd>
          <dt>Perubahan lokal</dt><dd>${g.changes.length} file${g.changes.length ? `\n\n<span class="muted">${esc(g.changes.join('\n'))}</span>` : ''}</dd>
        </dl></div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">5 Commit Terakhir</span></div>
        <div class="card-body" style="padding:0">
          <table><tbody>
            ${g.log.map((l) => `<tr><td class="mono">${esc(l)}</td></tr>`).join('') || '<tr><td class="muted">tidak ada</td></tr>'}
          </tbody></table>
        </div>
      </div>`;

    const gp = $('#git-pull', container);
    if (gp) gp.addEventListener('click', async () => {
      gp.disabled = true; gp.textContent = 'Pulling…';
      try {
        const r = await api('/api/sites/git-pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: docroot() }) });
        modal({ title: 'Git Pull', wide: true, body: `<pre class="code">${esc(r.output || 'selesai')}</pre>`, footer: `<button class="btn btn-primary" onclick="closeModal()">OK</button>` });
      } catch (e) { toast(e.message, 'error'); }
      gp.disabled = false; gp.textContent = 'Git Pull';
    });

    async function connectRepo() {
      const md = modal({
        title: 'Hubungkan Repo Git',
        body: `
          <div class="field"><label>Git URL</label><input class="input mono" id="gc-url" placeholder="https://github.com/user/repo.git"></div>
          <div class="field"><label>Branch</label><input class="input mono" id="gc-branch" value="main"></div>`,
        footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="gc-go">Clone</button>`,
      });
      $('#gc-go', md).addEventListener('click', async () => {
        $('#gc-go').disabled = true; $('#gc-go').textContent = 'Cloning...';
        try {
          const r = await api('/api/sites/git-clone', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dir: docroot(), gitUrl: $('#gc-url').value.trim(), branch: $('#gc-branch').value.trim() }),
          });
          closeModal();
          toast('Repo berhasil di-clone');
          fillGit(container);
        } catch (e) { toast(e.message, 'error'); $('#gc-go').disabled = false; $('#gc-go').textContent = 'Clone'; }
      });
    }
  }

  async function fillNginx(container) {
    container.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span></div></div>`;
    if (!site) {
      container.innerHTML = `<div class="card"><div class="empty">Website ini belum punya server block nginx.</div></div>`;
      return;
    }
    let cfg;
    try { cfg = await api(`/api/sites/config?file=${encodeURIComponent(site.file)}`); }
    catch (e) { container.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <span class="card-title">Konfigurasi Nginx — <span class="mono">${esc(site.file)}</span></span>
          <div style="display:flex;gap:8px">
            ${!data.mutationsLocked ? `<button class="btn btn-sm" id="cfg-nginx-test">Test Config</button>
            <button class="btn btn-sm btn-primary" id="cfg-save">Simpan & Reload</button>` : ''}
          </div>
        </div>
        <div class="card-body">
          <textarea class="input" id="cfg-content" spellcheck="false" style="min-height:420px">${esc(cfg.content)}</textarea>
        </div>
      </div>`;

    let cm = null;
    try {
      await ensureCodeMirror();
      cm = window.CodeMirror.fromTextArea($('#cfg-content', container), {
        lineNumbers: true,
        mode: 'nginx',
        indentUnit: 2,
        tabSize: 2,
      });
      cm.setSize('100%', '480px');
    } catch { /* fallback textarea */ }
    function cfgValue() { return cm ? cm.getValue() : $('#cfg-content', container).value; }

    const cfgSave = $('#cfg-save', container);
    if (cfgSave) cfgSave.addEventListener('click', async () => {
      try {
        const r = await api('/api/sites/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: site.file, content: cfgValue() }) });
        toast(r.ok ? 'Konfigurasi tersimpan, nginx reload' : 'Tersimpan, tapi reload nginx gagal', r.ok ? '' : 'error');
      } catch (e) { toast(e.message, 'error'); }
    });
    const cfgTest = $('#cfg-nginx-test', container);
    if (cfgTest) cfgTest.addEventListener('click', async () => {
      // simpan dulu lalu test
      try {
        await api('/api/sites/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: site.file, content: cfgValue() }) });
        const r = await api('/api/sites/nginx-test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        modal({ title: 'nginx -t', wide: true, body: `<pre class="code">${esc(r.output || 'OK')}</pre>`, footer: `<button class="btn btn-primary" onclick="closeModal()">OK</button>` });
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  async function fillSsl(container) {
    container.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Memuat info SSL...</div></div>`;
    const domain = (site && site.serverName && site.serverName.split(' ')[0]) || name;
    const file = site && site.file ? site.file : '';
    let info;
    try { info = await api(`/api/ssl/info?domain=${encodeURIComponent(domain)}&file=${encodeURIComponent(file)}`); }
    catch (e) { container.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

    const nginx = info.nginx && info.nginx.available ? info.nginx : null;
    const nginxLabel = !nginx ? 'tanpa server block' : nginx.upToDate ? 'sudah terpasang' : nginx.hasSsl ? 'perlu diperbarui' : 'belum terpasang';

    container.innerHTML = `
      <div class="card">
        <div class="card-header"><span class="card-title">Sertifikat SSL — ${esc(name)}</span></div>
        <div class="card-body">
          <dl class="kv">
            <dt>Situs</dt><dd>${esc(name)}</dd>
            <dt>Domain</dt><dd class="mono">${esc(domain)}</dd>
            <dt>Status sertifikat</dt><dd>${info.found ? 'Tersedia' : 'Belum ada sertifikat'}</dd>
            ${info.found ? `
              <dt>Sumber</dt><dd>${info.provider === 'openssl' ? 'OpenSSL (self-signed)' : "Let's Encrypt"}</dd>
              <dt>Issuer</dt><dd>${esc(info.issuer || '-')}</dd>
              <dt>Subject</dt><dd>${esc(info.subject || '-')}</dd>
              <dt>Berlaku mulai</dt><dd>${esc(info.notBefore || '-')}</dd>
              <dt>Berlaku hingga</dt><dd>${esc(info.notAfter || '-')}${info.daysLeft !== null && info.daysLeft !== undefined ? ` <span class="muted">(${info.daysLeft} hari lagi)</span>` : ''}</dd>
              <dt>Lokasi sertifikat</dt><dd class="mono">${esc(info.dir || '-')}</dd>
            ` : ''}
            <dt>Konfigurasi nginx</dt><dd>${esc(nginxLabel)}${nginx ? ` · <span class="mono">${esc(nginx.file)}</span>` : ''}</dd>
          </dl>
          ${info.provider === 'openssl' ? '<p class="muted">Sertifikat self-signed tidak dipercaya browser. Jika certbot gagal, sertifikat ini dipakai sebagai fallback.</p>' : ''}
          <div style="margin-top:16px;max-width:520px;display:flex;flex-direction:column;gap:10px">
            <div class="field"><label>Email untuk notifikasi Let's Encrypt (opsional)</label><input class="input mono" id="ssl-email" placeholder="admin@example.com"></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <button class="btn btn-primary" id="ssl-issue">Issue SSL</button>
              ${info.found ? `<button class="btn" id="ssl-renew">Perpanjang</button>` : ''}
              ${info.found && nginx && !nginx.upToDate ? `<button class="btn" id="ssl-apply">Pasang ke Nginx</button>` : ''}
            </div>
            ${info.found ? `<span class="muted">Sertifikat: <span class="mono">${esc(info.certFile || (nginx ? nginx.expectedCertificate : `${info.dir}/fullchain.pem`))}</span> · Key: <span class="mono">${esc(info.keyFile || (nginx ? nginx.expectedKey : `${info.dir}/privkey.pem`))}</span></span>` : ''}
          </div>
        </div>
      </div>`;

    const renew = $('#ssl-renew', container);
    if (renew) renew.addEventListener('click', async () => {
      renew.disabled = true; renew.textContent = 'Memperpanjang…';
      try {
        const r = await api('/api/ssl/renew', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ certName: info.certName || domain, root: docroot(), certFile: info.certFile, keyFile: info.keyFile }) });
        showCertbotResult('Perpanjang SSL', r);
        fillSsl(container);
      } catch (e) { toast(e.message, 'error'); }
      renew.disabled = false; renew.textContent = 'Perpanjang';
    });

    const apply = $('#ssl-apply', container);
    if (apply) apply.addEventListener('click', async () => {
      apply.disabled = true; apply.textContent = 'Memasang…';
      try {
        const r = await api('/api/ssl/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file, domain, certName: info.certName || domain, certFile: info.certFile, keyFile: info.keyFile }) });
        showCertbotResult('Pasang SSL ke Nginx', r);
        fillSsl(container);
      } catch (e) { toast(e.message, 'error'); }
      apply.disabled = false; apply.textContent = 'Pasang ke Nginx';
    });

    const issue = $('#ssl-issue', container);
    if (issue) issue.addEventListener('click', async () => {
      issue.disabled = true; issue.textContent = 'Memproses…';
      try {
        const r = await api('/api/ssl/issue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain, email: $('#ssl-email', container).value.trim(), root: docroot(), file }) });
        showCertbotResult('Issue SSL', r);
        fillSsl(container);
      } catch (e) { toast(e.message, 'error'); }
      issue.disabled = false; issue.textContent = 'Issue SSL';
    });
  }

  function showCertbotResult(title, r) {
    const note = [r.note, r.error].filter(Boolean).map(esc).join(' ');
    modal({
      title,
      wide: true,
      body: `${note ? `<p class="muted">${note}</p>` : ''}<pre class="code">${esc(r.output || 'selesai')}</pre>`,
      footer: `<button class="btn btn-primary" onclick="closeModal()">OK</button>`
    });
  }
}

/* ============ TERMINAL ============ */
let term = null;
let termSocket = null;
let termResizeHandler = null;
let jailTerm = null;
let jailSocket = null;
let jailResizeHandler = null;

function ensureXtermAssets() {
  return new Promise((resolve, reject) => {
    if (window.Terminal) return resolve();
    const seq = [
      { tag: 'script', src: '/vendor/xterm.min.js' },
      { tag: 'script', src: '/vendor/addon-fit.min.js' },
    ];
    let i = 0;
    (function next() {
      if (i >= seq.length) {
        if (window.Terminal) return resolve();
        return reject(new Error('salah satu skrip gagal'));
      }
      if (!seq[i].el) {
        seq[i].el = document.createElement(seq[i].tag);
        seq[i].el.src = seq[i].src;
        seq[i].el.async = false;
        document.head.appendChild(seq[i].el);
      }
      seq[i].el.onload = () => { i++; next(); };
      seq[i].el.onerror = () => { reject(new Error('Tidak bisa memuat ' + seq[i].src)); };
    })();
  });
}

function jailCleanup() {
  try { jailSocket && jailSocket.close(); } catch {}
  try { jailTerm && jailTerm.dispose(); } catch {}
  jailTerm = null; jailSocket = null;
  if (jailResizeHandler) { window.removeEventListener('resize', jailResizeHandler); jailResizeHandler = null; }
}

function terminalCleanup(target) {
  if (target !== 'terminal' && term) {
    try { termSocket && termSocket.close(); } catch {}
    try { term.dispose(); } catch {}
    term = null; termSocket = null;
    if (termResizeHandler) { window.removeEventListener('resize', termResizeHandler); termResizeHandler = null; }
  }
  if (target !== 'site-shell') jailCleanup();
}

async function renderTerminal(el) {
  el.innerHTML = `
    <div class="card terminal-wrap">
      <div class="terminal-toolbar">
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/></svg>
        <span class="toolbar-label">Web Terminal</span>
        <div style="flex:1"></div>
        <button class="btn btn-sm" id="term-clear">Bersihkan</button>
        <button class="btn btn-sm" id="term-reconnect">Reconnect</button>
      </div>
      <div class="terminal-container" id="term-container"></div>
    </div>`;

  $('#term-clear').addEventListener('click', () => { if (term) term.clear(); });
  $('#term-reconnect').addEventListener('click', () => {
    try { termSocket && termSocket.close(); } catch {}
    try { term && term.dispose(); } catch {}
    term = null; termSocket = null;
    start();
  });

  function start() {
    if (window.Terminal) {
      init();
      return;
    }
    $('#term-container').innerHTML = `<div class="empty"><span class="spinner"></span>&nbsp; Memuat terminal...</div>`;
    ensureXtermAssets()
      .then(init)
      .catch((e) => {
        $('#term-container').innerHTML = `<div class="empty">Gagal memuat xterm.js: ${esc(e.message)}</div>`;
      });
  }

  function init() {
    try { termSocket && termSocket.close(); } catch {}
    try { term && term.dispose(); } catch {}
    const container = $('#term-container');
    container.innerHTML = '';
    term = new window.Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
      theme: {
        background: '#ffffff',
        foreground: '#000000',
        cursor: '#000000',
        cursorAccent: '#ffffff',
        selectionBackground: '#d0d0d0',
      },
    });
    const fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(container);
    fit.fit();

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    termSocket = new WebSocket(`${proto}//${location.host}/terminal`);
    termSocket.onopen = () => {
      term.focus();
      termSocket.send(JSON.stringify({ type: 'resize', data: { cols: term.cols, rows: term.rows } }));
    };
    termSocket.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'data') term.write(msg.data);
      else if (msg.type === 'error') term.write('\r\n\x1b[31m' + (msg.message || 'Terjadi kesalahan') + '\x1b[0m\r\n');
      else if (msg.type === 'exit') term.write(`\r\n\x1b[33m[Shell keluar (kode ${msg.code}) — tekan Reconnect]\x1b[0m\r\n`);
    };
    term.onData((d) => {
      if (termSocket && termSocket.readyState === 1) termSocket.send(JSON.stringify({ type: 'data', data: d }));
    });
    termResizeHandler = () => { try { fit.fit(); } catch {} };
    window.addEventListener('resize', termResizeHandler);
    termSocket.onclose = () => { try { term.write('\r\n\x1b[31m[Koneksi terputus — tekan Reconnect]\x1b[0m\r\n'); } catch {} };
  }

  start();
}

function fillJailShell(container, name) {
  jailCleanup();
  container.innerHTML = `
    <div class="card terminal-wrap">
      <div class="terminal-toolbar">
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/></svg>
        <span class="toolbar-label">Jail Shell — ${esc(name)}</span>
        <div style="flex:1"></div>
        <button class="btn btn-sm" id="jail-clear">Bersihkan</button>
        <button class="btn btn-sm" id="jail-reconnect">Reconnect</button>
      </div>
      <div class="terminal-container" id="jail-container"></div>
    </div>`;

  $('#jail-clear', container).addEventListener('click', () => { if (jailTerm) jailTerm.clear(); });
  $('#jail-reconnect', container).addEventListener('click', () => { jailCleanup(); connect(); });

  function connect() {
    if (window.Terminal) { init(); return; }
    $('#jail-container', container).innerHTML = `<div class="empty"><span class="spinner"></span>&nbsp; Memuat terminal...</div>`;
    ensureXtermAssets().then(init).catch((e) => {
      $('#jail-container', container).innerHTML = `<div class="empty">Gagal memuat xterm.js: ${esc(e.message)}</div>`;
    });
  }

  function init() {
    try { jailSocket && jailSocket.close(); } catch {}
    try { jailTerm && jailTerm.dispose(); } catch {}
    jailTerm = null; jailSocket = null;
    const target = $('#jail-container', container);
    target.innerHTML = '';
    jailTerm = new window.Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
      theme: {
        background: '#ffffff',
        foreground: '#000000',
        cursor: '#000000',
        cursorAccent: '#ffffff',
        selectionBackground: '#d0d0d0',
      },
    });
    const fit = new window.FitAddon.FitAddon();
    jailTerm.loadAddon(fit);
    jailTerm.open(target);
    fit.fit();

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    jailSocket = new WebSocket(`${proto}//${location.host}/site-shell?site=${encodeURIComponent(name)}`);
    jailSocket.onopen = () => jailTerm.focus();
    jailSocket.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'data') jailTerm.write(msg.data);
      else if (msg.type === 'error') jailTerm.write('\r\n\x1b[31m' + (msg.message || 'Terjadi kesalahan') + '\x1b[0m\r\n');
      else if (msg.type === 'exit') jailTerm.write(`\r\n\x1b[33m[Sesi ditutup (kode ${msg.code})]\x1b[0m\r\n`);
    };
    jailTerm.onData((d) => {
      if (jailSocket && jailSocket.readyState === 1) jailSocket.send(JSON.stringify({ type: 'data', data: d }));
    });
    jailResizeHandler = () => { try { fit.fit(); } catch {} };
    window.addEventListener('resize', jailResizeHandler);
    jailSocket.onclose = () => { try { jailTerm.write('\r\n\x1b[31m[Koneksi terputus — tekan Reconnect]\x1b[0m\r\n'); } catch {} };
  }

  connect();
}

/* ============ DATABASE (MariaDB CRUD) ============ */
/* #/database     → koneksi & daftar database
   #/db/DB        → daftar tabel
   #/db/DB/TBL    → CRUD record */

const DB_ROW_LIMIT = 50;
const DB_NAME_RE = /^[a-zA-Z0-9_$][a-zA-Z0-9_$-]{0,63}$/;

async function renderDatabase(el, parts = []) {
  const [db, table] = parts;
  if (db && !DB_NAME_RE.test(db)) { location.hash = '#/database'; return; }
  if (table && !DB_NAME_RE.test(table)) { location.hash = `#/db/${encodeURIComponent(db)}`; return; }

  if (!db) return renderDbHome(el);
  if (!table) return renderDbTables(el, db);
  return renderDbRecords(el, db, table);
}

function dbCrumbs(crumbParts) {
  // crumbParts: array dari { label, hash } — item pertama selalu "Database"
  return `
    <div class="db-crumbs" style="margin-bottom:12px;font-size:13px;display:flex;gap:6px;flex-wrap:wrap">
      <a href="#/database" style="color:inherit;text-decoration:none;font-weight:600">Database</a>
      ${crumbParts.map((c) => `<span class="sep muted">/</span><a href="${c.hash ? esc(c.hash) : '#/database'}" ${c.hash ? 'class="mono" style="color:inherit;text-decoration:none"' : 'class="mono"'}>${esc(c.label)}</a>`).join('')}
    </div>`;
}

async function dbAction(url, method, body) {
  return api(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? '{}' : JSON.stringify(body) });
}

function dbRefresh(btn, fn) {
  btn.disabled = true;
  fn().finally(() => { btn.disabled = false; });
}

/* --- Level 1: koneksi & daftar database --- */
async function renderDbHome(el) {
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Memeriksa koneksi database...</div></div>`;
  let data;
  try { data = await api('/api/database'); }
  catch (e) { el.innerHTML = `<div class="card"><div class="empty" style="color:var(--danger)">${esc(e.message)}</div></div>`; return; }

  const cfg = data.config || null;
  const databases = cfg?.databases || [];
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">${SI.layers} Koneksi MariaDB</span>
        <button class="btn btn-sm" id="db-home-refresh">Refresh</button></div>
      <div class="card-body">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <span class="badge ${data.connected ? 'badge-success' : 'badge-danger'}">${data.connected ? 'terhubung' : 'belum terhubung'}</span>
          ${cfg ? `<span class="mono muted">${esc(cfg.username)}@${esc(cfg.host || 'default socket')}${databases.length ? ` / ${databases.length} database` : ''}</span>` : ''}
          ${data.connected && !databases.length && !data.admin ? '<span class="muted" style="font-size:12px">Belum ada database — klik <strong>+ Database Baru</strong>.</span>' : ''}
        </div>
        ${data.error ? `<p class="muted" style="font-size:12px;margin:8px 0 0;color:var(--danger)">${esc(data.error)}</p>` : ''}
      </div>
    </div>
    <div id="db-home-list" style="margin-top:12px"></div>
    ${data.admin ? `
      <div class="card" style="margin-top:12px">
        <div class="card-header"><span class="card-title">Konfigurasi Koneksi (Administrator)</span></div>
        <div class="card-body">
          <div class="field"><label>Host</label><input class="input" id="dbc-host" value="${esc(cfg?.host || '')}" placeholder="kosongkan = socket default"></div>
          <div class="field"><label>Username</label><input class="input" id="dbc-user" value="${esc(cfg?.username || '')}" placeholder="root"></div>
          <div class="field"><label>Password</label><input class="input" id="dbc-pass" type="password" autocomplete="new-password" placeholder="${cfg?.hasPassword ? 'kosongkan untuk mempertahankan password tersimpan' : 'kosongkan bila tidak ada password'}"></div>
          ${cfg?.hasPassword ? '<div class="field"><label class="checkline"><input type="checkbox" id="dbc-keep-pass" checked> Pertahankan password tersimpan jika kolom password kosong</label></div>' : ''}
          <div class="field"><label>Database</label><input class="input mono" id="dbc-db" value="${esc(cfg?.database || '')}" placeholder="nama_database"></div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-primary" id="dbc-save">Simpan &amp; Uji</button>
            ${cfg ? '<button class="btn btn-danger" id="dbc-clear">Hapus Konfigurasi</button>' : ''}
          </div>
          <p class="muted" style="font-size:12px;margin:8px 0 0">Kredensial disimpan di server. Koneksi akan diuji sebelum konfigurasi disimpan.</p>
        </div>
      </div>` : ''}`;

  if (data.connected) renderDbList($('#db-home-list'), !!data.admin, cfg);
  $('#db-home-refresh').addEventListener('click', () => dbRefresh($('#db-home-refresh'), () => renderDbHome(el)));
  if (!data.admin) return;
  $('#dbc-save').addEventListener('click', async () => {
    const btn = $('#dbc-save');
    btn.disabled = true;
    try {
      const result = await dbAction('/api/database/config', 'PUT', {
        host: $('#dbc-host').value.trim(),
        username: $('#dbc-user').value.trim(),
        password: $('#dbc-pass').value,
        database: $('#dbc-db').value.trim(),
        keepPassword: $('#dbc-keep-pass')?.checked === true,
      });
      if (!result.connected && result.error) toast(result.error, 'error');
      else toast('Konfigurasi database disimpan');
      renderDbHome(el);
    } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
  });
  if (cfg) {
    $('#dbc-clear').addEventListener('click', async () => {
      if (!confirm('Hapus konfigurasi koneksi database administrator?')) return;
      try {
        await dbAction('/api/database/config', 'DELETE');
        toast('Konfigurasi database dihapus');
        renderDbHome(el);
      } catch (e) { toast(e.message, 'error'); }
    });
  }
}

/* --- Level 2: daftar database --- */
async function renderDbList(el, isAdmin, cfg) {
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Memuat databases...</div></div>`;
  let data;
  try { data = await api('/api/database/databases'); }
  catch (e) { el.innerHTML = `<div class="card"><div class="empty" style="color:var(--danger)">${esc(e.message)}</div></div>`; return; }

  const owned = isAdmin ? new Set() : new Set(cfg?.databases || []);
  const canCreate = isAdmin || !!cfg;
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">Databases</span>
        <div style="display:flex;gap:8px">
          <input class="input" id="dbd-filter" placeholder="Cari database..." style="width:200px">
          ${canCreate ? '<button class="btn btn-sm btn-primary" id="dbd-new">+ Database Baru</button>' : ''}
        </div>
      </div>
      <div class="card-body borderless-rows" style="padding:0" id="dbd-body"></div>
    </div>`;

  function draw(filter = '') {
    const list = data.databases.filter((d) => d.name.toLowerCase().includes(filter.toLowerCase()));
    $('#dbd-body').innerHTML = list.length === 0 ? `<div class="empty">Tidak ada database yang dapat diakses</div>` :
      `<table>
        <thead><tr><th>Nama</th><th>Tipe</th><th style="width:250px">Aksi</th></tr></thead>
        <tbody>
          ${list.map((d) => `<tr>
            <td class="mono" style="font-weight:600">
              <a href="#/db/${encodeURIComponent(d.name)}" style="color:inherit;text-decoration:none">${esc(d.name)}</a>
              ${owned.has(d.name) ? ' <span class="badge">milik Anda</span>' : ''}
            </td>
            <td>${d.system ? '<span class="badge">system</span>' : '<span class="badge badge-success">user</span>'}</td>
            <td class="actions-cell">
              <a class="btn btn-sm btn-primary" href="#/db/${encodeURIComponent(d.name)}">Tabel</a>
              ${!d.system && (isAdmin || owned.has(d.name)) ? `<button class="btn btn-sm btn-danger" data-drop="${esc(d.name)}">Drop</button>` : ''}
            </td>
          </tr>`).join('')}
        </tbody>
      </table>`;
    $$('button[data-drop]', $('#dbd-body')).forEach((b) => b.addEventListener('click', async () => {
      const name = b.dataset.drop;
      if (!confirm(`Hapus database "${name}"? SEMUA tabel dan isinya hilang permanen.`)) return;
      try {
        await dbAction(`/api/database/databases/${encodeURIComponent(name)}`, 'DELETE');
        toast(`Database "${name}" dihapus`);
        renderDbHome($('#page-content'));
      } catch (e) { toast(e.message, 'error'); }
    }));
  }

  $('#dbd-filter').addEventListener('input', (e) => draw(e.target.value));
  if (canCreate) {
    $('#dbd-new').addEventListener('click', () => {
      const md = modal({
        title: 'Database Baru',
        body: `<div class="field"><label>Nama database</label><input class="input mono" id="db-nname" placeholder="cth: appku_db"></div>
          <p class="muted" style="font-size:12px">Charset: utf8mb4 / utf8mb4_unicode_ci. ${isAdmin ? '' : 'Database otomatis ditambahkan ke user Anda.'}</p>`,
        footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="db-nok">Buat</button>`,
      });
      $('#db-nname', md).focus();
      $('#db-nok', md).addEventListener('click', async () => {
        const name = $('#db-nname', md).value.trim();
        if (!DB_NAME_RE.test(name)) return toast('Nama tidak valid (huruf/angka/_/-/$)', 'error');
        try {
          await dbAction('/api/database/databases', 'POST', { name });
          closeModal();
          toast(`Database "${name}" dibuat`);
          renderDbHome($('#page-content'));
        } catch (e) { toast(e.message, 'error'); }
      });
    });
  }

  draw($('#dbd-filter')?.value || '');
}

/* --- Level 3: daftar tabel --- */
async function renderDbTables(el, db) {
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Memuat tabel...</div></div>`;
  let data;
  try { data = await api(`/api/database/databases/${encodeURIComponent(db)}/tables`); }
  catch (e) { el.innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`; return; }

  el.innerHTML = `
    ${dbCrumbs([{ label: db }])}
    <div class="card">
      <div class="card-header"><span class="card-title">Tabel — <span class="mono">${esc(db)}</span></span>
        <div style="display:flex;gap:8px">
          <input class="input" id="dbt-filter" placeholder="Cari tabel..." style="width:200px">
          <button class="btn btn-sm btn-primary" id="dbt-new">+ Tabel Baru</button>
        </div>
      </div>
      <div class="card-body borderless-rows" style="padding:0" id="dbt-body"></div>
    </div>`;

  function draw(filter = '') {
    const list = data.tables.filter((t) => t.name.toLowerCase().includes(filter.toLowerCase()));
    $('#dbt-body').innerHTML = list.length === 0 ? `<div class="empty">Tidak ada tabel${filter ? ' yang cocok' : ''}</div>` :
      `<table>
        <thead><tr><th>Tabel</th><th>Engine</th><th>± Baris</th><th style="width:300px">Aksi</th></tr></thead>
        <tbody>
          ${list.map((t) => `<tr>
            <td class="mono"><a href="#/db/${esc(db)}/${esc(t.name)}" style="color:inherit;text-decoration:none;font-weight:600">${esc(t.name)}</a></td>
            <td class="mono muted">${esc(t.engine || '-')}${t.type === 'VIEW' ? ' <span class="badge">view</span>' : ''}</td>
            <td class="mono muted">${t.approxRows === null || t.approxRows === undefined ? '—' : t.approxRows}</td>
            <td class="actions-cell">
              <a class="btn btn-sm btn-primary" href="#/db/${esc(db)}/${esc(t.name)}">Records</a>
              ${t.type !== 'VIEW' ? `
              <button class="btn btn-sm" data-trunc="${esc(t.name)}">Truncate</button>
              <button class="btn btn-sm btn-danger" data-dropt="${esc(t.name)}">Drop</button>` : ''}
            </td>
          </tr>`).join('')}
        </tbody>
      </table>`;
    $$('button[data-trunc]', $('#dbt-body')).forEach((b) => b.addEventListener('click', async () => {
      const name = b.dataset.trunc;
      if (!confirm(`TRUNCATE tabel "${name}"? Semua baris hilang permanen.`)) return;
      try {
        await dbAction(`/api/database/databases/${encodeURIComponent(db)}/tables/${encodeURIComponent(name)}/truncate`, 'POST');
        toast(`Tabel "${name}" dikosongkan`);
        renderDbTables(el, db);
      } catch (e) { toast(e.message, 'error'); }
    }));
    $$('button[data-dropt]', $('#dbt-body')).forEach((b) => b.addEventListener('click', async () => {
      const name = b.dataset.dropt;
      if (!confirm(`DROP tabel "${name}"? Permanen.`)) return;
      try {
        await dbAction(`/api/database/databases/${encodeURIComponent(db)}/tables/${encodeURIComponent(name)}`, 'DELETE');
        toast(`Tabel "${name}" dihapus`);
        data.tables = data.tables.filter((t) => t.name !== name);
        draw($('#dbt-filter')?.value || '');
      } catch (e) { toast(e.message, 'error'); }
    }));
  }

  $('#dbt-filter').addEventListener('input', (e) => draw(e.target.value));
  $('#dbt-new').addEventListener('click', () => {
    const md = modal({
      title: `Tabel Baru — ${esc(db)}`,
      wide: true,
      body: `
        <div class="field"><label>DDL (CREATE TABLE)</label>
          <textarea class="input mono" id="dbt-ddl" spellcheck="false" style="min-height:220px"></textarea></div>
        <p class="muted" style="font-size:12px">Satu statement <span class="mono">CREATE TABLE</span>, tanpa titik-koma di akhir.</p>`,
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="dbt-ok">Buat</button>`,
    });
    const ta = $('#dbt-ddl', md);
    ta.value = 'CREATE TABLE tabel_baru (\n  id INT AUTO_INCREMENT PRIMARY KEY,\n  nama VARCHAR(255) NOT NULL,\n  dibuat DATETIME DEFAULT CURRENT_TIMESTAMP\n)';
    ta.focus();
    $('#dbt-ok', md).addEventListener('click', async () => {
      try {
        await dbAction(`/api/database/databases/${encodeURIComponent(db)}/tables`, 'POST', { ddl: ta.value });
        closeModal();
        toast('Tabel dibuat');
        renderDbTables(el, db);
      } catch (e) { toast(e.message, 'error'); }
    });
  });

  draw($('#dbt-filter')?.value || '');
}

/* --- Level 4: CRUD record --- */
async function renderDbRecords(el, db, table) {
  const url = `/api/database/databases/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}`;
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Memuat record...</div></div>`;

  const d0 = await api(`${url}?limit=${DB_ROW_LIMIT}&offset=0`).catch((e) => ({ _err: e.message }));
  if (d0._err) { el.innerHTML = `<div class="card"><div class="empty">${esc(d0._err)}</div></div>`; return; }

  let data = d0;
  const offset = { value: 0 };
  const canEdit = () => data.pk.length > 0;

  el.innerHTML = `
    ${dbCrumbs([{ label: db, hash: `#/db/${encodeURIComponent(db)}` }, { label: table }])}
    <div class="card">
      <div class="card-header"><span class="card-title">Records — <span class="mono">${esc(table)}</span></span>
        <div style="display:flex;gap:8px;align-items:center">
          <span class="muted" id="dbr-total"></span>
          <button class="btn btn-sm" id="dbr-reload">Reload</button>
          <button class="btn btn-sm btn-primary" id="dbr-new">+ Baris Baru</button>
        </div>
      </div>
      <div class="card-body" id="dbr-note" style="padding:10px 18px 0"></div>
      <div class="card-body" id="dbr-pager" style="padding:10px 18px"></div>
      <div class="table-scroll borderless-rows" id="dbr-body"></div>
    </div>`;

  $('#dbr-note').innerHTML = canEdit()
    ? `<span class="muted" style="font-size:12px">PK: <span class="mono">${esc(data.pk.join(', '))}</span></span>`
    : `<div class="card-note" style="color:var(--danger);font-size:12px">Tabel tanpa primary key — hanya bisa dibaca (edit/hapus dinonaktifkan agar tidak salah target).</div>`;
  if (!canEdit()) $('#dbr-new').style.display = 'none';

  function wheresOf(row) {
    const where = {};
    data.pk.forEach((c) => { where[c] = row[c] === 'NULL' ? null : row[c]; });
    return where;
  }

  function cellText(v) {
    if (v === null || v === undefined) return '<span class="muted">NULL</span>';
    const s = String(v);
    if (s === '') return '<span class="muted">(kosong)</span>';
    const short = s.length > 120 ? s.slice(0, 117) + '…' : s;
    return `<span title="${esc(s.length > 60 ? s : '')}">${esc(short)}</span>`;
  }

  function drawPager() {
    const from = offset.value + 1;
    const to = offset.value + data.rows.length;
    $('#dbr-pager').innerHTML = `
      <div style="display:flex;gap:8px;align-items:center">
        <button class="btn btn-sm" id="pg-prev" ${offset.value === 0 ? 'disabled' : ''}>‹ Prev</button>
        <span class="muted mono">baris ${data.rows.length ? `${from}-${to}` : '0'} / ${data.total}</span>
        <button class="btn btn-sm" id="pg-next" ${to >= data.total ? 'disabled' : ''}>Next ›</button>
      </div>`;
    $('#pg-prev').addEventListener('click', () => { offset.value = Math.max(0, offset.value - DB_ROW_LIMIT); loadRows(); });
    $('#pg-next').addEventListener('click', () => { offset.value = offset.value + DB_ROW_LIMIT; loadRows(); });
    $('#dbr-total').textContent = `${data.total} baris`;
  }

  function drawRows() {
    drawPager();
    const cols = data.columns;
    const editable = canEdit();
    $('#dbr-body').innerHTML = data.rows.length === 0 ? `<div class="empty">Tidak ada baris</div>` :
      `<table>
        <thead><tr>
          ${cols.map((c) => `<th title="${esc(c.type)}${c.nullable ? ' · nullable' : ''}${c.extra ? ' · ' + esc(c.extra) : ''}">${esc(c.name)}${c.key === 'PRI' ? ' 🔑' : ''}</th>`).join('')}
          ${editable ? '<th style="width:160px">Aksi</th>' : ''}
        </tr></thead>
        <tbody>
          ${data.rows.map((row, idx) => `<tr data-idx="${idx}">
            ${cols.map((c) => `<td class="td-record mono" style="font-size:12px">${cellText(row[c.name])}</td>`).join('')}
            ${editable ? `<td class="actions-cell">
              <button class="btn btn-sm" data-edit="${idx}">Edit</button>
              <button class="btn btn-sm btn-danger" data-del="${idx}">Hapus</button>
            </td>` : ''}
          </tr>`).join('')}
        </tbody>
      </table>`;

    $$('button[data-edit]', $('#dbr-body')).forEach((b) => b.addEventListener('click', () => editRowModal(data.rows[+b.dataset.edit])));
    $$('button[data-del]', $('#dbr-body')).forEach((b) => b.addEventListener('click', async () => {
      const row = data.rows[+b.dataset.del];
      if (!confirm('Hapus baris ini? Permanen.')) return;
      try {
        await dbAction(`${url}/rows`, 'DELETE', { where: wheresOf(row) });
        toast('Baris dihapus');
        loadRows();
      } catch (e) { toast(e.message, 'error'); }
    }));
  }

  function fieldFor(col, value) {
    const isAuto = (col.extra || '').includes('auto_increment');
    const isBlob = /binary|blob/i.test(col.type);
    const v = value === null || value === undefined ? '' : String(value);
    let input;
    if (isBlob) {
      input = `<input class="input mono" id="fv-${esc(col.name)}" value="${esc(v.slice(0, 60))}" placeholder="(hex/base64 tidak didukung, kosongkan)" ${isAuto ? 'disabled' : ''}>`;
    } else if (/(text|enum|json)/i.test(col.type)) {
      input = `<textarea class="input mono" id="fv-${esc(col.name)}" spellcheck="false" style="min-height:70px">${esc(v)}</textarea>`;
    } else {
      input = `<input class="input mono" id="fv-${esc(col.name)}" value="${esc(v)}" ${isAuto ? 'disabled' : ''}>`;
    }
    return `
      <div class="field">
        <label>${esc(col.name)} <span class="muted" style="font-size:12px">(${esc(col.type)}${isAuto ? ' · auto' : col.nullable ? ' · boleh NULL' : ' · wajib'})</span></label>
        <div style="display:flex;gap:10px;align-items:center">
          ${input}
          ${col.nullable && !isAuto ? `<label class="checkline" style="white-space:nowrap"><input type="checkbox" id="fn-${esc(col.name)}"> <span class="muted" style="font-size:12px">NULL</span></label>` : ''}
        </div>
      </div>`;
  }

  function collectValues(columns, skipEmptyDefault) {
    const values = {};
    for (const col of columns) {
      if ((col.extra || '').includes('auto_increment')) continue;
      const nullBox = document.getElementById(`fn-${col.name}`);
      const input = document.getElementById(`fv-${col.name}`);
      if (!input) continue;
      if (nullBox && nullBox.checked) { values[col.name] = null; continue; }
      if (skipEmptyDefault && input.value === '' && col.dflt !== null && col.dflt !== undefined) continue; // pakai default DB
      values[col.name] = input.value;
    }
    return values;
  }

  function editRowModal(row) {
    const md = modal({
      title: `Edit Baris — ${esc(table)}`,
      wide: true,
      body: data.columns.map((c) => fieldFor(c, row[c.name] === 'NULL' ? null : row[c.name])).join(''),
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="dr-save">Simpan</button>`,
    });
    $('#dr-save', md).addEventListener('click', async () => {
      const values = collectValues(data.columns, false);
      try {
        await dbAction(`${url}/rows`, 'PUT', { where: wheresOf(row), values });
        closeModal();
        toast('Baris diperbarui');
        loadRows();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  function insertRowModal() {
    const md = modal({
      title: `Baris Baru — ${esc(table)}`,
      wide: true,
      body: data.columns.map((c) => fieldFor(c, c.dflt === 'NULL' ? null : c.dflt)).join(''),
      footer: `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="dr-insert">Tambah</button>`,
    });
    $('#dr-insert', md).addEventListener('click', async () => {
      const values = collectValues(data.columns, true);
      try {
        await dbAction(`${url}/rows`, 'POST', { values });
        closeModal();
        toast('Baris ditambahkan');
        offset.value = 0;
        loadRows();
      } catch (e) { toast(e.message, 'error'); }
    });
  }

  async function loadRows() {
    $('#dbr-body').innerHTML = `<div class="empty"><span class="spinner"></span></div>`;
    const d = await api(`${url}?limit=${DB_ROW_LIMIT}&offset=${offset.value}`).catch((e) => ({ _err: e.message }));
    if (d._err) { $('#dbr-body').innerHTML = `<div class="empty">${esc(d._err)}</div>`; return; }
    data.rows = d.rows;
    data.total = d.total;
    data.columns = d.columns;
    data.pk = d.pk;
    drawRows();
  }

  $('#dbr-reload').addEventListener('click', () => { offset.value = 0; loadRows(); });
  $('#dbr-new').addEventListener('click', insertRowModal);

  loadRows();
}

async function renderPhpMyAdmin(el) {
  el.innerHTML = `<div class="card"><div class="empty"><span class="spinner"></span>&nbsp; Menghubungkan ke database...</div></div>`;
  let connection;
  try {
    connection = await api('/api/database');
  } catch (e) {
    el.innerHTML = `<div class="card"><div class="empty" style="color:var(--danger)">${esc(e.message)}</div></div>`;
    return;
  }

  if (!connection.connected) {
    el.innerHTML = `<div class="card"><div class="card-body">
      <div class="badge badge-danger">Database belum terhubung</div>
      <p class="muted">${esc(connection.error || 'Periksa konfigurasi dan layanan MariaDB.')}</p>
      <a class="btn btn-primary" href="#database">Buka pengaturan database</a>
    </div></div>`;
    return;
  }

  let databaseData;
  try {
    databaseData = await api('/api/database/databases');
  } catch (e) {
    el.innerHTML = `<div class="card"><div class="empty" style="color:var(--danger)">${esc(e.message)}</div></div>`;
    return;
  }

  const databases = databaseData.databases.filter((item) => DB_NAME_RE.test(item.name));
  if (!databases.length) {
    el.innerHTML = `<div class="card"><div class="card-body">
      <p class="muted">Belum ada database yang dapat diakses.</p>
      <a class="btn btn-primary" href="#database">Kelola database</a>
    </div></div>`;
    return;
  }

  const options = databases.map((item) =>
    `<option value="${esc(item.name)}">${esc(item.name)}${item.system ? ' (system)' : ''}</option>`
  ).join('');
  el.innerHTML = `
    <div class="card">
      <div class="card-header"><span class="card-title">CubeSH Database Manager</span>
        <span class="badge badge-success">terhubung</span>
      </div>
      <div class="card-body">
        <div style="display:flex;gap:8px;align-items:end;flex-wrap:wrap">
          <div class="field" style="min-width:220px;flex:1;margin:0">
            <label for="pma-database">Database</label>
            <select class="input mono" id="pma-database">${options}</select>
          </div>
          <a class="btn" id="pma-browse" href="#/db/${encodeURIComponent(databases[0].name)}">Jelajahi tabel</a>
        </div>
        <div class="field" style="margin-top:16px">
          <label for="pma-sql">SQL query <span class="muted">(Ctrl + Enter untuk menjalankan)</span></label>
          <textarea class="input mono" id="pma-sql" spellcheck="false" style="min-height:180px">SHOW TABLES;</textarea>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn btn-primary" id="pma-run">Jalankan query</button>
          <button class="btn" id="pma-clear">Bersihkan hasil</button>
          <span class="muted" style="font-size:12px">Satu statement per eksekusi. Hasil dibatasi 200 baris.</span>
        </div>
      </div>
    </div>
    <div class="card" style="margin-top:12px">
      <div class="card-header"><span class="card-title">Hasil</span></div>
      <div class="card-body" id="pma-result"><div class="empty">Jalankan query untuk melihat hasil.</div></div>
    </div>`;

  const select = $('#pma-database', el);
  const sql = $('#pma-sql', el);
  const browse = $('#pma-browse', el);
  const run = $('#pma-run', el);
  const result = $('#pma-result', el);

  select.addEventListener('change', () => {
    const name = select.value;
    browse.href = `#/db/${encodeURIComponent(name)}`;
    sql.value = 'SHOW TABLES;';
  });
  $('#pma-clear', el).addEventListener('click', () => {
    result.innerHTML = '<div class="empty">Hasil dibersihkan.</div>';
  });

  async function executeQuery() {
    const db = select.value;
    const statement = sql.value.trim();
    if (!statement) return toast('Query SQL wajib diisi', 'error');
    run.disabled = true;
    run.textContent = 'Menjalankan...';
    result.innerHTML = '<div class="empty"><span class="spinner"></span>&nbsp; Query sedang dijalankan...</div>';
    try {
      const data = await dbAction(`/api/database/databases/${encodeURIComponent(db)}/query`, 'POST', { sql: statement });
      const columns = data.columns || [];
      const rows = data.rows || [];
      result.innerHTML = `
        <p class="muted" style="margin:0 0 10px">${esc(data.message || 'Query berhasil')}${data.truncated ? ' — hasil dipotong menjadi 200 baris' : ''}</p>
        ${columns.length ? `<div class="table-scroll"><table>
          <thead><tr>${columns.map((column) => `<th class="mono">${esc(column)}</th>`).join('')}</tr></thead>
          <tbody>${rows.map((row) => `<tr>${columns.map((_, index) => {
            const value = row[index];
            return `<td class="mono">${value === null ? '<span class="muted">NULL</span>' : esc(value)}</td>`;
          }).join('')}</tr>`).join('')}</tbody>
        </table></div>` : ''}`;
    } catch (e) {
      result.innerHTML = `<div class="empty" style="color:var(--danger)">${esc(e.message)}</div>`;
    } finally {
      run.disabled = false;
      run.textContent = 'Jalankan query';
    }
  }

  run.addEventListener('click', executeQuery);
  sql.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      executeQuery();
    }
  });
}

/* ============ ROUTER ============ */
const ROUTES = {
  dashboard: { title: 'Dashboard', eyebrow: 'Utama', render: renderDashboard },
  files: { title: 'File Manager', eyebrow: 'Utama', render: renderFiles },
  services: { title: 'Layanan', eyebrow: 'Server', render: renderServices },
  sites: { title: 'Daftar Situs', eyebrow: 'Server', render: renderSites },
  database: { title: 'Database', eyebrow: 'Server', render: renderDashboard }, /* di-handle custom di navigate() */
  phpmyadmin: { title: 'Database Manager', eyebrow: 'Server', render: renderPhpMyAdmin },
  terminal: { title: 'Terminal', eyebrow: 'Server', render: renderTerminal },
  account: { title: 'Akun Saya', eyebrow: 'Akun', render: renderAccount },
  akun: { title: 'Manajemen Akun', eyebrow: 'Akun', render: renderManageAccounts },
};

const PAGE_SUBTITLES = {
  dashboard: 'Ringkasan sistem dan aktivitas server',
  files: 'Kelola file dan direktori server',
  services: 'Pantau dan kendalikan layanan sistem',
  sites: 'Kelola situs dan konfigurasi web',
  database: 'Kelola database dan tabel',
  phpmyadmin: 'Jelajahi database dan jalankan query SQL',
  terminal: 'Akses terminal server secara langsung',
  account: 'Kelola profil dan preferensi akun',
  akun: 'Kelola akun pengguna Linux',
};

function setTopbar(title, page) {
  $('#page-title').textContent = title;
  const sub = $('#page-subtitle');
  if (sub) {
    const text = PAGE_SUBTITLES[page] || (page === 'site' ? 'Detail konfigurasi dan pengelolaan situs' : page === 'db' ? 'Kelola data dan struktur database' : 'CubeSH Server Panel');
    sub.textContent = text;
  }
}

const SIDEBAR_ICONS = {
  visible: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path d="m15 9-3 3 3 3"/></svg>`,
  hidden: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path d="m13 9 3 3-3 3"/></svg>`,
};

const sidebarMobile = () => window.matchMedia('(max-width: 900px)').matches;

function sidebarVisible() {
  return sidebarMobile()
    ? document.body.classList.contains('sidebar-open')
    : !document.body.classList.contains('sidebar-collapsed');
}

function updateMenuButton() {
  const btn = $('#menu-btn');
  if (!btn) return;
  const visible = sidebarVisible();
  btn.innerHTML = visible ? SIDEBAR_ICONS.visible : SIDEBAR_ICONS.hidden;
  btn.setAttribute('aria-expanded', String(visible));
  btn.setAttribute('aria-label', visible ? 'Sembunyikan sidebar' : 'Tampilkan sidebar');
}

function setSidebar(visible) {
  if (sidebarMobile()) document.body.classList.toggle('sidebar-open', visible);
  else document.body.classList.toggle('sidebar-collapsed', !visible);
  updateMenuButton();
}

function closeSidebar() {
  if (sidebarMobile()) document.body.classList.remove('sidebar-open');
  updateMenuButton();
}

function initSidebarControls() {
  updateMenuButton();
  $('#menu-btn')?.addEventListener('click', () => {
    const btn = $('#menu-btn');
    setSidebar(!sidebarVisible());
    btn?.classList.remove('toggling');
    void btn?.offsetWidth;
    btn?.classList.add('toggling');
    setTimeout(() => btn?.classList.remove('toggling'), 240);
  });
  $('#sidebar-backdrop')?.addEventListener('click', closeSidebar);
  let wasMobile = sidebarMobile();
  window.addEventListener('resize', () => {
    const mobile = sidebarMobile();
    if (mobile && !wasMobile) document.body.classList.remove('sidebar-open');
    if (mobile !== wasMobile) { wasMobile = mobile; updateMenuButton(); }
  });
}

function denyPage(title) {
  stopDashboardRefresh();
  terminalCleanup('');
  setTopbar(title, 'deny');
  $$('.nav-item').forEach((a) => a.classList.remove('active'));
  $('#page-content').innerHTML = `<div class="card"><div class="empty">Anda tidak memiliki izin untuk mengakses ${esc(title)}.</div></div>`;
}

function navigate() {
  const hash = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const parts = hash.split('/').filter(Boolean);
  let page = parts[0] || 'dashboard';
  closeModal();
  closeSidebar();

  const perms = ME ? (ME.permissions || []) : [];
  $$('.nav-item').forEach((a) => {
    const perm = a.dataset.perm;
    a.style.display = (perm && !perms.includes(perm)) ? 'none' : '';
  });
  $$('.nav-group').forEach((g) => {
    const hasVisible = $$('.nav-item', g).some((a) => a.style.display !== 'none');
    g.style.display = hasVisible ? '' : 'none';
  });
  if (page === 'dashboard' && !perms.includes('dashboard')) {
    const allowed = $$('.nav-item').find((a) => a.dataset.perm && perms.includes(a.dataset.perm));
    if (allowed) page = allowed.dataset.page;
  }

  if (page === 'site' && parts[1]) {
    if (!perms.includes('sites')) return denyPage('Daftar Situs');
    const name = decodeURIComponent(parts[1]);
    const tab = parts[2] || 'overview';
    terminalCleanup('site-shell');
    setTopbar(name, 'site');
    $$('.nav-item').forEach((a) => a.classList.toggle('active', a.dataset.page === 'sites'));
    renderSiteDetail($('#page-content'), name, tab);
    return;
  }

  if (page === 'db' || (page === 'database' && parts.length > 1)) {
    // #/database | #/database/DB | #/db/DB/TBL
    if (!perms.includes('database')) return denyPage('Database');
    const sub = parts.slice(1).map(decodeURIComponent);
    setTopbar(sub[0] ? decodeURIComponent(sub[0]) : 'Database', sub.length ? 'db' : 'database');
    $$('.nav-item').forEach((a) => a.classList.toggle('active', a.dataset.page === 'database'));
    renderDatabase($('#page-content'), sub);
    return;
  }

  if (!ROUTES[page]) page = 'dashboard';
  terminalCleanup(page);
  const route = ROUTES[page];
  const navItem = $$('.nav-item').find((a) => a.dataset.page === page);
  if (navItem && navItem.dataset.perm && !perms.includes(navItem.dataset.perm)) {
    return denyPage(route.title);
  }
  setTopbar(route.title, page);
  $$('.nav-item').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  stopDashboardRefresh();
  if (page === 'dashboard') {
    route.render($('#page-content'));
    startDashboardRefresh($('#page-content'));
  } else if (page === 'database') {
    renderDatabase($('#page-content'), []);
  } else {
    route.render($('#page-content'));
  }
}
function updateAccountUI() {
  if (!ME) return;
  const displayName = ME.fullName || ME.username;
  const hostLabel = ME.username + (ME.hostname ? ` · ${ME.hostname}` : '');
  $('#account-name').textContent = displayName;
  $('#account-host').textContent = hostLabel;
  $('#account-avatar').textContent = getInitials(displayName);
  const topbarHost = $('#topbar-host');
  if (topbarHost) topbarHost.textContent = ME.hostname || ME.username || '';
  const topbarHostWrap = $('#topbar-host-wrap');
  if (topbarHostWrap) {
    topbarHostWrap.title = hostLabel;
    topbarHostWrap.style.display = ME.hostname || ME.username ? '' : 'none';
  }
  applyTheme(localStorage.getItem('np-theme') || 'light');
  $('#btn-logout').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    location.href = '/login';
  });
}

async function boot() {
  try {
    const res = await api('/api/auth/me');
    ME = res.user;
    ME.hostname = location.hostname;
  } catch {
    return; // api() sudah redirect ke /login saat 401
  }
  initSidebarControls();
  updateAccountUI();
  const cloudParam = new URLSearchParams(location.search).get('cloud');
  if (cloudParam) {
    toast(`Cloud ${cloudParam} berhasil terhubung`);
    history.replaceState(null, '', location.pathname + location.hash);
  }
  window.addEventListener('hashchange', () => { navigate(); });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal();
      closeSidebar();
    }
  });
  navigate();
}

boot();
