const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apnaPlatform', 'windows');

contextBridge.exposeInMainWorld('apnaNativeDb', {
  driver: 'sqlite',
  init: (schemaSql) => ipcRenderer.invoke('db:init', schemaSql),
  getMeta: (key, fallback) => ipcRenderer.invoke('db:getMeta', key, fallback),
  setMeta: (key, value) => ipcRenderer.invoke('db:setMeta', key, value),
  deleteMeta: (key) => ipcRenderer.invoke('db:deleteMeta', key),
  get: (storeName, key) => ipcRenderer.invoke('db:get', storeName, key),
  getAll: (storeName, workspaceId) => ipcRenderer.invoke('db:getAll', storeName, workspaceId),
  put: (storeName, record) => ipcRenderer.invoke('db:put', storeName, record),
  putMany: (storeName, records) => ipcRenderer.invoke('db:putMany', storeName, records),
  remove: (storeName, key) => ipcRenderer.invoke('db:remove', storeName, key),
  getDbFilePath: () => ipcRenderer.invoke('db:getDbFilePath'),
  saveManualBackup: () => ipcRenderer.invoke('db:saveManualBackup'),
  readRawBytes: () => ipcRenderer.invoke('db:readRawBytes'),
  openBackupFolder: () => ipcRenderer.invoke('db:openBackupFolder'),
});
