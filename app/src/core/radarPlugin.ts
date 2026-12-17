import fs from 'node:fs/promises';
import path from 'node:path';
import type { ServerPaths } from './paths.js';

/** Our own CounterStrikeSharp plugin (plugin/PixelLanRadar): ships inside the app, no download. */
export const RADAR_PLUGIN = 'PixelLanRadar';

const pluginDir = (paths: ServerPaths) => path.join(paths.cssPluginsDir, RADAR_PLUGIN);
/** CounterStrikeSharp reads configs/plugins/<Name>/<Name>.json when the plugin loads (server start). */
export const radarPluginConfigPath = (paths: ServerPaths) =>
  path.join(path.dirname(paths.cssPluginsDir), 'configs', 'plugins', RADAR_PLUGIN, `${RADAR_PLUGIN}.json`);

async function readText(file: string): Promise<string | null> {
  return fs.readFile(file, 'utf8').catch(() => null);
}

/**
 * Copies the bundled build into plugins/PixelLanRadar when it is missing or differs (VERSION file).
 * Returns false when the app was built without the plugin (dev clone without `dotnet publish`).
 */
export async function syncRadarPlugin(paths: ServerPaths, bundledDir: string): Promise<boolean> {
  const bundledVersion = await readText(path.join(bundledDir, 'VERSION'));
  if (bundledVersion === null || !(await fs.access(path.join(bundledDir, `${RADAR_PLUGIN}.dll`)).then(() => true, () => false))) return false;
  const dest = pluginDir(paths);
  if ((await readText(path.join(dest, 'VERSION'))) === bundledVersion) return true;
  await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.cp(bundledDir, dest, { recursive: true });
  return true;
}

/** Where the plugin POSTs (same secret token as the log endpoint; loopback only). */
export async function writeRadarPluginConfig(paths: ServerPaths, url: string, intervalMs = 250): Promise<void> {
  const file = radarPluginConfigPath(paths);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const config = { ConfigVersion: 1, Url: url, IntervalMs: intervalMs };
  await fs.writeFile(file, JSON.stringify(config, null, 2) + '\n', 'utf8');
}

export async function radarPluginVersion(paths: ServerPaths): Promise<string | null> {
  return (await readText(path.join(pluginDir(paths), 'VERSION')))?.trim() || null;
}
