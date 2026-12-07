import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadFile, extractArchive } from './download.js';
import { packageHashes, pluginDownloads, type PluginManifest } from './manifest.js';
import type { ServerPaths } from './paths.js';

export const SKINS_PLUGIN = 'InventorySimulator';
/** Old plugins that crash with current CS2 builds. They are moved to plugins/disabled. */
export const LEGACY_PLUGINS = ['MatchZy', 'MenuManagerCore', 'PlayerSettings', 'WeaponPaints'];

export interface InstallMarker extends PluginManifest {
  installedAt: string;
}

export async function installPlugins(paths: ServerPaths, manifest: PluginManifest, log: (msg: string) => void): Promise<void> {
  const hashes = packageHashes(manifest);
  if (!hashes) throw new Error('Plugin manifest has no integrity hashes for this OS. Update the app/manifest before installing.');
  const urls = pluginDownloads(manifest);
  const packages: Array<[string, string, string]> = [
    ['MetaMod:Source', manifest.metamod, urls.metamod],
    ['CounterStrikeSharp', manifest.counterstrikesharp, urls.counterstrikesharp],
    ['Inventory Simulator', manifest.inventorySimulator, urls.inventorySimulator],
  ];
  // Download everything first so a broken URL never leaves a half-updated server.
  const zips: string[] = [];
  for (const [i, [name, version, url]] of packages.entries()) {
    log(`Downloading ${name} ${version}...`);
    const ext = url.endsWith('.tar.gz') ? '.tar.gz' : '.zip';
    const zip = path.join(paths.tempDir, `${name.replace(/[^a-z]/gi, '').toLowerCase()}-${version}${ext}`);
    const key = (['metamod', 'counterstrikesharp', 'inventorySimulator'] as const)[i];
    await downloadFile(url, zip, fetch, { sha256: hashes[key] });
    zips.push(zip);
  }
  const staging = await fs.mkdtemp(path.join(paths.tempDir, 'plugins-stage-'));
  try {
    for (let i = 0; i < packages.length; i++) {
      log(`Validating and staging ${packages[i][0]}...`);
      extractArchive(zips[i], staging);
    }
    for (const name of await fs.readdir(staging)) if (name !== 'addons' && name !== 'cfg') throw new Error('Package contains files outside the recoverable plugin/config scope.');
    for (const required of ['addons/metamod', 'addons/counterstrikesharp', 'addons/counterstrikesharp/plugins/InventorySimulator/InventorySimulator.dll']) await fs.access(path.join(staging, required));
    // Preserve configs already customized by the host; binary files are replaced.
    await fs.cp(staging, paths.csgoDir, { recursive: true, force: true, filter: async (src, dest) => {
      const rel = path.relative(staging, src).replace(/\\/g, '/');
      if (!/^(cfg\/|.*\/configs\/)/.test(rel)) return true;
      const existing = await fs.stat(dest).catch(() => null);
      return !existing?.isFile();
    } });
    await fs.rm(path.join(paths.cssDisabledPluginsDir, SKINS_PLUGIN), { recursive: true, force: true });
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

export async function disableLegacyPlugins(paths: ServerPaths, log: (msg: string) => void): Promise<void> {
  for (const name of LEGACY_PLUGINS) {
    if (await moveDir(path.join(paths.cssPluginsDir, name), path.join(paths.cssDisabledPluginsDir, name))) {
      log(`Disabled legacy plugin ${name}.`);
    }
  }
}

/** Skins on = plugin in plugins/, off = plugin in plugins/disabled/ (never loaded). */
export async function setSkinsEnabled(paths: ServerPaths, enabled: boolean): Promise<void> {
  const active = path.join(paths.cssPluginsDir, SKINS_PLUGIN);
  const disabled = path.join(paths.cssDisabledPluginsDir, SKINS_PLUGIN);
  if (enabled) await moveDir(disabled, active);
  else await moveDir(active, disabled);
}

export async function isSkinsPluginActive(paths: ServerPaths): Promise<boolean> {
  return fs.access(path.join(paths.cssPluginsDir, SKINS_PLUGIN, `${SKINS_PLUGIN}.dll`)).then(() => true, () => false);
}

export async function writeInstallMarker(paths: ServerPaths, manifest: PluginManifest): Promise<void> {
  const marker: InstallMarker = { ...manifest, installedAt: new Date().toISOString() };
  await fs.writeFile(paths.installMarker, JSON.stringify(marker, null, 2), 'utf8');
}

export async function readInstallMarker(paths: ServerPaths): Promise<InstallMarker | null> {
  try {
    return JSON.parse(await fs.readFile(paths.installMarker, 'utf8')) as InstallMarker;
  } catch {
    return null;
  }
}

/** Move src over dest (replacing dest). Returns false when src does not exist. */
async function moveDir(src: string, dest: string): Promise<boolean> {
  try {
    await fs.access(src);
  } catch {
    return false;
  }
  await fs.rm(dest, { recursive: true, force: true });
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.rename(src, dest);
  return true;
}
