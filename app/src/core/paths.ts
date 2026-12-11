import os from 'node:os';
import nodePath from 'node:path';

export type HostPlatform = 'win32' | 'linux';
/** Linux runs the native Linux dedicated server; everything else is treated as Windows. */
export const HOST_PLATFORM: HostPlatform = process.platform === 'linux' ? 'linux' : 'win32';
export const IS_LINUX = HOST_PLATFORM === 'linux';

export function defaultServerDir(platform: HostPlatform = HOST_PLATFORM): string {
  return platform === 'linux' ? nodePath.posix.join(os.homedir(), 'cs2server') : 'C:\\cs2server';
}

export const DEFAULT_SERVER_DIR = defaultServerDir();

/** A full path for the server folder on this OS (C:\\... on Windows, /... on Linux). */
export function isAbsoluteServerDir(dir: string, platform: HostPlatform = HOST_PLATFORM): boolean {
  return platform === 'linux' ? dir.startsWith('/') && !dir.includes('\0') : /^[a-z]:\\/i.test(dir);
}

/** Every filesystem location the app touches inside a CS2 dedicated server install. */
export interface ServerPaths {
  serverDir: string;
  gameBin: string;
  csgoDir: string;
  gameinfo: string;
  steamInf: string;
  cfgDir: string;
  addonsDir: string;
  cssPluginsDir: string;
  cssDisabledPluginsDir: string;
  cssCoreJson: string;
  cssLogsDir: string;
  installMarker: string;
  appManifest: string;
  toolsDir: string;
  tempDir: string;
  steamcmdDir: string;
  steamcmdExe: string;
  /** Linux: the Steam client library the server loads from ~/.steam/sdk64 (copied from steamcmd). */
  steamclientSrc?: string;
  demoDirs: string[];
}

export function serverPaths(serverDir: string = DEFAULT_SERVER_DIR, platform: HostPlatform = HOST_PLATFORM): ServerPaths {
  const linux = platform === 'linux';
  const path = linux ? nodePath.posix : nodePath.win32;
  const csgoDir = path.join(serverDir, 'game', 'csgo');
  const addonsDir = path.join(csgoDir, 'addons');
  const cssDir = path.join(addonsDir, 'counterstrikesharp');
  const toolsDir = path.join(serverDir, 'tools');
  const steamcmdDir = path.join(toolsDir, 'steamcmd');
  return {
    serverDir,
    gameBin: linux ? path.join(serverDir, 'game', 'bin', 'linuxsteamrt64', 'cs2') : path.join(serverDir, 'game', 'bin', 'win64', 'cs2.exe'),
    csgoDir,
    gameinfo: path.join(csgoDir, 'gameinfo.gi'),
    steamInf: path.join(csgoDir, 'steam.inf'),
    cfgDir: path.join(csgoDir, 'cfg'),
    addonsDir,
    cssPluginsDir: path.join(cssDir, 'plugins'),
    // CounterStrikeSharp never loads anything inside plugins/disabled.
    cssDisabledPluginsDir: path.join(cssDir, 'plugins', 'disabled'),
    cssCoreJson: path.join(cssDir, 'configs', 'core.json'),
    cssLogsDir: path.join(cssDir, 'logs'),
    installMarker: path.join(addonsDir, 'cs2-lan-host.json'),
    appManifest: path.join(serverDir, 'steamapps', 'appmanifest_730.acf'),
    toolsDir,
    tempDir: path.join(toolsDir, 'tmp'),
    steamcmdDir,
    steamcmdExe: path.join(steamcmdDir, linux ? 'steamcmd.sh' : 'steamcmd.exe'),
    ...(linux ? { steamclientSrc: path.join(steamcmdDir, 'linux64', 'steamclient.so') } : {}),
    demoDirs: [csgoDir, path.join(csgoDir, 'replays'), path.join(addonsDir, 'metamod', 'replays')],
  };
}
