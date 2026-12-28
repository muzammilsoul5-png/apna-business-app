const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const { SqliteStore } = require('./sqliteStore');

const isDev = !app.isPackaged && process.env.APNA_DEV === '1';
let store = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: 'Apna Business Manager — Offline School & Business App',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    // Allow blank print windows (Thermal Receipts & Fee Challans) natively inside Electron
    if (!url || url === 'about:blank') {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function registerIpc() {
  ipcMain.handle('db:init', (_e, schemaSql) => store.init(schemaSql));
  ipcMain.handle('db:getMeta', (_e, key, fallback) => store.getMeta(key, fallback));
  ipcMain.handle('db:setMeta', (_e, key, value) => store.setMeta(key, value));
  ipcMain.handle('db:deleteMeta', (_e, key) => store.deleteMeta(key));
  ipcMain.handle('db:get', (_e, table, key) => store.get(table, key));
  ipcMain.handle('db:getAll', (_e, table, workspaceId) => store.getAll(table, workspaceId));
  ipcMain.handle('db:put', (_e, table, record) => store.put(table, record));
  ipcMain.handle('db:putMany', (_e, table, records) => store.putMany(table, records));
  ipcMain.handle('db:remove', (_e, table, key) => store.remove(table, key));
  ipcMain.handle('db:getDbFilePath', () => store.dbFilePath);
  ipcMain.handle('db:saveManualBackup', () => store.saveManualBackup());
  ipcMain.handle('db:readRawBytes', () => store.readRawBytes());
  ipcMain.handle('db:openBackupFolder', () => shell.openPath(store.backupDir));
}

app.whenReady().then(() => {
  const dbPath = path.join(app.getPath('userData'), 'apna-school.sqlite');
  const backupDir = path.join(app.getPath('documents'), 'ApnaBusinessManager_Backups');
  store = new SqliteStore(dbPath, backupDir);
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
