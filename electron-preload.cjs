'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('steamworks', {
  isAvailable: () => ipcRenderer.sendSync('cz:steam-status'),
  activateAchievement: id => ipcRenderer.invoke('cz:achievement', id),
});
contextBridge.exposeInMainWorld('czDesktop', {
  readSlot: slot => ipcRenderer.sendSync('cz:read-slot', slot),
  writeSlot: (slot, raw) => ipcRenderer.sendSync('cz:write-slot', slot, raw),
  quit: () => ipcRenderer.invoke('cz:quit'),
});
