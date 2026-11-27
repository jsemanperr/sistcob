const { app, BrowserWindow, shell, session } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const PUERTO_LOCAL = Number(process.env.POS_PUERTO || 8731);
let servidorLocal = null;
let ventanaPrincipal = null;

function leerConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  } catch {
    return {};
  }
}

function buscarPython(config) {
  const candidatos = [
    config.python,
    process.env.POS_PYTHON,
    path.join(RAIZ, '.venv', 'Scripts', 'python.exe'),
    path.join(RAIZ, '.venv', 'bin', 'python'),
  ].filter(Boolean);
  return candidatos.find((ruta) => {
    try { return fs.existsSync(ruta); } catch { return false; }
  }) || null;
}

function iniciarServidorLocal(python) {
  servidorLocal = spawn(
    python,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(PUERTO_LOCAL)],
    { cwd: RAIZ, stdio: 'ignore', windowsHide: true },
  );
  servidorLocal.on('exit', () => { servidorLocal = null; });
}

function esperarServidor(url, intentos = 60) {
  return new Promise((resolver, rechazar) => {
    const probar = (restantes) => {
      const peticion = http.get(`${url}api/salud`, (respuesta) => {
        respuesta.resume();
        if (respuesta.statusCode === 200) return resolver();
        reintentar(restantes);
      });
      peticion.on('error', () => reintentar(restantes));
      peticion.setTimeout(2000, () => { peticion.destroy(); });
    };
    const reintentar = (restantes) => {
      if (restantes <= 0) return rechazar(new Error('El servidor local no respondió'));
      setTimeout(() => probar(restantes - 1), 500);
    };
    probar(intentos);
  });
}

function pantalla(titulo, detalle) {
  const html = `<!doctype html><html lang="es"><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;height:100vh;background:#0b0e14;color:#dce6f2;font-family:'Segoe UI',Arial,sans-serif;text-align:center">
    <div><div style="font-size:52px;margin-bottom:14px">🛒</div><h1 style="margin:0 0 8px;font-size:22px">${titulo}</h1><p style="margin:0;color:#8fa0b3;max-width:420px">${detalle}</p></div></body></html>`;
  ventanaPrincipal.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function crearVentana() {
  ventanaPrincipal = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0e14',
    title: 'Súper Central',
    icon: path.join(RAIZ, 'static', 'icon.svg'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  ventanaPrincipal.setMenuBarVisibility(false);
  ventanaPrincipal.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  ventanaPrincipal.on('closed', () => { ventanaPrincipal = null; });
}

async function arrancar() {
  const config = leerConfig();
  crearVentana();

  // 1) URL explícita (instancia en la nube o servidor ya corriendo).
  const urlRemota = process.env.POS_URL || config.url;
  if (urlRemota) {
    ventanaPrincipal.loadURL(urlRemota);
    return;
  }

  // 2) Servidor local: lo arranca esta misma aplicación.
  const urlLocal = `http://127.0.0.1:${PUERTO_LOCAL}/`;
  pantalla('Abriendo el supermercado…', 'Iniciando cajas, inventario y tienda en esta computadora.');
  const python = buscarPython(config);
  if (python) {
    iniciarServidorLocal(python);
  }
  try {
    await esperarServidor(urlLocal, python ? 60 : 8);
    ventanaPrincipal.loadURL(urlLocal);
  } catch {
    pantalla(
      'No se pudo iniciar el servidor',
      'Instala las dependencias (pip install -r requirements.txt en .venv), o define POS_URL / desktop/config.json con la dirección de tu servidor.',
    );
  }
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });
  arrancar();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) arrancar();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  if (servidorLocal) {
    try { servidorLocal.kill(); } catch { /* ya terminado */ }
  }
});
