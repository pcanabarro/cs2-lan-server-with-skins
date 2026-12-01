/**
 * Run the control panel without Electron (dev/testing): `npm run serve`.
 * Settings live in %APPDATA%\cs2-lan-host\settings.json (token stored base64, not encrypted).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importLegacyEnv, plainCodec, SettingsStore } from '../core/settings.js';
import { createApp } from './app.js';
import { createLiveApp, DEFAULT_LIVE_PORT } from './live.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..'); // app/
const repoRoot = path.resolve(appRoot, '..');
const port = Number(process.env.PORT ?? 3000);

const settingsFile = path.join(process.env.APPDATA ?? path.join(repoRoot, '.data'), 'cs2-lan-host', 'settings-dev.json');
const settings = new SettingsStore(settingsFile, plainCodec);
await settings.load();
if (await importLegacyEnv(settings, path.join(repoRoot, '.env'))) console.log('Imported RCON password / token from .env');

const livePort = Number(process.env.LIVE_PORT ?? DEFAULT_LIVE_PORT);
const live = createLiveApp({ token: (await settings.load()).liveToken, liveUiDir: path.join(appRoot, 'ui', 'live') });
// 0.0.0.0: the scoreboard is meant to be opened from phones / TVs on the LAN.
live.app.listen(livePort, '0.0.0.0', () => console.log(`Live scoreboard at http://localhost:${livePort}/live`))
  .once('error', (err) => console.error(`Live scoreboard disabled: ${err.message}`));

const app = createApp({
  live: { port: livePort, match: live.match },
  settings,
  bundledManifestPath: path.join(repoRoot, 'manifest.json'),
  cfgTemplatesDir: path.join(repoRoot, 'cfg'),
  uiDir: path.join(appRoot, 'ui'),
});
app.listen(port, '127.0.0.1', () => console.log(`CS2 LAN Host (dev) at http://localhost:${port}  settings: ${settingsFile}`));
