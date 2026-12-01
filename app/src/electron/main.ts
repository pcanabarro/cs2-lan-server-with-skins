import { app, BrowserWindow, safeStorage, shell } from 'electron';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importLegacyEnv, plainCodec, SettingsStore, type SecretCodec } from '../core/settings.js';
import { createApp } from '../server/app.js';
import { createLiveApp, DEFAULT_LIVE_PORT } from '../server/live.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.CS2_LAN_HOST_PORT ?? 3000);
const LIVE_PORT = Number(process.env.CS2_LAN_HOST_LIVE_PORT ?? DEFAULT_LIVE_PORT);

// Packaged: cfg/ and manifest.json are extraResources. Dev: they live at the repo root.
const resourcesRoot = app.isPackaged ? process.resourcesPath : path.resolve(here, '..', '..', '..');
const uiDir = path.join(app.getAppPath(), 'ui');

/** Encrypt the Steam token with the Windows user's DPAPI key via Electron safeStorage. */
const safeCodec: SecretCodec = {
  encrypt: (plain) => (safeStorage.isEncryptionAvailable() ? `dpapi:${safeStorage.encryptString(plain).toString('base64')}` : plainCodec.encrypt(plain)),
  decrypt: (enc) => (enc.startsWith('dpapi:') ? safeStorage.decryptString(Buffer.from(enc.slice(6), 'base64')) : plainCodec.decrypt(enc)),
};

let server: Server | null = null;
let liveServer: Server | null = null;
let window: BrowserWindow | null = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.whenReady().then(async () => {
    const settings = new SettingsStore(path.join(app.getPath('userData'), 'settings.json'), safeCodec);
    await settings.load();
    if (!app.isPackaged) await importLegacyEnv(settings, path.join(resourcesRoot, '.env'));

    // Live scoreboard on the LAN (0.0.0.0). If the port is taken the app still works without it.
    const live = createLiveApp({ token: (await settings.load()).liveToken, liveUiDir: path.join(uiDir, 'live') });
    const liveOk = await new Promise<boolean>((resolve) => {
      liveServer = live.app.listen(LIVE_PORT, '0.0.0.0', () => resolve(true));
      liveServer.once('error', (err) => {
        console.error(`Live scoreboard disabled: ${err.message}`);
        resolve(false);
      });
    });

    const httpApp = createApp({
      settings,
      live: liveOk ? { port: LIVE_PORT, match: live.match } : undefined,
      bundledManifestPath: path.join(resourcesRoot, 'manifest.json'),
      cfgTemplatesDir: path.join(resourcesRoot, 'cfg'),
      uiDir,
    });
    await new Promise<void>((resolve, reject) => {
      server = httpApp.listen(PORT, '127.0.0.1', () => resolve());
      server.once('error', reject);
    });
    createWindow();
  }).catch((err: Error) => {
    console.error(err);
    app.quit();
  });

  // The dedicated server is detached: closing the app does not stop the game server.
  app.on('window-all-closed', () => {
    server?.close();
    liveServer?.close();
    app.quit();
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1280,
    height: 860,
    backgroundColor: '#0f1115',
    title: 'CS2 LAN Host',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Links (Steam token page, demos) open in the real browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  void window.loadURL(`http://localhost:${PORT}`);
}
