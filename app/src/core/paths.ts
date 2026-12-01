import path from 'node:path';

export const DEFAULT_SERVER_DIR = 'C:\\cs2server';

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
  demoDirs: string[];
}

export function serverPaths(serverDir: string = DEFAULT_SERVER_DIR): ServerPaths {
  const csgoDir = path.join(serverDir, 'game', 'csgo');
  const addonsDir = path.join(csgoDir, 'addons');
  const cssDir = path.join(addonsDir, 'counterstrikesharp');
  const toolsDir = path.join(serverDir, 'tools');
  const steamcmdDir = path.join(toolsDir, 'steamcmd');
  return {
    serverDir,
    gameBin: path.join(serverDir, 'game', 'bin', 'win64', 'cs2.exe'),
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
    steamcmdExe: path.join(steamcmdDir, 'steamcmd.exe'),
    demoDirs: [csgoDir, path.join(csgoDir, 'replays'), path.join(addonsDir, 'metamod', 'replays')],
  };
}
