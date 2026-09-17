const { app, BrowserWindow, shell, session } = require('electron');
const path = require('node:path');

const POS_URL = process.env.POS_URL || 'https://web-production-40a101.up.railway.app/';

function crearVentana() {
  const ventana = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0e14',
    title: 'POS Virtual',
    icon: path.join(__dirname, '..', 'static', 'icon.svg'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  ventana.setMenuBarVisibility(false);
  ventana.loadURL(POS_URL);

  ventana.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });

  crearVentana();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) crearVentana();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
