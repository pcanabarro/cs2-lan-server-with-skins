/**
 * Run the control panel without Electron (dev/testing): `npm run serve`.
 * Settings live in %APPDATA%\cs2-lan-host\settings-dev.json (Linux: ~/.config/cs2-lan-host/settings-dev.json;
 * CS2_LAN_HOST_SETTINGS overrides). The token is stored base64, not encrypted.
 * Also the headless Linux mode (`npm run serve`, `scripts/linux/cs2-lan-host.service`).
 */
import os from 'node:os';
import { radarImagePath, readRadarMap } from '../core/radarAssets.js';
import { serverPaths } from '../core/paths.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importLegacyEnv, plainCodec, SettingsStore } from '../core/settings.js';
import { createApp } from './app.js';
import { createLiveApp, listenOnFirstFreePort, livePortCandidates } from './live.js';
import { createPublicIpProvider } from '../core/publicIp.js';
import { createServerInfoProvider } from './serverInfo.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..'); // app/
const repoRoot = path.resolve(appRoot, '..');
const port = Number(process.env.PORT ?? 3000);

const configRoot = process.env.APPDATA
  ?? (process.platform === 'linux' ? process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config') : path.join(repoRoot, '.data'));
const settingsFile = process.env.CS2_LAN_HOST_SETTINGS || path.join(configRoot, 'cs2-lan-host', 'settings-dev.json');
const settings = new SettingsStore(settingsFile, plainCodec);
await settings.load();
if (await importLegacyEnv(settings, path.join(repoRoot, '.env'))) console.log('Imported RCON password / token from .env');

const publicIp = createPublicIpProvider();
const currentSettings = await settings.load();
const live = createLiveApp({ token: currentSettings.liveToken, liveUiDir: path.join(appRoot, 'ui', 'live'), publicIp,
  publicPolicy: () => ({ eventMode: currentSettings.eventMode, spectatorDelaySeconds: currentSettings.spectatorDelaySeconds, showHealthMoney: currentSettings.publicShowHealthMoney, showRadar: currentSettings.publicShowRadar, language: currentSettings.language }),
  radarMap: async (map) => readRadarMap(serverPaths(currentSettings.serverDir), map),
  radarImage: async (file) => radarImagePath(serverPaths(currentSettings.serverDir), file),
  adminPassword: () => currentSettings.adminPassword });
live.match.reset(null, currentSettings.mode);
const serverInfo = createServerInfoProvider(settings, live.match);
live.setServerInfo(serverInfo);
// 0.0.0.0: the friends' page is meant to be opened from other PCs, phones and TVs on the LAN.
const listening = await listenOnFirstFreePort(live.app, livePortCandidates(process.env.LIVE_PORT));
const livePort = listening?.port ?? 0;
if (listening) console.log(`Friends page (join + scoreboard) at http://localhost${livePort === 80 ? '' : `:${livePort}`}/`);

const app = createApp({
  live: listening ? { port: livePort, match: live.match, setHooks: live.setHooks, refreshStats: live.refreshStats, getVeto: live.getVeto, recordResult: live.recordResult, setResult: live.setResult, vetoHost: live.vetoHost, teamNames: live.teamNames, setKnife: live.setKnife, setKnifeStart: live.setKnifeStart } : undefined,
  publicIp,
  serverInfo,
  settings,
  archiveIntervalMs: 20_000,
  bundledManifestPath: path.join(repoRoot, 'manifest.json'),
  cfgTemplatesDir: path.join(repoRoot, 'cfg'),
  skinsPluginDir: path.join(repoRoot, 'pixelskins', 'plugin', 'bin', 'publish'),
  radarPluginDir: path.join(repoRoot, 'plugin', 'PixelLanRadar', 'bin', 'publish'),
  uiDir: path.join(appRoot, 'ui'),
});
live.setPanel(app, path.join(appRoot, 'ui'));
app.listen(port, '127.0.0.1', (err?: Error) => {
  if (err) { console.error(`Panel: port ${port} unavailable (${err.message}). Set PORT.`); process.exit(1); }
  console.log(`PixelLan Host (dev) at http://localhost:${port}  settings: ${settingsFile}`);
});
