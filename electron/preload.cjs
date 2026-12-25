const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('gcDesktop', {
  isDesktop: true,
  platform: process.platform,
  getZoomFactor: () => webFrame.getZoomFactor(),
  setZoomFactor: (factor) => {
    const clamped = Math.max(0.75, Math.min(1.5, Math.round((Number(factor) || 1) * 100) / 100));
    webFrame.setZoomFactor(clamped);
    return clamped;
  },
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  onMaximizedChange: (cb) => {
    const listener = (_ev, val) => cb(Boolean(val));
    ipcRenderer.on('window:maximized-changed', listener);
    return () => ipcRenderer.removeListener('window:maximized-changed', listener);
  },
  getMeta: () => ipcRenderer.invoke('app:getMeta'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  selectFirmwareDir: (defaultPath) => ipcRenderer.invoke('firmware:selectDir', defaultPath),
  inspectFirmwareDir: (dirPath) => ipcRenderer.invoke('firmware:inspectDir', dirPath),
  writeFirmwareHeader: (dirPath, content) =>
    ipcRenderer.invoke('firmware:writeHeader', { dirPath, content }),
  runFirmwareTask: (payload) => ipcRenderer.invoke('firmware:runTask', payload),
  cancelFirmwareTask: () => ipcRenderer.invoke('firmware:cancelTask'),
  onFirmwareLog: (cb) => {
    const listener = (_ev, entry) => cb(entry);
    ipcRenderer.on('firmware:log', listener);
    return () => ipcRenderer.removeListener('firmware:log', listener);
  },
});
