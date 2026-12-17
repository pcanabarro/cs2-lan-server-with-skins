import fs from 'node:fs/promises';
import { setFollowServerGuidelines, syncCfgTemplates } from './cfg.js';
import { setMetamodEnabledFile } from './gameinfo.js';
import { packageHashes, type PluginManifest } from './manifest.js';
import { IS_LINUX, type ServerPaths } from './paths.js';
import { hasSteamcmdLibs, STEAMCMD_LIBS_HELP } from './system.js';
import { disableLegacyPlugins, installPlugins, setSkinsEnabled, writeInstallMarker } from './plugins.js';
import { installSkinsPlugin } from './skinsPlugin.js';
import { stopDedicatedServers } from './processes.js';
import { ensureSteamclientSdk, ensureSteamcmd, readInstalledCs2, updateCs2, type SteamcmdProgress } from './steamcmd.js';
import { restoreHostCfgs, withSetupTransaction } from './setupTransaction.js';
import type { BackupPolicy } from './setupTransaction.js';

export interface SetupContext {
  paths: ServerPaths;
  manifest: PluginManifest;
  cfgTemplatesDir: string;
  /** Built PixelSkins plugin shipped with the app. */
  skinsPluginDir?: string;
}

export interface SetupOptions {
  backupPolicy?: BackupPolicy;
  /** Run steamcmd. Forced when the server is not installed yet. */
  updateCs2: boolean;
  skinsEnabled: boolean;
  /** false = leave gameinfo.gi vanilla (plugins installed but not loaded). */
  pluginsEnabled?: boolean;
}

export interface SetupReporter {
  log(message: string): void;
  step(index: number, total: number, title: string): void;
  progress?(p: SteamcmdProgress): void;
}

/** Same steps as repair_skins_plugin.bat, as testable code. */
export async function runSetup(ctx: SetupContext, opts: SetupOptions, report: SetupReporter): Promise<void> {
  const { paths, manifest } = ctx;
  if (!packageHashes(manifest)) throw new Error('Setup refused: plugin integrity hashes are missing for this OS.');
  const total = 8;
  const log = (m: string) => report.log(m);

  report.step(1, total, 'Stopping running dedicated server');
  await fs.mkdir(paths.tempDir, { recursive: true });
  const stopped = await stopDedicatedServers(paths);
  if (stopped) log(`Stopped ${stopped} dedicated server process(es).`);

  await withSetupTransaction(paths, async (backupDir) => {
    const installed = await readInstalledCs2(paths);
    if (opts.updateCs2 || !installed.installed) {
      report.step(2, total, installed.installed ? 'Updating CS2 server (steamcmd)' : 'Installing CS2 server (steamcmd, ~70 GB)');
      if (IS_LINUX && !(await hasSteamcmdLibs())) throw new Error(STEAMCMD_LIBS_HELP);
      await ensureSteamcmd(paths, log);
      await updateCs2(paths, { log, onProgress: report.progress });
      if (await ensureSteamclientSdk(paths)) log('Copied steamclient.so to ~/.steam/sdk64.');
      const after = await readInstalledCs2(paths);
      log(`CS2 server ${after.patchVersion ?? 'unknown version'} (${after.versionDate ?? '?'}).`);
    } else {
      report.step(2, total, 'Skipping CS2 update');
    }

    report.step(3, total, 'Installing MetaMod and CounterStrikeSharp');
    await installPlugins(paths, manifest, log);

    const pluginsOn = opts.pluginsEnabled !== false;
    report.step(4, total, pluginsOn ? 'Enabling MetaMod in gameinfo.gi' : 'Plugins OFF: keeping gameinfo.gi vanilla');
    const changed = await setMetamodEnabledFile(paths.gameinfo, pluginsOn);
    if (pluginsOn) log(changed ? 'gameinfo.gi patched.' : 'gameinfo.gi already contains MetaMod.');

    report.step(5, total, 'Disabling legacy plugins');
    await disableLegacyPlugins(paths, log);

    report.step(6, total, 'Copying server cfg templates');
    await restoreHostCfgs(paths, backupDir);
    await syncCfgTemplates(ctx.cfgTemplatesDir, paths.cfgDir);

    report.step(7, total, `Skins ${opts.skinsEnabled ? 'ON' : 'OFF'}`);
    if (!(await installSkinsPlugin(paths, ctx.skinsPluginDir, opts.skinsEnabled))) {
      log('PixelSkins plugin not bundled with this build: no skins.');
      await setSkinsEnabled(paths, opts.skinsEnabled);
    }
    // Skins need CounterStrikeSharp to ignore Valve's server guidelines.
    if (!(await setFollowServerGuidelines(paths.cssCoreJson, !opts.skinsEnabled))) {
      log('core.json not found yet: it is created on the first server start. Run Setup again after that if skins do not load.');
    }

    report.step(8, total, 'Done');
    await writeInstallMarker(paths, manifest);
    log(`Installed MetaMod ${manifest.metamod} and CounterStrikeSharp ${manifest.counterstrikesharp}.`);
  }, opts.backupPolicy);
}
