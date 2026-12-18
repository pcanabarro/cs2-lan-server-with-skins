import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, safeStorage, shell, Tray } from 'electron';
import { radarImagePath, readRadarMap } from '../core/radarAssets.js';
import { serverPaths } from '../core/paths.js';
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
// Linux trays and windows need a PNG; Windows uses the .ico.
const iconPath = path.join(app.getAppPath(), 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

/** Encrypt the Steam token via Electron safeStorage (Windows DPAPI, Linux keyring). The "dpapi:" prefix is historical. */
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
/** Interface language (settings.language): the tray, notifications and dialogs follow it. */
let uiLanguage: 'en' | 'pt-BR' = 'en';
const PT_BR: Record<string, string> = {
  'PixelLan Host is still running': 'O PixelLan Host continua rodando',
  'It lives in the tray (next to the clock). Right-click it to quit.': 'Ele fica na bandeja (perto do relógio). Clique com o botão direito para sair.',
  'It keeps running in the background. Use the tray icon or open the app again to show it.': 'Ele continua rodando em segundo plano. Use o ícone da bandeja ou abra o app de novo para mostrar.',
  'Open panel': 'Abrir painel', 'Open friends page (join + scoreboard)': 'Abrir página pública (entrar + placar)',
  'Start server (last settings)': 'Ligar servidor (últimas configurações)', 'Stop server': 'Desligar servidor',
  'Check for updates': 'Procurar atualizações', 'Quit (the CS2 server keeps running)': 'Sair (o servidor CS2 continua rodando)', 'Done': 'Pronto',
  'Choose where to install the CS2 server (~80 GB)': 'Escolha onde instalar o servidor CS2 (~80 GB)', 'Update ready': 'Atualização pronta',
  'Restarting the app does not stop a running CS2 server.': 'Reiniciar o app não desliga um servidor CS2 ligado.', 'Restart now': 'Reiniciar agora', 'Later': 'Depois',
  'Updates only work in the installed app.': 'Atualizações só funcionam no app instalado.',
};
const tr = (text: string) => (uiLanguage === 'pt-BR' ? PT_BR[text] ?? text : text);

// The app was called "CS2 LAN Host" up to 1.1: keep that name inside Electron, or an updated install would lose its
// settings folder and, on Linux, the keyring entry that decrypts the Steam token.
const DATA_NAME = 'CS2 LAN Host';
app.setName(DATA_NAME);
app.setPath('userData', path.join(app.getPath('appData'), DATA_NAME));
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
      publicPolicy: () => ({ eventMode: currentSettings.eventMode, spectatorDelaySeconds: currentSettings.spectatorDelaySeconds, showHealthMoney: currentSettings.publicShowHealthMoney, showRadar: currentSettings.publicShowRadar, language: currentSettings.language }),
  radarMap: async (map) => readRadarMap(serverPaths(currentSettings.serverDir), map),
  radarImage: async (file) => radarImagePath(serverPaths(currentSettings.serverDir), file),
      adminPassword: () => currentSettings.adminPassword });
    live.match.reset(null, currentSettings.mode);
    const serverInfo = createServerInfoProvider(settings, live.match);
    live.setServerInfo(serverInfo);
    const listening = await listenOnFirstFreePort(live.app, livePortCandidates(process.env.CS2_LAN_HOST_LIVE_PORT));
    liveEnabled = listening !== null;
    liveServer = listening?.server ?? null;
    livePort = listening?.port ?? 0;

    const httpApp = createApp({
      settings,
      live: liveEnabled ? { port: livePort, match: live.match, setHooks: live.setHooks, refreshStats: live.refreshStats, getVeto: live.getVeto, recordResult: live.recordResult, setResult: live.setResult, vetoHost: live.vetoHost, teamNames: live.teamNames, setKnife: live.setKnife, setKnifeStart: live.setKnifeStart } : undefined,
      publicIp,
      serverInfo,
      archiveIntervalMs: 20_000,
      bundledManifestPath: path.join(resourcesRoot, 'manifest.json'),
      cfgTemplatesDir: path.join(resourcesRoot, 'cfg'),
  skinsPluginDir: app.isPackaged ? path.join(resourcesRoot, 'plugins', 'PixelSkins') : path.join(resourcesRoot, 'pixelskins', 'plugin', 'bin', 'publish'),
      radarPluginDir: app.isPackaged ? path.join(resourcesRoot, 'plugins', 'PixelLanRadar') : path.join(resourcesRoot, 'plugin', 'PixelLanRadar', 'bin', 'publish'),
      uiDir,
    });
    live.setPanel(httpApp, uiDir);
    await new Promise<void>((resolve, reject) => {
      // Express 5 passes listen errors to this callback (it is not a success signal by itself).
      server = httpApp.listen(PORT, '127.0.0.1', (err?: NodeJS.ErrnoException) => {
        if (!err) return resolve();
        reject(err.code === 'EADDRINUSE' ? new Error(`Port ${PORT} is in use (close the other app using it or set CS2_LAN_HOST_PORT).`) : err);
      });
    });

    registerIpc();
    uiLanguage = currentSettings.language;
    createTray();
    // The settings object is updated in place on save: follow a language change (tray menu).
    setInterval(() => {
      if (currentSettings.language !== uiLanguage) {
        uiLanguage = currentSettings.language;
        buildTrayMenu();
      }
    }, 2000).unref();
    createWindow();
    setupAutoUpdate();
  }).catch((err: Error) => {
    dialog.showErrorBox('PixelLan Host', err.message);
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
    backgroundColor: '#141414',
    title: 'PixelLan Host',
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
      // Some Linux desktops (GNOME without the AppIndicator extension) show no tray icon at all.
      const body = process.platform === 'win32' ? 'It lives in the tray (next to the clock). Right-click it to quit.' : 'It keeps running in the background. Use the tray icon or open the app again to show it.';
      new Notification({ title: tr('PixelLan Host is still running'), body: tr(body), icon: iconPath }).show();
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
  if (Notification.isSupported()) new Notification({ title: 'PixelLan Host', body, icon: iconPath }).show();
}

function createTray() {
  tray = new Tray(iconPath);
  tray.setToolTip('PixelLan Host');
  buildTrayMenu();
  tray.on('click', showWindow);
}

/** Built again when the language changes. */
function buildTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: tr('Open panel'), click: showWindow },
    { label: tr('Open friends page (join + scoreboard)'), enabled: liveEnabled, click: () => void shell.openExternal(`http://127.0.0.1:${livePort}/`) },
    { type: 'separator' },
    {
      label: tr('Start server (last settings)'),
      click: async () => {
        const r = await api('POST', '/api/start', {}).catch((e: Error): ApiResult => ({ success: false, message: e.message }));
        notify(r.message ?? r.error ?? tr('Done'));
      },
    },
    {
      label: tr('Stop server'),
      click: async () => {
        const r = await api('POST', '/api/stop').catch((e: Error): ApiResult => ({ success: false, message: e.message }));
        notify(r.message ?? r.error ?? tr('Done'));
      },
    },
    { type: 'separator' },
    { label: tr('Check for updates'), enabled: app.isPackaged, click: () => void checkForUpdates(true) },
    { label: tr('Quit (the CS2 server keeps running)'), click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

function registerIpc() {
  const authorize = (event: Electron.IpcMainInvokeEvent) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !isPanelNavigation(event.senderFrame.url, PANEL_URL)) throw new Error('Forbidden IPC sender.');
  };
  ipcMain.handle('pick-folder', async (event) => {
    authorize(event);
    const result = await dialog.showOpenDialog(window!, {
      title: tr('Choose where to install the CS2 server (~80 GB)'),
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
      title: tr('Update ready'),
      message: uiLanguage === 'pt-BR' ? `O PixelLan Host ${info.version} está pronto para instalar.` : `PixelLan Host ${info.version} is ready to install.`,
      detail: tr('Restarting the app does not stop a running CS2 server.'),
      buttons: [tr('Restart now'), tr('Later')],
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
  if (!app.isPackaged) return tr('Updates only work in the installed app.');
  try {
    const result = await autoUpdater.checkForUpdates();
    const latest = result?.updateInfo.version;
    const pt = uiLanguage === 'pt-BR';
    const message = latest && latest !== app.getVersion()
      ? (pt ? `Baixando a versão ${latest}...` : `Downloading version ${latest}...`)
      : (pt ? `Você já tem a versão mais recente (${app.getVersion()}).` : `You have the latest version (${app.getVersion()}).`);
    if (userAsked) notify(message);
    return message;
  } catch (err) {
    const message = `${uiLanguage === 'pt-BR' ? 'Não foi possível procurar atualizações' : 'Could not check for updates'}: ${(err as Error).message}`;
    if (userAsked) notify(message);
    return message;
  }
}
