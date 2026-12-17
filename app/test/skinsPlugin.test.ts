import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serverPaths, type ServerPaths } from '../src/core/paths.js';
import { installSkinsPlugin, skinsPluginVersion } from '../src/core/skinsPlugin.js';

describe('PixelSkins plugin', () => {
  let root: string;
  let paths: ServerPaths;
  let bundle: string;
  const read = (...parts: string[]) => fs.readFile(path.join(...parts), 'utf8').catch(() => null);
  const build = async (version: string) => {
    await fs.mkdir(path.join(bundle, 'gamedata'), { recursive: true });
    await fs.writeFile(path.join(bundle, 'PixelSkins.dll'), `dll ${version}`);
    await fs.writeFile(path.join(bundle, 'VERSION'), `${version}\n`);
    await fs.writeFile(path.join(bundle, 'gamedata', 'inventory-simulator.json'), `{"v":"${version}"}`);
  };
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'skins-plugin-'));
    paths = serverPaths(root, 'linux');
    bundle = path.join(root, 'bundle');
    await fs.mkdir(path.join(paths.cssPluginsDir, 'InventorySimulator'), { recursive: true });
    await fs.writeFile(path.join(paths.cssPluginsDir, 'InventorySimulator', 'InventorySimulator.dll'), 'old');
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('touches nothing when this build has no plugin', async () => {
    expect(await installSkinsPlugin(paths, undefined, true)).toBe(false);
    expect(await installSkinsPlugin(paths, bundle, true)).toBe(false);
    expect(await read(paths.cssPluginsDir, 'InventorySimulator', 'InventorySimulator.dll')).toBe('old');
  });

  it('replaces Inventory Simulator, updates itself and follows the skins setting', async () => {
    expect(await skinsPluginVersion(paths)).toBeNull();
    await build('1.0.0');
    expect(await installSkinsPlugin(paths, bundle, true)).toBe(true);
    expect(await read(paths.cssPluginsDir, 'PixelSkins', 'PixelSkins.dll')).toBe('dll 1.0.0');
    expect(await read(paths.cssPluginsDir, 'InventorySimulator', 'InventorySimulator.dll')).toBeNull();
    expect(await read(paths.cssDisabledPluginsDir, 'InventorySimulator', 'InventorySimulator.dll')).toBe('old');
    const gamedata = path.join(path.dirname(paths.cssPluginsDir), 'gamedata', 'inventory-simulator.json');
    expect(await read(gamedata)).toBe('{"v":"1.0.0"}');

    await build('1.1.0');
    await fs.mkdir(paths.cfgDir, { recursive: true });
    const cfg = path.join(paths.cfgDir, 'server.cfg');
    await fs.writeFile(cfg, '// exec InventorySimulator/config.cfg\r\nmp_maxrounds 24\r\nexec InventorySimulator/config.cfg\r\n');
    await installSkinsPlugin(paths, bundle, false);
    expect(await read(paths.cssPluginsDir, 'PixelSkins', 'PixelSkins.dll')).toBeNull();
    expect(await read(paths.cssDisabledPluginsDir, 'PixelSkins', 'PixelSkins.dll')).toBe('dll 1.1.0');
    expect(await skinsPluginVersion(paths)).toBe('1.1.0');
    expect(await read(gamedata)).toBe('{"v":"1.1.0"}');
    expect(await read(cfg)).toBe('// exec InventorySimulator/config.cfg\r\nmp_maxrounds 24\r\nexec PixelSkins/config.cfg\r\n');
    await installSkinsPlugin(paths, bundle, true);
    expect(await read(paths.cssPluginsDir, 'PixelSkins', 'PixelSkins.dll')).toBe('dll 1.1.0');
  });
});
