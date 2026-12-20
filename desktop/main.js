'use strict';

/* Muhabbet masaüstü kabuğu: siteyi kendi penceresinde açar. */

const { app, BrowserWindow, shell, session } = require('electron');

const APP_URL = 'https://muhabbet-chat.onrender.com';

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 380,
    minHeight: 560,
    title: 'Muhabbet',
    autoHideMenuBar: true,
    backgroundColor: '#f2f4fb',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadURL(APP_URL);

  // Dış bağlantılar sistem tarayıcısında açılsın.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://muhabbet-chat.onrender.com')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => { win = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    // Bildirim ve mikrofon gibi izinler sayfadan istenince sorulsun.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      if (permission === 'notifications' || permission === 'clipboard-read' || permission === 'media' || permission === 'mediaKeySystem') return callback(true);
      return callback(false);
    });
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
      return permission === 'media' || permission === 'notifications' || permission === 'clipboard-read';
    });

    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
