import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, safeStorage, shell, Tray } from 'electron';
import electronUpdater from 'electron-updater';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importLegacyEnv, plainCodec, SettingsStore, type SecretCodec } from '../core/settings.js';
import { createApp } from '../server/app.js';
import { createLiveApp, listenOnFirstFreePort, livePortCandidates } from '../server/live.js';
import { createPublicIpProvider } from '../core/publicIp.js';
import { createServerInfoProvider } from '../server/serverInfo.js';
import { isPanelNavigation } from '../core/navigation.js';

const { autoUpdater } = electronUpdater;
const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.CS2_LAN_HOST_PORT ?? 3000);
const PANEL_URL = `http://localhost:${PORT}`;
const UPDATE_INTERVAL_MS = 4 * 60 * 60 * 1000;

// Packaged: cfg/ and manifest.json are extraResources. Dev: they live at the repo root.
const resourcesRoot = app.isPackaged ? process.resourcesPath : path.resolve(here, '..', '..', '..');
const uiDir = path.join(app.getAppPath(), 'ui');
const iconPath = path.join(app.getAppPath(), 'assets', 'icon.ico');

/** Encrypt the Steam token with the Windows user's DPAPI key via Electron safeStorage. */
const safeCodec: SecretCodec = {
  encrypt: (plain) => (safeStorage.isEncryptionAvailable() ? `dpapi:${safeStorage.encryptString(plain).toString('base64')}` : plainCodec.encrypt(plain)),
  decrypt: (enc) => (enc.startsWith('dpapi:') ? safeStorage.decryptString(Buffer.from(enc.slice(6), 'base64')) : plainCodec.decrypt(enc)),
};

let server: Server | null = null;
let liveServer: Server | null = null;
let liveEnabled = false;
let livePort = 0;
let window: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let trayHintShown = false;

app.setAppUserModelId('com.pcanabarro.cs2lanhost');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(async () => {
    const settings = new SettingsStore(path.join(app.getPath('userData'), 'settings.json'), safeCodec);
    await settings.load();
    if (!app.isPackaged) await importLegacyEnv(settings, path.join(resourcesRoot, '.env'));

    // Friends' page (join card + live scoreboard) on the LAN: http://<pc>.local on port 80, 3001 as fallback.
    // If no port is free the app still works without it.
    const publicIp = createPublicIpProvider();
    const currentSettings = await settings.load();
    const live = createLiveApp({ token: currentSettings.liveToken, liveUiDir: path.join(uiDir, 'live'), publicIp,
      publicPolicy: () => ({ eventMode: currentSettings.eventMode, spectatorDelaySeconds: currentSettings.spectatorDelaySeconds, showHealthMoney: currentSettings.publicShowHealthMoney }) });
    live.match.reset(null, currentSettings.mode);
    const serverInfo = createServerInfoProvider(settings, live.match);
    live.setServerInfo(serverInfo);
    const listening = await listenOnFirstFreePort(live.app, livePortCandidates(process.env.CS2_LAN_HOST_LIVE_PORT));
    liveEnabled = listening !== null;
    liveServer = listening?.server ?? null;
    livePort = listening?.port ?? 0;

    const httpApp = createApp({
      settings,
      live: liveEnabled ? { port: livePort, match: live.match, setHooks: live.setHooks, getVeto: live.getVeto, recordResult: live.recordResult, setResult: live.setResult, vetoHost: live.vetoHost, teamNames: live.teamNames, setKnife: live.setKnife, setKnifeStart: live.setKnifeStart } : undefined,
      publicIp,
      serverInfo,
      archiveIntervalMs: 20_000,
      bundledManifestPath: path.join(resourcesRoot, 'manifest.json'),
      cfgTemplatesDir: path.join(resourcesRoot, 'cfg'),
      uiDir,
    });
    live.setPanel(httpApp, uiDir);
    await new Promise<void>((resolve, reject) => {
      server = httpApp.listen(PORT, '127.0.0.1', () => resolve());
      server.once('error', (err: NodeJS.ErrnoException) =>
        reject(err.code === 'EADDRINUSE' ? new Error(`Port ${PORT} is in use (close the other app using it or set CS2_LAN_HOST_PORT).`) : err),
      );
    });

    registerIpc();
    createTray();
    createWindow();
    setupAutoUpdate();
  }).catch((err: Error) => {
    dialog.showErrorBox('CS2 LAN Host', err.message);
    app.quit();
  });

  // The window hides to the tray; the app only quits from the tray menu.
  app.on('window-all-closed', () => undefined);
  app.on('before-quit', () => {
    quitting = true;
    server?.close();
    liveServer?.close();
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1280,
    height: 900,
    backgroundColor: '#121412',
    title: 'CS2 LAN Host',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(here, 'preload.cjs'),
    },
  });
  // Links (Steam token page, live scoreboard, demos) open in the real browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // Never navigate the app window away from the panel.
  window.webContents.on('will-navigate', (event, url) => {
    if (!isPanelNavigation(url, PANEL_URL)) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    }
  });
  // The friends page embedded in the Friends tab: its Join button is a steam:// link, which a frame
  // cannot open by itself. Hand it to Windows (opens Steam), like a browser would.
  window.webContents.on('will-frame-navigate', (event) => {
    if (/^steam:\/\//i.test(event.url)) {
      event.preventDefault();
      void shell.openExternal(event.url);
    }
  });
  // Closing hides to the tray: the live scoreboard and the panel keep running.
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window?.hide();
    if (!trayHintShown && Notification.isSupported()) {
      trayHintShown = true;
      new Notification({ title: 'CS2 LAN Host is still running', body: 'It lives in the tray (next to the clock). Right-click it to quit.', icon: iconPath }).show();
    }
  });
  void window.loadURL(PANEL_URL);
}

function showWindow() {
  if (!window) return createWindow();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** Calls our own API (same process, localhost). */
type ApiResult = { success?: boolean; message?: string; error?: string };

async function api(method: 'GET' | 'POST', route: string, body?: unknown): Promise<ApiResult> {
  const res = await fetch(`${PANEL_URL}${route}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json() as Promise<ApiResult>;
}

function notify(body: string) {
  if (Notification.isSupported()) new Notification({ title: 'CS2 LAN Host', body, icon: iconPath }).show();
}

function createTray() {
  tray = new Tray(iconPath);
  tray.setToolTip('CS2 LAN Host');
  const menu = Menu.buildFromTemplate([
    { label: 'Open panel', click: showWindow },
    { label: 'Open friends page (join + scoreboard)', enabled: liveEnabled, click: () => void shell.openExternal(`http://127.0.0.1:${livePort}/`) },
    { type: 'separator' },
    {
      label: 'Start server (last settings)',
      click: async () => {
        const r = await api('POST', '/api/start', {}).catch((e: Error): ApiResult => ({ success: false, message: e.message }));
        notify(r.message ?? r.error ?? 'Done');
      },
    },
    {
      label: 'Stop server',
      click: async () => {
        const r = await api('POST', '/api/stop').catch((e: Error): ApiResult => ({ success: false, message: e.message }));
        notify(r.message ?? r.error ?? 'Done');
      },
    },
    { type: 'separator' },
    { label: 'Check for updates', enabled: app.isPackaged, click: () => void checkForUpdates(true) },
    { label: 'Quit (the CS2 server keeps running)', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', showWindow);
}

function registerIpc() {
  const authorize = (event: Electron.IpcMainInvokeEvent) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isPanelNavigation(event.senderFrame.url, PANEL_URL)) throw new Error('Forbidden IPC sender.');
  };
  ipcMain.handle('pick-folder', async (event) => {
    authorize(event);
    const result = await dialog.showOpenDialog(window!, {
      title: 'Choose where to install the CS2 server (~80 GB)',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle('app-version', (event) => { authorize(event); return app.getVersion(); });
  ipcMain.handle('check-updates', (event) => { authorize(event); return checkForUpdates(true); });
}

// ---------- auto-update (GitHub Releases) ----------

function setupAutoUpdate() {
  if (!app.isPackaged) return; // dev builds have no release feed
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (err) => console.error('Updater:', err.message));
  autoUpdater.on('update-downloaded', async (info) => {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'Update ready',
      message: `CS2 LAN Host ${info.version} is ready to install.`,
      detail: 'Restarting the app does not stop a running CS2 server.',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      quitting = true;
      autoUpdater.quitAndInstall();
    }
  });
  void checkForUpdates(false);
  setInterval(() => void checkForUpdates(false), UPDATE_INTERVAL_MS);
}

async function checkForUpdates(userAsked: boolean): Promise<string> {
  if (!app.isPackaged) return 'Updates only work in the installed app.';
  try {
    const result = await autoUpdater.checkForUpdates();
    const latest = result?.updateInfo.version;
    const message = latest && latest !== app.getVersion() ? `Downloading version ${latest}...` : `You have the latest version (${app.getVersion()}).`;
    if (userAsked) notify(message);
    return message;
  } catch (err) {
    const message = `Could not check for updates: ${(err as Error).message}`;
    if (userAsked) notify(message);
    return message;
  }
}
