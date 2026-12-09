'use strict';

const { app, BrowserWindow, ipcMain, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
}

let mainWindow = null;

const dataFilePath = () => path.join(app.getPath('userData'), 'sets.json');
const seedFilePath = () => path.join(__dirname, 'data', 'sets.json');

function writeData(data) {
  const file = dataFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function loadData() {
  const file = dataFilePath();
  if (fs.existsSync(file)) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      console.error('sets.json ist beschädigt, Sicherung wird angelegt:', err);
      try {
        fs.copyFileSync(file, file + '.defekt-' + Date.now());
      } catch (copyErr) {
        console.error('Sicherung fehlgeschlagen:', copyErr);
      }
    }
  }
  try {
    const seed = JSON.parse(fs.readFileSync(seedFilePath(), 'utf8'));
    writeData(seed);
    return seed;
  } catch (err) {
    console.error('Beispieldaten konnten nicht geladen werden:', err);
    return { version: 1, sets: [] };
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#f6f7fb',
    title: 'VokabelTrainer',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  if (app.isPackaged) {
    Menu.setApplicationMenu(null);
  }

  ipcMain.handle('store:load', () => loadData());

  ipcMain.handle('store:save', (_event, data) => {
    if (!data || typeof data !== 'object' || !Array.isArray(data.sets)) {
      throw new Error('Ungültiges Datenformat.');
    }
    writeData(data);
    return true;
  });

  ipcMain.handle('store:path', () => dataFilePath());

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});