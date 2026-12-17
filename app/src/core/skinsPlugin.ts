import fs from 'node:fs/promises';
import path from 'node:path';
import type { ServerPaths } from './paths.js';
import { disableLegacyPlugins, setSkinsEnabled, SKINS_PLUGIN } from './plugins.js';

/** Signatures the plugin needs. Upstream's name, so it replaces the file an old Inventory Simulator left there. */
const GAMEDATA = 'inventory-simulator.json';

const readText = (file: string) => fs.readFile(file, 'utf8').catch(() => null);

/**
 * Older server.cfg files run the Inventory Simulator cfg, and the game runs server.cfg again on every map: the old site
 * would win over PixelSkins. Only that line changes; the rest belongs to the host.
 */
async function updateServerCfg(paths: ServerPaths): Promise<void> {
  const file = path.join(paths.cfgDir, 'server.cfg');
  const current = await readText(file);
  const next = current?.replace(/^([ \t]*exec[ \t]+"?)InventorySimulator(?=[\\/]config)/gim, `$1${SKINS_PLUGIN}`);
  if (next !== undefined && next !== current) await fs.writeFile(file, next, 'utf8');
}

/**
 * Our skins plugin (pixelskins/plugin, a git submodule) ships inside the app: copied when missing or different (VERSION file), in
 * plugins/ or plugins/disabled/ as the setting says. Inventory Simulator, which it replaces, is moved to disabled.
 * Returns false when the app was built without the plugin (dev clone without `dotnet publish`): nothing is touched.
 */
export async function installSkinsPlugin(paths: ServerPaths, bundledDir: string | undefined, enabled: boolean): Promise<boolean> {
  const version = bundledDir ? await readText(path.join(bundledDir, 'VERSION')) : null;
  if (!bundledDir || version === null || (await readText(path.join(bundledDir, `${SKINS_PLUGIN}.dll`))) === null) return false;
  await disableLegacyPlugins(paths, () => undefined);
  await updateServerCfg(paths);
  await setSkinsEnabled(paths, enabled);
  const dest = path.join(enabled ? paths.cssPluginsDir : paths.cssDisabledPluginsDir, SKINS_PLUGIN);
  if ((await readText(path.join(dest, 'VERSION'))) !== version) {
    await fs.rm(dest, { recursive: true, force: true });
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.cp(bundledDir, dest, { recursive: true });
  }
  const gamedataDir = path.join(path.dirname(paths.cssPluginsDir), 'gamedata');
  await fs.mkdir(gamedataDir, { recursive: true });
  await fs.copyFile(path.join(bundledDir, 'gamedata', GAMEDATA), path.join(gamedataDir, GAMEDATA));
  return true;
}

/** Installed version, also while skins are off (plugins/disabled). */
export async function skinsPluginVersion(paths: ServerPaths): Promise<string | null> {
  for (const dir of [paths.cssPluginsDir, paths.cssDisabledPluginsDir]) {
    const version = (await readText(path.join(dir, SKINS_PLUGIN, 'VERSION')))?.trim();
    if (version) return version;
  }
  return null;
}
