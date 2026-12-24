const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { SqliteStore } = require('../electron/sqliteStore');

const PORT = 47821;
const DIST_DIR = path.join(__dirname, '..', 'dist');
const APP_DATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const DB_PATH = path.join(APP_DATA, 'ApnaBusinessManager', 'apna-school.sqlite');
const BACKUP_DIR = path.join(os.homedir(), 'Documents', 'ApnaBusinessManager_Backups');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const store = new SqliteStore(DB_PATH, BACKUP_DIR);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function findBrowser() {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

const BRIDGE_SCRIPT = `
<script>
(function () {
  async function rpc(action, args) {
    const res = await fetch('/__localdb/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args || {}),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Local DB error');
    return json.result;
  }
  window.apnaPlatform = 'windows';
  window.apnaNativeDb = {
    driver: 'sqlite',
    init: (schemaSql) => rpc('init', { schemaSql }),
    getMeta: (key, fallback) => rpc('getMeta', { key, fallback }),
    setMeta: (key, value) => rpc('setMeta', { key, value }),
    deleteMeta: (key) => rpc('deleteMeta', { key }),
    get: (storeName, key) => rpc('get', { storeName, key }),
    getAll: (storeName, workspaceId) => rpc('getAll', { storeName, workspaceId }),
    put: (storeName, record) => rpc('put', { storeName, record }),
    putMany: (storeName, records) => rpc('putMany', { storeName, records }),
    remove: (storeName, key) => rpc('remove', { storeName, key }),
    getDbFilePath: () => rpc('getDbFilePath', {}),
    saveManualBackup: () => rpc('saveManualBackup', {}),
    openBackupFolder: () => rpc('openBackupFolder', {}),
    readRawBytes: async () => {
      const res = await fetch('/__localdb/raw', { method: 'GET' });
      const buf = await res.arrayBuffer();
      return Array.from(new Uint8Array(buf));
    },
  };
})();
</script>
`;

async function handleRpc(action, body) {
  switch (action) {
    case 'init': return store.init(body.schemaSql);
    case 'getMeta': return store.getMeta(body.key, body.fallback ?? null);
    case 'setMeta': return store.setMeta(body.key, body.value);
    case 'deleteMeta': return store.deleteMeta(body.key);
    case 'get': return store.get(body.storeName, body.key);
    case 'getAll': return store.getAll(body.storeName, body.workspaceId ?? null);
    case 'put': return store.put(body.storeName, body.record);
    case 'putMany': return store.putMany(body.storeName, body.records);
    case 'remove': return store.remove(body.storeName, body.key);
    case 'getDbFilePath': return store.dbFilePath;
    case 'saveManualBackup': return store.saveManualBackup();
    case 'openBackupFolder':
      spawn('explorer.exe', [BACKUP_DIR], { detached: true, stdio: 'ignore' }).unref();
      return true;
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/__localdb/raw' && req.method === 'GET') {
    try {
      const bytes = store.readRawBytes();
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(bytes);
    } catch (e) {
      sendJson(res, 500, { error: e.message });
    }
    return;
  }

  if (urlPath.startsWith('/__localdb/') && req.method === 'POST') {
    const action = urlPath.slice('/__localdb/'.length);
    try {
      const body = await readBody(req);
      const result = await handleRpc(action, body);
      sendJson(res, 200, { result: result ?? null });
    } catch (e) {
      sendJson(res, 500, { error: e.message });
    }
    return;
  }

  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.join(DIST_DIR, rel);
  if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });

  if (rel === 'index.html') {
    const html = fs.readFileSync(fullPath, 'utf8').replace('</head>', `${BRIDGE_SCRIPT}</head>`);
    res.end(html);
  } else {
    fs.createReadStream(fullPath).pipe(res);
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    // App server already running; just open the desktop window
    launchWindow();
    process.exit(0);
  }
  console.error(err);
  process.exit(1);
});

function launchWindow() {
  const url = `http://127.0.0.1:${PORT}/`;
  const browser = findBrowser();
  if (browser) {
    const profileDir = path.join(APP_DATA, 'ApnaBusinessManager', 'window-profile');
    const child = spawn(browser, [`--app=${url}`, `--user-data-dir=${profileDir}`, '--window-size=1180,780'], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } else {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Apna Business Manager Desktop running on http://127.0.0.1:${PORT}`);
  console.log(`SQLite Hard-Disk Database: ${DB_PATH}`);
  console.log(`Daily Backups Folder: ${BACKUP_DIR}`);
  if (process.env.APNA_NO_WINDOW !== '1') {
    launchWindow();
  }
});
