'use strict';

/**
 * Electron / Steamworks Desktop Entrypoint for《零号栈桥 / CAUSEWAY ZERO》
 * Optional Steamworks.js auto-initialization (falls back cleanly when run without Steam client).
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');

let steamClient = null;
try {
  const steamworks = require('steamworks.js');
  steamClient = steamworks.init(480); // Replace 480 with your official Steam AppID on Steamworks
} catch (_) {
  steamClient = null;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 840,
    minWidth: 1024,
    minHeight: 620,
    backgroundColor: '#06090f',
    autoHideMenuBar: true,
    title: '零号栈桥 · CAUSEWAY ZERO',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, 'index.html'));
  return win;
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

module.exports = { steamClient };
