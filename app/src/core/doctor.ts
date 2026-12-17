import fs from 'node:fs/promises';
import path from 'node:path';
import { setFollowServerGuidelines, stripRconPassword, stripRconPasswordInFile } from './cfg.js';
import { readMetamodEnabled, setMetamodEnabledFile } from './gameinfo.js';
import type { PluginManifest } from './manifest.js';
import { HOST_PLATFORM, IS_LINUX, type HostPlatform, type ServerPaths } from './paths.js';
import { disableLegacyPlugins, isSkinsPluginActive, LEGACY_PLUGINS, readInstallMarker, setSkinsEnabled, type InstallMarker } from './plugins.js';
import { createLatestPlugins, newerPlugins, PLUGIN_NAMES, type LatestPlugins } from './pluginReleases.js';
import { installSkinsPlugin } from './skinsPlugin.js';
import { findDedicatedServers, isFaceitRunning } from './processes.js';
import type { Settings } from './settings.js';
import { readInstalledCs2, type InstalledCs2 } from './steamcmd.js';
import {
  addFirewallRuleElevated,
  addLiveFirewallRuleElevated,
  checkCs2UpToDate,
  compareVersions,
  firewallAllowsProgram,
  freeDiskBytes,
  hasSteamcmdLibs,
  installSteamcmdLibsElevated,
  portOwners,
  stopFaceitElevated,
  type PortOwner,
  type UpToDateResult,
} from './system.js';

export type CheckStatus = 'ok' | 'warn' | 'error' | 'skip';

/**
 * auto      safe file fix, applied by "Verificar e corrigir" and before every start
 * setup     needs the Setup job (plugins only)
 * setup-cs2 needs the Setup job with steamcmd
 * elevated  needs Administrator (UAC prompt): only on an explicit click
 * setting   flips a setting the user can flip back
 */
export type FixKind = 'auto' | 'setup' | 'setup-cs2' | 'elevated' | 'setting';

export interface CheckResult {
  id: string;
  title: string;
  status: CheckStatus;
  message: string;
  fix?: { kind: FixKind; label: string };
  /** Worth reading although nothing is wrong (the CLI prints the message of these too). */
  info?: boolean;
  /** The server cannot start while this check fails. */
  blocksStart?: boolean;
}

export interface DoctorInput {
  paths: ServerPaths;
  settings: Settings;
  hasGslt: boolean;
  manifest: PluginManifest;
  port?: number;
  /** The process serving the live scoreboard (electron.exe / node.exe) and its port. */
  live?: { exe: string; port: number };
  /** Defaults to the OS the app runs on. */
  platform?: HostPlatform;
}

/** Everything the doctor reads from the machine. Swappable in tests. */
export interface DoctorProbes {
  freeDiskBytes(dir: string): Promise<number | null>;
  readInstalledCs2(paths: ServerPaths): Promise<InstalledCs2>;
  serverVersion(paths: ServerPaths): Promise<string | null>;
  checkCs2UpToDate(serverVersion: string): Promise<UpToDateResult | null>;
  readInstallMarker(paths: ServerPaths): Promise<InstallMarker | null>;
  readMetamodEnabled(gameinfo: string): Promise<boolean | null>;
  isFaceitRunning(): Promise<boolean>;
  dedicatedServerPids(paths: ServerPaths): Promise<number[]>;
  portOwners(port: number): Promise<PortOwner[]>;
  firewallAllowsProgram(exe: string, protocol?: 'UDP' | 'TCP', port?: number): Promise<boolean | null>;
  cfgFilesWithRcon(cfgDir: string): Promise<string[]>;
  followsGuidelines(coreJson: string): Promise<boolean | null>;
  activeLegacyPlugins(paths: ServerPaths): Promise<string[]>;
  isSkinsPluginActive(paths: ServerPaths): Promise<boolean>;
  /** Linux only: steamcmd's 32-bit libraries. null = not applicable (Windows). */
  steamcmdLibs?(): Promise<boolean | null>;
  /** Newest plugin versions published by their authors. */
  latestPlugins?(): Promise<LatestPlugins>;
}

const GB = 1024 ** 3;
export const FULL_INSTALL_BYTES = 80 * GB;
export const UPDATE_HEADROOM_BYTES = 10 * GB;

export const realProbes: DoctorProbes = {
  freeDiskBytes,
  readInstalledCs2,
  serverVersion: async (paths) => {
    // PatchVersion (1.42.0.1), not ServerVersion (2000951): Steam answers "up to date" to any number that high.
    const text = await fs.readFile(paths.steamInf, 'utf8').catch(() => '');
    return text.match(/^PatchVersion=([\d.]+)/m)?.[1] ?? null;
  },
  checkCs2UpToDate: (v) => checkCs2UpToDate(v),
  readInstallMarker,
  readMetamodEnabled,
  isFaceitRunning,
  dedicatedServerPids: async (paths) => (await findDedicatedServers(paths)).map((s) => s.pid),
  portOwners,
  firewallAllowsProgram,
  cfgFilesWithRcon: async (cfgDir) => {
    const hits: string[] = [];
    for (const file of await listCfgFiles(cfgDir)) {
      const text = await fs.readFile(file, 'utf8').catch(() => '');
      if (stripRconPassword(text).changed) hits.push(file);
    }
    return hits;
  },
  followsGuidelines: async (coreJson) => {
    try {
      const json = JSON.parse((await fs.readFile(coreJson, 'utf8')).replace(/^﻿/, '')) as { FollowCS2ServerGuidelines?: boolean };
      return json.FollowCS2ServerGuidelines !== false;
    } catch {
      return null;
    }
  },
  activeLegacyPlugins: async (paths) => {
    const active: string[] = [];
    for (const name of LEGACY_PLUGINS) {
      if (await fs.access(path.join(paths.cssPluginsDir, name)).then(() => true, () => false)) active.push(name);
    }
    return active;
  },
  isSkinsPluginActive,
  steamcmdLibs: async () => (IS_LINUX ? hasSteamcmdLibs() : null),
  latestPlugins: createLatestPlugins(),
};

/** cfg/*.cfg plus one level of sub folders (cfg/PixelSkins/config.cfg). */
async function listCfgFiles(cfgDir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(cfgDir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const full = path.join(cfgDir, e.name);
    if (e.isFile() && e.name.endsWith('.cfg')) out.push(full);
    if (e.isDirectory()) {
      for (const sub of await fs.readdir(full, { withFileTypes: true }).catch(() => [])) {
        if (sub.isFile() && sub.name.endsWith('.cfg')) out.push(path.join(full, sub.name));
      }
    }
  }
  return out;
}

const formatGb = (bytes: number) => `${(bytes / GB).toFixed(0)} GB`;

/** Runs every check. Never throws: a probe that fails becomes a "skip". */
export async function runDoctor(input: DoctorInput, probes: DoctorProbes = realProbes): Promise<CheckResult[]> {
  const { paths, settings, manifest } = input;
  const port = input.port ?? 27015;
  const safe = <T>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

  const [cs2, free, faceit, pids, owners, marker, metamodOn, rconFiles, follows, legacy, skinsActive, firewall, serverVersion] =
    await Promise.all([
      safe(probes.readInstalledCs2(paths), { installed: false, patchVersion: null, versionDate: null, buildId: null }),
      safe(probes.freeDiskBytes(paths.serverDir), null),
      safe(probes.isFaceitRunning(), false),
      safe(probes.dedicatedServerPids(paths), [] as number[]),
      safe(probes.portOwners(port), [] as PortOwner[]),
      safe(probes.readInstallMarker(paths), null),
      safe(probes.readMetamodEnabled(paths.gameinfo), null),
      safe(probes.cfgFilesWithRcon(paths.cfgDir), [] as string[]),
      safe(probes.followsGuidelines(paths.cssCoreJson), null),
      safe(probes.activeLegacyPlugins(paths), [] as string[]),
      safe(probes.isSkinsPluginActive(paths), false),
      safe(probes.firewallAllowsProgram(paths.gameBin), null),
      safe(probes.serverVersion(paths), null),
    ]);
  const steamLibs = probes.steamcmdLibs ? await safe(probes.steamcmdLibs(), null) : null;
  const liveFirewall = input.live ? await safe(probes.firewallAllowsProgram(input.live.exe, 'TCP', input.live.port), null) : null;
  const upToDate = cs2.installed && serverVersion ? await safe(probes.checkCs2UpToDate(serverVersion), null) : null;

  const latest = cs2.installed && settings.pluginsEnabled && probes.latestPlugins ? await safe(probes.latestPlugins(), null) : null;

  const results: CheckResult[] = [];
  const add = (r: CheckResult) => results.push(r);

  // --- machine ---
  if (free === null) {
    add({ id: 'disk', title: 'Disk space', status: 'skip', message: 'Could not read free space.' });
  } else {
    const need = cs2.installed ? UPDATE_HEADROOM_BYTES : FULL_INSTALL_BYTES;
    add({
      id: 'disk',
      title: 'Disk space',
      status: free >= need ? 'ok' : cs2.installed ? 'warn' : 'error',
      message: free >= need
        ? `${formatGb(free)} free.`
        : `${formatGb(free)} free, ${cs2.installed ? 'CS2 updates' : 'the CS2 server install'} need about ${formatGb(need)}. Free up space or pick another server folder in Settings.`,
    });
  }

  if (steamLibs === false) {
    add({
      id: 'steamcmd-libs', title: 'steamcmd (32-bit libraries)', status: cs2.installed ? 'warn' : 'error',
      message: 'steamcmd needs the 32-bit libgcc (Debian/Ubuntu: lib32gcc-s1) to install and update the CS2 server.',
      fix: { kind: 'elevated', label: 'Install lib32gcc-s1 (admin)' },
    });
  } else if (steamLibs === true) {
    add({ id: 'steamcmd-libs', title: 'steamcmd (32-bit libraries)', status: 'ok', message: 'Installed.' });
  }

  // FACEIT does not exist on Linux.
  if ((input.platform ?? HOST_PLATFORM) !== 'linux') add(faceit
    ? {
        id: 'faceit', title: 'FACEIT Anti-Cheat', status: 'error', blocksStart: true,
        message: 'FACEIT is running and blocks the dedicated server ("Access denied").',
        fix: { kind: 'elevated', label: 'Stop FACEIT (admin)' },
      }
    : { id: 'faceit', title: 'FACEIT Anti-Cheat', status: 'ok', message: 'Not running.' });

  // --- CS2 server ---
  if (!cs2.installed) {
    add({
      id: 'cs2-installed', title: 'CS2 server', status: 'error', blocksStart: true,
      message: `Not installed in ${paths.serverDir}.`,
      fix: { kind: 'setup-cs2', label: 'Install (~70 GB)' },
    });
  } else {
    add({ id: 'cs2-installed', title: 'CS2 server', status: 'ok', message: `Installed: ${cs2.patchVersion ?? '?'} (${cs2.versionDate ?? '?'}).` });
    if (upToDate === null) {
      add({ id: 'cs2-update', title: 'CS2 server version', status: 'skip', message: 'Could not ask Steam (offline?).' });
    } else if (upToDate.upToDate) {
      add({ id: 'cs2-update', title: 'CS2 server version', status: 'ok', message: 'Up to date.' });
    } else {
      add({
        id: 'cs2-update', title: 'CS2 server version', status: 'error',
        message: `Outdated: Steam requires ${upToDate.requiredVersion ?? 'a newer build'}. Players with an updated game cannot join.`,
        fix: { kind: 'setup-cs2', label: 'Update CS2 server' },
      });
    }
  }

  // --- plugins ---
  if (!settings.pluginsEnabled) {
    add({
      id: 'plugins', title: 'Plugins', status: 'warn',
      message: 'Plugins are OFF: the server runs vanilla (no skins).',
      fix: { kind: 'setting', label: 'Turn plugins on' },
    });
  } else if (cs2.installed) {
    if (!marker) {
      add({ id: 'plugins', title: 'Plugins', status: 'error', message: 'MetaMod / CounterStrikeSharp not installed by the app yet.', fix: { kind: 'setup', label: 'Install plugins' } });
    } else {
      const stale = (['metamod', 'counterstrikesharp'] as const).filter((k) => marker[k] !== manifest[k]);
      add(stale.length
        ? {
            id: 'plugins', title: 'Plugins', status: 'warn',
            message: `New verified versions available: ${stale.map((k) => `${k} ${marker[k]} → ${manifest[k]}`).join(', ')}.`,
            fix: { kind: 'setup', label: 'Update plugins' },
          }
        : { id: 'plugins', title: 'Plugins', status: 'ok', message: `MetaMod ${marker.metamod}, CSS ${marker.counterstrikesharp}.` });
    }
    // Information only: the app installs the versions verified in the manifest, never an untested release.
    if (latest) {
      const newer = newerPlugins(manifest, latest);
      const unknown = Object.values(latest).some((v) => !v);
      if (newer.length) {
        add({
          id: 'plugins-latest', title: 'New plugin releases', status: 'ok', info: true,
          message: `Newer releases are out: ${newer.map((k) => `${PLUGIN_NAMES[k]} ${manifest[k]} → ${latest[k]}`).join(', ')}. ` +
            'Not verified with PixelLan yet: the app offers them once they are.',
        });
      } else {
        add(unknown
          ? { id: 'plugins-latest', title: 'New plugin releases', status: 'skip', message: 'Could not check every plugin (offline?).' }
          : { id: 'plugins-latest', title: 'New plugin releases', status: 'ok', message: 'The verified versions are the newest ones.' });
      }
    }
    // Patch day: CS2 moved ahead of the versions known to work.
    if (cs2.patchVersion && manifest.cs2PatchVersion && compareVersions(cs2.patchVersion, manifest.cs2PatchVersion) > 0) {
      add({
        id: 'plugins-compat', title: 'Plugin compatibility', status: 'warn',
        message: `CS2 ${cs2.patchVersion} is newer than the version the plugins were verified on (${manifest.cs2PatchVersion}). ` +
          'If the server crashes or skins do not load, run without plugins until the manifest is updated.',
        fix: { kind: 'setting', label: 'Run without plugins' },
      });
    }
  }

  if (cs2.installed && metamodOn !== null && metamodOn !== settings.pluginsEnabled) {
    add({
      id: 'gameinfo', title: 'gameinfo.gi', status: 'error',
      message: settings.pluginsEnabled
        ? 'MetaMod search path missing (CS2 updates reset this file): no plugin will load.'
        : 'MetaMod is still enabled although plugins are OFF.',
      fix: { kind: 'auto', label: 'Fix gameinfo.gi' },
    });
  } else if (cs2.installed && metamodOn !== null) {
    add({ id: 'gameinfo', title: 'gameinfo.gi', status: 'ok', message: settings.pluginsEnabled ? 'MetaMod enabled.' : 'Vanilla.' });
  }

  if (settings.pluginsEnabled && marker) {
    if (skinsActive !== settings.skinsEnabled) {
      add({ id: 'skins', title: 'Skins', status: 'warn', message: `Setting is ${settings.skinsEnabled ? 'ON' : 'OFF'} but the plugin is ${skinsActive ? 'active' : 'inactive'}.`, fix: { kind: 'auto', label: 'Apply' } });
    } else {
      add({ id: 'skins', title: 'Skins', status: 'ok', message: settings.skinsEnabled ? 'ON (!ws in chat).' : 'OFF.' });
    }
    if (follows !== null && follows === settings.skinsEnabled) {
      add({
        id: 'guidelines', title: 'CounterStrikeSharp guidelines', status: 'warn',
        message: settings.skinsEnabled ? 'FollowCS2ServerGuidelines is true: skins are blocked.' : 'FollowCS2ServerGuidelines should be true with skins OFF.',
        fix: { kind: 'auto', label: 'Fix core.json' },
      });
    }
    if (legacy.length) {
      add({ id: 'legacy', title: 'Legacy plugins', status: 'warn', message: `${legacy.join(', ')} crash with current CS2.`, fix: { kind: 'auto', label: 'Disable them' } });
    }
  }

  add(rconFiles.length
    ? {
        id: 'rcon-cfg', title: 'RCON password', status: 'error',
        message: `rcon_password set in ${rconFiles.map((f) => path.basename(f)).join(', ')}: it overrides the app's password and the panel commands fail.`,
        fix: { kind: 'auto', label: 'Remove it' },
      }
    : { id: 'rcon-cfg', title: 'RCON password', status: 'ok', message: settings.rconPassword ? 'Managed by the app.' : 'Will be generated.' });

  // --- network ---
  const foreign = owners.filter((o) => !pids.includes(o.pid));
  add(foreign.length
    ? {
        id: 'port', title: `Port ${port}`, status: 'error', blocksStart: true,
        message: `In use by ${[...new Set(foreign.map((o) => `${o.name} (PID ${o.pid}, ${o.protocol})`))].join(', ')}. Close it before starting.`,
      }
    : { id: 'port', title: `Port ${port}`, status: 'ok', message: pids.length ? 'Used by the running server.' : 'Free.' });

  if (cs2.installed && firewall !== null) {
    add(firewall
      ? { id: 'firewall', title: 'Windows Firewall', status: 'ok', message: 'cs2.exe is allowed.' }
      : {
          id: 'firewall', title: 'Windows Firewall', status: 'warn',
          message: 'No inbound rule for the server cs2.exe: friends may not be able to connect.',
          fix: { kind: 'elevated', label: 'Allow cs2.exe (admin)' },
        });
  }

  if (input.live && liveFirewall === false) {
    add({
      id: 'live-firewall', title: 'Friends page', status: 'warn',
      message: `Windows Firewall may block port ${input.live.port}: friends could not open the join page / scoreboard.`,
      fix: { kind: 'elevated', label: 'Allow on LAN (admin)' },
    });
  } else if (input.live && liveFirewall) {
    add({ id: 'live-firewall', title: 'Friends page', status: 'ok', message: `Reachable from the LAN on port ${input.live.port}.` });
  }

  if (settings.network === 'internet') {
    if (!input.hasGslt) {
      add({ id: 'gslt', title: 'Steam token', status: 'warn', message: 'Internet mode without a Steam token: players outside your LAN will be rejected. Add it in Settings.' });
    }
    if (settings.serverPassword) add({ id: 'server-password', title: 'Server password', status: 'ok', message: 'Friends need the password to join.' });
    else add({ id: 'server-password', title: 'Server password', status: 'warn', message: 'No server password: anyone on the internet can join. Set one in Settings.' });
    if (settings.skinsEnabled && settings.pluginsEnabled) {
      add({
        id: 'internet-skins', title: 'Skins on the internet', status: 'warn',
        message: 'Skins break Valve server guidelines: in internet mode your Steam token may be banned.',
        fix: { kind: 'setting', label: 'Turn skins off' },
      });
    }
  }

  return results;
}

export interface FixContext {
  paths: ServerPaths;
  settings: Settings;
  live?: { exe: string; port: number };
  /** Built PixelSkins plugin shipped with the app. */
  skinsPluginDir?: string;
  updateSettings(patch: Partial<Settings>): Promise<unknown>;
}

/** Applies a non-setup fix. Returns a message for the UI. Setup fixes are handled by the caller. */
export async function applyFix(id: string, ctx: FixContext): Promise<string> {
  const { paths, settings } = ctx;
  switch (id) {
    case 'gameinfo':
      await setMetamodEnabledFile(paths.gameinfo, settings.pluginsEnabled);
      return settings.pluginsEnabled ? 'MetaMod re-enabled in gameinfo.gi.' : 'gameinfo.gi restored to vanilla.';
    case 'rcon-cfg': {
      const files = await realProbes.cfgFilesWithRcon(paths.cfgDir);
      for (const f of files) await stripRconPasswordInFile(f);
      return `Removed rcon_password from ${files.length} file(s).`;
    }
    case 'skins':
      if (!(await installSkinsPlugin(paths, ctx.skinsPluginDir, settings.skinsEnabled))) await setSkinsEnabled(paths, settings.skinsEnabled);
      return `Skins ${settings.skinsEnabled ? 'enabled' : 'disabled'}.`;
    case 'guidelines':
      await setFollowServerGuidelines(paths.cssCoreJson, !settings.skinsEnabled);
      return 'core.json updated.';
    case 'legacy':
      await disableLegacyPlugins(paths, () => undefined);
      return 'Legacy plugins moved to plugins/disabled.';
    case 'steamcmd-libs':
      if (!(await installSteamcmdLibsElevated())) throw new Error('Administrator permission was refused (or apt-get failed).');
      return '32-bit libraries installed.';
    case 'faceit':
      if (!(await stopFaceitElevated())) throw new Error('Administrator permission was refused.');
      return 'FACEIT stopped.';
    case 'firewall':
      if (!(await addFirewallRuleElevated(paths.gameBin))) throw new Error('Administrator permission was refused.');
      return 'Firewall rule created.';
    case 'live-firewall':
      if (!ctx.live) throw new Error('Live scoreboard is not running.');
      if (!(await addLiveFirewallRuleElevated(ctx.live.exe, ctx.live.port))) throw new Error('Administrator permission was refused.');
      return 'Firewall rule created for the live scoreboard.';
    case 'plugins':
      if (settings.pluginsEnabled) throw new Error('This fix runs Setup.');
      await ctx.updateSettings({ pluginsEnabled: true });
      await setMetamodEnabledFile(paths.gameinfo, true);
      return 'Plugins turned on.';
    case 'plugins-compat':
      await ctx.updateSettings({ pluginsEnabled: false });
      await setMetamodEnabledFile(paths.gameinfo, false);
      return 'Plugins turned off: the server runs vanilla until you turn them on again.';
    case 'internet-skins':
      await ctx.updateSettings({ skinsEnabled: false });
      await setSkinsEnabled(paths, false);
      await setFollowServerGuidelines(paths.cssCoreJson, true);
      return 'Skins turned off.';
    default:
      throw new Error(`No automatic fix for "${id}".`);
  }
}

/** Applies every "auto" fix in the results (safe file fixes). Returns the messages. */
export async function applyAutoFixes(results: CheckResult[], ctx: FixContext): Promise<string[]> {
  const messages: string[] = [];
  for (const r of results) {
    if (r.status !== 'ok' && r.fix?.kind === 'auto') messages.push(await applyFix(r.id, ctx));
  }
  return messages;
}
