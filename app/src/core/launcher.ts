import { parseLogLine } from './live/parser.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HOST_PLATFORM, type HostPlatform, type ServerPaths } from './paths.js';
import { ensureSteamclientSdk } from './steamcmd.js';
import { runPowerShell } from './exec.js';

export type GameMode = 'competitive' | 'wingman' | 'casual' | 'deathmatch';
export type NetworkMode = 'lan' | 'internet';

export const GAME_MODES: Record<GameMode, { gameType: number; gameMode: number; label: string }> = {
  casual: { gameType: 0, gameMode: 0, label: 'Casual' },
  competitive: { gameType: 0, gameMode: 1, label: 'Competitive' },
  wingman: { gameType: 0, gameMode: 2, label: 'Wingman' },
  deathmatch: { gameType: 1, gameMode: 2, label: 'Deathmatch' },
};

export interface LaunchOptions {
  map: string;
  mode: GameMode;
  network: NetworkMode;
  hostname: string;
  rconPassword: string;
  gslt?: string | null;
  /** sv_password: what friends type to join. Empty = open server. */
  serverPassword?: string;
  skinsEnabled: boolean;
  port?: number;
  tvPort?: number;
  maxPlayers?: number;
  bots?: number;
  /** CS2 POSTs its log here (live scoreboard). */
  logUrl?: string;
}

const MAP_NAME = /^[a-z0-9_]{2,64}$/i;

export function isGameMode(value: unknown): value is GameMode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(GAME_MODES, value);
}

export function validateLaunchOptions(o: LaunchOptions): void {
  if (!MAP_NAME.test(o.map)) throw new Error(`Invalid map name: ${o.map}`);
  if (!isGameMode(o.mode)) throw new Error(`Invalid game mode: ${o.mode}`);
  if (o.network !== 'lan' && o.network !== 'internet') throw new Error(`Invalid network mode: ${o.network}`);
  if (!o.rconPassword) throw new Error('RCON password is empty.');
  if (o.serverPassword && !/^[A-Za-z0-9_.-]{1,32}$/.test(o.serverPassword)) throw new Error('Invalid server password.');
  if (o.logUrl !== undefined && !/^http:\/\/127\.0\.0\.1:\d+\/log\/[a-f0-9]+$/.test(o.logUrl)) throw new Error('Invalid log URL.');
  if (/["\r\n]/.test(o.hostname) || /["\r\n]/.test(o.rconPassword)) throw new Error('Hostname and RCON password cannot contain quotes or line breaks.');
}

/**
 * Builds the cs2.exe argument list.
 * Order matters: commands run left to right and cfg files override earlier
 * values, so hostname / rcon_password / sv_lan go AFTER the +exec calls.
 */
export function buildLaunchArgs(o: LaunchOptions, platform: HostPlatform = HOST_PLATFORM): string[] {
  validateLaunchOptions(o);
  const mode = GAME_MODES[o.mode];
  const args = [
    '-dedicated',
    '-usercon', // enable TCP remote console
    // CS2 no longer writes backup_roundNN.txt without this flag: no files = no restore points in Matches.
    '-allow_round_backup_files',
    '-port', String(o.port ?? 27015),
    '+ip', '0.0.0.0', // otherwise RCON may bind only to a virtual adapter (WSL/Hyper-V)
    '+tv_port', String(o.tvPort ?? 27020),
    '+game_type', String(mode.gameType),
    '+game_mode', String(mode.gameMode),
  ];
  if (o.maxPlayers) args.push('-maxplayers', String(o.maxPlayers));
  if (o.mode === 'deathmatch') {
    args.push(
      '+bot_quota', String(o.bots ?? 10), '+bot_quota_mode', 'normal', '+bot_auto_vacate', '1',
      '+bot_join_team', 'any', '+mp_humanteam', 'any', '+mp_autoteambalance', '1', '+mp_limitteams', '0',
    );
  }
  args.push('+map', o.map, '+exec', 'server.cfg');
  if (o.skinsEnabled) args.push('+exec', 'PixelSkins/config.cfg');
  // Linux: the engine rebuilds its command line from argv without our quotes, so values with spaces or ':'
  // (hostname, log URL) would be split. They go in a generated cfg instead (see buildLaunchCfg).
  if (platform === 'linux') args.push('+exec', LAUNCH_CFG, '+rcon_password', o.rconPassword);
  else args.push('+hostname', o.hostname, '+rcon_password', o.rconPassword);
  if (o.gslt) args.push('+sv_setsteamaccount', o.gslt);
  if (o.serverPassword) args.push('+sv_password', o.serverPassword);
  args.push('+sv_lan', o.network === 'lan' ? '1' : '0');
  if (o.logUrl && platform !== 'linux') {
    // mp_logdetail 3 logs every hit: needed for ADR on the live scoreboard.
    args.push('+log', 'on', '+mp_logdetail', '3', '+mp_logmoney', '1', '+logaddress_delall_http', '+logaddress_add_http', o.logUrl);
  }
  return args;
}

/** Linux only: cfg (in game/csgo/cfg) with the launch values that cannot travel in argv. No secrets. */
export const LAUNCH_CFG = 'lanhost_launch.cfg';

export function buildLaunchCfg(o: LaunchOptions): string {
  validateLaunchOptions(o);
  const lines = ['// Written by PixelLan Host at every start. Edits are overwritten.', `hostname "${o.hostname}"`];
  if (o.logUrl) lines.push('log on', 'mp_logdetail 3', 'mp_logmoney 1', 'logaddress_delall_http', `logaddress_add_http "${o.logUrl}"`);
  return lines.join('\n') + '\n';
}

/**
 * Join args into one Windows command line. Values never contain quotes (validated).
 * ':' is quoted too: the Source console splits unquoted words on it (breaks URLs).
 */
export function toCommandLine(args: string[]): string {
  return args.map((a) => (a === '' || /[\s:;]/.test(a) ? `"${a}"` : a)).join(' ');
}

// Start-Process (ShellExecute) gives cs2.exe a fresh console window with its own stdout,
// exactly like `start` in the old .bat. Spawning it from Node would hand it NUL handles
// (stdio: 'ignore') and the console window would stay blank.
// Values travel through env vars so nothing needs PowerShell quoting.
const START_SCRIPT = `
$ErrorActionPreference = 'Stop'
try {
  $p = Start-Process -FilePath $env:CS2_EXE -ArgumentList $env:CS2_ARGS -WorkingDirectory $env:CS2_DIR -PassThru
  Write-Output "PID=$($p.Id)"
} catch {
  Write-Output "ERR=$($_.Exception.Message)"
  if ($_.Exception.NativeErrorCode -eq 5) { Write-Output 'ACCESS_DENIED' }
}`;

/** Linux: the server's console output (no console window there). */
export function consoleLogFile(paths: ServerPaths): string {
  return path.join(paths.serverDir, 'lan-host', 'cs2-console.log');
}

/** The map being warmed up, from the server's console log. Null when a match is on, is over, or the log does not say. */
export function warmupMap(log: string): string | null {
  let map: string | null = null;
  let warmup = false;
  for (const line of log.split(/\r?\n/)) {
    if (!/^L \d/.test(line) && !/^(?:Loading|Started) map/.test(line)) continue;
    const e = parseLogLine(line);
    if (!e) continue;
    if ((e.type === 'map' || e.type === 'match_start') && e.map) map = e.map;
    if (e.type === 'warmup_start') warmup = true;
    else if (['map', 'match_start', 'round_start', 'team_win', 'game_over'].includes(e.type)) warmup = false;
  }
  return warmup ? map : null;
}

/** Reads the end of the console log of the running server (Linux only: on Windows it has its own window). */
export async function readWarmupMap(paths: ServerPaths): Promise<string | null> {
  const fh = await fs.open(consoleLogFile(paths), 'r').catch(() => null);
  if (!fh) return null;
  try {
    const { size } = await fh.stat();
    const tail = Buffer.alloc(Math.min(size, 2 * 1024 ** 2));
    const { bytesRead } = await fh.read(tail, 0, tail.length, size - tail.length);
    return warmupMap(tail.toString('utf8', 0, bytesRead));
  } finally {
    await fh.close();
  }
}

/** Linux: start the native server detached (own session), output to lan-host/cs2-console.log. */
async function launchLinux(paths: ServerPaths, options: LaunchOptions): Promise<number> {
  const args = buildLaunchArgs(options, 'linux');
  await fs.mkdir(paths.cfgDir, { recursive: true });
  await fs.writeFile(path.join(paths.cfgDir, LAUNCH_CFG), buildLaunchCfg(options), 'utf8');
  await ensureSteamclientSdk(paths).catch(() => false);
  const logFile = consoleLogFile(paths);
  await fs.mkdir(path.dirname(logFile), { recursive: true });
  // Keep the previous run's output for troubleshooting a crash.
  await fs.rename(logFile, `${logFile}.1`).catch(() => undefined);
  const out = await fs.open(logFile, 'a');
  const binDir = path.dirname(paths.gameBin);
  try {
    const child = spawn(paths.gameBin, args, {
      cwd: binDir,
      detached: true, // survives the app quitting, like the console window on Windows
      stdio: ['ignore', out.fd, out.fd],
      env: { ...process.env, LD_LIBRARY_PATH: [binDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') },
    });
    const pid = await new Promise<number>((resolve, reject) => {
      child.once('error', (err: NodeJS.ErrnoException) => reject(new Error(err.code === 'EACCES' ? `Could not start ${paths.gameBin}: permission denied (is it executable?).` : `Could not start cs2: ${err.message}`)));
      child.once('spawn', () => resolve(child.pid ?? 0));
    });
    child.unref();
    if (!pid) throw new Error('Could not start cs2: no process id.');
    return pid;
  } finally {
    await out.close();
  }
}

/** Start the dedicated server in its own console window, detached from the app. */
export async function launchServer(paths: ServerPaths, options: LaunchOptions): Promise<number> {
  await fs.access(paths.gameBin).catch(() => {
    throw new Error(`CS2 server not installed (${paths.gameBin} not found). Run Setup first.`);
  });
  if (paths.gameBin.startsWith('/')) return launchLinux(paths, options);
  const args = buildLaunchArgs(options, 'win32');
  const res = await runPowerShell(START_SCRIPT, 30_000, {
    CS2_EXE: paths.gameBin,
    CS2_ARGS: toCommandLine(args),
    CS2_DIR: paths.serverDir,
  });
  const pid = /PID=(\d+)/.exec(res.stdout);
  if (pid) return Number(pid[1]);
  if (/ACCESS_DENIED/.test(res.stdout) || /acesso negado|access is denied/i.test(res.stdout)) {
    throw new Error('Access denied when starting cs2.exe. FACEIT Anti-Cheat (or an antivirus) is blocking it.');
  }
  const msg = /ERR=(.*)/.exec(res.stdout)?.[1]?.trim() || res.stderr.trim() || 'unknown error';
  throw new Error(`Could not start cs2.exe: ${msg}`);
}
