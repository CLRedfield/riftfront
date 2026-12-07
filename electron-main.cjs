'use strict';
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

let steamClient = null;
let mainWindow = null;
const indexPath = path.join(__dirname, 'index.html');
const indexUrl = pathToFileURL(indexPath).href;
const saveDir = () => path.join(app.getPath('appData'), 'CausewayZero', 'saves');
const maxSaveBytes = 4 * 1024 * 1024;
function slotPath(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 2) throw new Error('Invalid slot');
  return path.join(saveDir(), 'causeway_zero_slot_' + slot + '.json');
}
function validSave(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > maxSaveBytes) return false;
  try { const s = JSON.parse(raw); return s && s.version === 2 && Number.isFinite(s.updatedAt) && s.settings && s.meta; } catch { return false; }
}
function readSave(slot) {
  try { const raw = fs.readFileSync(slotPath(slot), 'utf8'); return validSave(raw) ? raw : null; } catch { return null; }
}
function writeSave(slot, raw) {
  if (!validSave(raw)) return false;
  const dest = slotPath(slot);
  const existing = readSave(slot);
  if (existing && JSON.parse(existing).updatedAt > JSON.parse(raw).updatedAt) return false;
  fs.mkdirSync(saveDir(), { recursive: true });
  const temp = dest + '.tmp';
  fs.writeFileSync(temp, raw, 'utf8');
  fs.renameSync(temp, dest);
  return true;
}
function trusted(event) {
  return mainWindow && event.sender === mainWindow.webContents && event.senderFrame?.url === indexUrl;
}
const achievementIds = new Set([
  'ach_first_blood','ach_outpost_breaker','ach_decoy_master','ach_ghost_hound','ach_dual_chip',
  'ach_slim_deck','ach_act1_clear','ach_act2_clear','ach_act3_clear','ach_aegis_win','ach_chalk_win',
  'ach_helios_win','ach_veil_win','ach_flawless_core','ach_overdrive_win','ach_risk_5','ach_risk_10','ach_risk_15'
]);
function initSteam() {
  try {
    // Do not ship Spacewar (480) as the production AppID. Steam sets SteamAppId on launch.
    const value = process.env.SteamAppId || process.env.SteamGameId || process.env.CZ_STEAM_APP_ID;
    if (!value || !/^\d+$/.test(value)) return;
    const appId = Number(value);
    if (!Number.isSafeInteger(appId) || appId < 1 || (app.isPackaged && appId === 480)) return;
    steamClient = require('steamworks.js').init(appId);
    try { require('steamworks.js').electronEnableSteamOverlay(); } catch (err) { console.warn('Steam overlay unavailable:', err.message); }
  } catch (err) { console.warn('Steam unavailable:', err.message); steamClient = null; }
}
function registerIPC() {
  ipcMain.on('cz:steam-status', (event) => { event.returnValue = Boolean(trusted(event) && steamClient); });
  ipcMain.on('cz:read-slot', (event, slot) => { event.returnValue = trusted(event) ? readSave(slot) : null; });
  ipcMain.on('cz:write-slot', (event, slot, raw) => {
    try { event.returnValue = Boolean(trusted(event) && writeSave(slot, raw)); }
    catch (err) { console.warn('Save backup failed:', err.message); event.returnValue = false; }
  });
  ipcMain.handle('cz:achievement', (event, id) => {
    if (!trusted(event) || !achievementIds.has(id) || !steamClient) return false;
    try { return Boolean(steamClient.achievement.activate(id)); }
    catch (err) { console.warn('Steam achievement failed:', err.message); return false; }
  });
  ipcMain.handle('cz:quit', (event) => { if (trusted(event)) app.quit(); });
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 620,
    backgroundColor: '#10161d', autoHideMenuBar: true,
    title: '零号栈桥 · CAUSEWAY ZERO',
    webPreferences: {
      preload: path.join(__dirname, 'electron-preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => { if (url !== indexUrl) event.preventDefault(); });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') console.error('Renderer exited:', details.reason);
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadFile(indexPath).catch(err => dialog.showErrorBox('Causeway Zero', 'Unable to launch: ' + err.message));
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
  app.whenReady().then(() => {
    initSteam();
    registerIPC();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
