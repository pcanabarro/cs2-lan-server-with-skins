import fs from 'node:fs/promises';
import type { ServerPaths } from './paths.js';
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
  if (o.logUrl !== undefined && !/^http:\/\/127\.0\.0\.1:\d+\/log\/[a-f0-9]+$/.test(o.logUrl)) throw new Error('Invalid log URL.');
  if (/["\r\n]/.test(o.hostname) || /["\r\n]/.test(o.rconPassword)) throw new Error('Hostname and RCON password cannot contain quotes or line breaks.');
}

/**
 * Builds the cs2.exe argument list.
 * Order matters: commands run left to right and cfg files override earlier
 * values, so hostname / rcon_password / sv_lan go AFTER the +exec calls.
 */
export function buildLaunchArgs(o: LaunchOptions): string[] {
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
  if (o.skinsEnabled) args.push('+exec', 'InventorySimulator/config.cfg');
  args.push('+hostname', o.hostname, '+rcon_password', o.rconPassword);
  if (o.gslt) args.push('+sv_setsteamaccount', o.gslt);
  args.push('+sv_lan', o.network === 'lan' ? '1' : '0');
  if (o.logUrl) {
    // mp_logdetail 3 logs every hit: needed for ADR on the live scoreboard.
    args.push('+log', 'on', '+mp_logdetail', '3', '+mp_logmoney', '1', '+logaddress_delall_http', '+logaddress_add_http', o.logUrl);
  }
  return args;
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

/** Start the dedicated server in its own console window, detached from the app. */
export async function launchServer(paths: ServerPaths, options: LaunchOptions): Promise<number> {
  await fs.access(paths.gameBin).catch(() => {
    throw new Error(`CS2 server not installed (${paths.gameBin} not found). Run Setup first.`);
  });
  const args = buildLaunchArgs(options);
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
