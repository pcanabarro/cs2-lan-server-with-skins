import { runPowerShell } from './exec.js';
import path from 'node:path';
import fs from 'node:fs/promises';
import { IS_LINUX, type ServerPaths } from './paths.js';

export interface ProcessInfo {
  pid: number;
  commandLine: string;
  executablePath?: string;
}

/** The player's own CS2 client is also cs2.exe; only the dedicated server has -dedicated. */
export function isDedicatedCommandLine(commandLine: string | null | undefined): boolean {
  return /(^|\s)-dedicated(\s|$)/i.test(commandLine ?? '');
}

export function parseProcessJson(stdout: string): ProcessInfo[] {
  const text = stdout.trim();
  if (!text) return [];
  const parsed = JSON.parse(text) as unknown;
  const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ ProcessId?: number; CommandLine?: string | null; ExecutablePath?: string }>;
  return rows
    .filter((r) => typeof r.ProcessId === 'number')
    .map((r) => ({ pid: r.ProcessId as number, commandLine: r.CommandLine ?? '', ...(r.ExecutablePath ? { executablePath: r.ExecutablePath } : {}) }));
}

/** Fail closed: neither a different installation nor a different port belongs to this instance. */
export function belongsToServer(process: ProcessInfo, paths: Pick<ServerPaths, 'gameBin'>, port = 27015): boolean {
  if (!Number.isInteger(process.pid) || process.pid <= 0 || !isDedicatedCommandLine(process.commandLine)) return false;
  const args = [...process.commandLine.matchAll(/"([^\"]*)"|([^\s"]+)/g)].map((m) => m[1] ?? m[2]);
  const exe = process.executablePath || args[0];
  if (!exe || !sameExecutable(exe, paths.gameBin)) return false;
  const index = args.findIndex((a) => a.toLowerCase() === '-port');
  const actualPort = index < 0 ? 27015 : Number(args[index + 1]);
  return actualPort === port;
}

/** Windows paths compare case-insensitively; Linux paths (gameBin starts with /) exactly. */
export function sameExecutable(exe: string, gameBin: string): boolean {
  if (gameBin.startsWith('/')) return exe.startsWith('/') && path.posix.normalize(exe) === path.posix.normalize(gameBin);
  return path.win32.isAbsolute(exe) && path.win32.normalize(exe).toLowerCase() === path.win32.normalize(gameBin).toLowerCase();
}

/** No credentials are stored in the instance marker. Matching CIM remains the authority after restart. */
export async function rememberServer(paths: ServerPaths, pid: number, port = 27015): Promise<void> {
  const dir = path.join(paths.serverDir, 'lan-host');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'instance.json');
  await fs.writeFile(`${file}.tmp`, JSON.stringify({ pid, executable: paths.gameBin, serverDir: paths.serverDir, port }));
  await fs.rename(`${file}.tmp`, file);
}

// wmic no longer ships with Windows 11; CIM is the supported replacement.
export async function listCs2Processes(): Promise<ProcessInfo[]> {
  const { stdout } = await runPowerShell(
    "Get-CimInstance Win32_Process -Filter \"Name='cs2.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
  );
  try {
    return parseProcessJson(stdout);
  } catch {
    return [];
  }
}

/**
 * Every part of the app asks "is the server running?" (status every 5 s, the live match page every 2 s,
 * the live watcher, the friends page). Each answer costs a PowerShell process (~0.4 s), so they share one
 * lookup, cached for SERVER_CACHE_MS; concurrent callers wait for the same lookup.
 */
const SERVER_CACHE_MS = 3000;
interface Probe { servers: ProcessInfo[]; faceit: boolean; unidentified?: ProcessInfo[] }
let serverCache: { at: number; value: Promise<Probe>; pending: boolean } | null = null;

/** One PowerShell for both questions the app keeps asking: cs2.exe processes and FACEIT. */
const PROBE_SCRIPT =
  "$p = @(Get-CimInstance Win32_Process -Filter \"Name='cs2.exe'\" | Select-Object ProcessId,CommandLine,ExecutablePath); " +
  "$f = [bool]((Get-Process FACEIT -ErrorAction SilentlyContinue) -or ((Get-Service FACEITService -ErrorAction SilentlyContinue).Status -eq 'Running')); " +
  "@{ cs2 = $p; faceit = $f } | ConvertTo-Json -Compress -Depth 3";

export function parseProbeJson(stdout: string): Probe {
  const parsed = JSON.parse(stdout.trim() || '{}') as { cs2?: unknown; faceit?: boolean };
  if (parsed.cs2 === undefined || typeof parsed.faceit !== 'boolean') throw new Error('Incomplete process probe.');
  const rows = parsed.cs2 ? JSON.stringify(parsed.cs2) : '';
  const processes = rows ? parseProcessJson(rows) : [];
  const unidentified = processes.filter((p) => !p.commandLine.trim());
  return { servers: processes.filter((p) => isDedicatedCommandLine(p.commandLine)), faceit: parsed.faceit === true, ...(unidentified.length ? { unidentified } : {}) };
}

/** argv (NUL-separated /proc/<pid>/cmdline) as one command line, quoting args with spaces. */
export function procCmdline(raw: string): string {
  return raw.split('\0').filter((a, i, all) => a !== '' || i < all.length - 1).map((a) => (/\s/.test(a) || a === '' ? `"${a}"` : a)).join(' ');
}

/** Linux: cs2 processes from /proc (comm is "cs2"). No FACEIT on Linux. */
async function probeLinux(procDir = '/proc'): Promise<Probe> {
  const processes: ProcessInfo[] = [];
  for (const name of await fs.readdir(procDir)) {
    if (!/^\d+$/.test(name)) continue;
    const dir = path.join(procDir, name);
    const comm = (await fs.readFile(path.join(dir, 'comm'), 'utf8').catch(() => '')).trim();
    if (comm !== 'cs2') continue;
    const raw = await fs.readFile(path.join(dir, 'cmdline'), 'utf8').catch(() => '');
    // exe is unreadable for other users' processes: belongsToServer then falls back to argv[0].
    const exe = await fs.readlink(path.join(dir, 'exe')).catch(() => '');
    processes.push({ pid: Number(name), commandLine: procCmdline(raw), ...(exe ? { executablePath: exe.replace(/ \(deleted\)$/, '') } : {}) });
  }
  const unidentified = processes.filter((p) => !p.commandLine.trim());
  return { servers: processes.filter((p) => isDedicatedCommandLine(p.commandLine)), faceit: false, ...(unidentified.length ? { unidentified } : {}) };
}

function probe(): Promise<Probe> {
  if (serverCache && (serverCache.pending || Date.now() - serverCache.at < SERVER_CACHE_MS)) return serverCache.value;
  const value = IS_LINUX ? probeLinux() : runPowerShell(PROBE_SCRIPT).then(({ stdout, code }) => {
    if (code !== 0 || !stdout.trim()) throw new Error('Could not inspect CS2 processes.');
    return parseProbeJson(stdout);
  });
  serverCache = { at: Date.now(), value, pending: true };
  value.then(() => { if (serverCache?.value === value) { serverCache.pending = false; serverCache.at = Date.now(); } }, () => undefined);
  value.catch(() => { if (serverCache?.value === value) serverCache = null; });
  return value;
}

export async function findDedicatedServers(paths?: Pick<ServerPaths, 'gameBin'>, port = 27015): Promise<ProcessInfo[]> {
  const result = await probe();
  // Linux: /proc/<pid>/exe is the resolved path, so compare against the resolved gameBin too.
  if (paths && paths.gameBin.startsWith('/')) paths = { gameBin: await fs.realpath(paths.gameBin).catch(() => paths!.gameBin) };
  if (paths && result.unidentified?.some((p) => !p.executablePath || sameExecutable(p.executablePath, paths!.gameBin))) throw new Error('CS2 identity could not be inspected; refusing to operate on an unknown process.');
  const servers = result.servers;
  return paths ? servers.filter((p) => belongsToServer(p, paths, port)) : servers;
}

/** After starting or stopping the server: the next question gets a fresh answer. */
export function forgetServerLookup(): void {
  serverCache = null;
}

export async function stopDedicatedServers(paths: Pick<ServerPaths, 'gameBin'>, port = 27015): Promise<number> {
  forgetServerLookup();
  const servers = await findDedicatedServers(paths, port);
  if (servers.length === 0) return 0;
  if (IS_LINUX) await stopLinux(servers.map((s) => s.pid));
  else {
    const ids = servers.map((s) => s.pid).join(',');
    const result = await runPowerShell(`$ErrorActionPreference = 'Stop'; Stop-Process -Id ${ids} -Force`);
    if (result.code !== 0) throw new Error('Could not stop this server instance.');
  }
  forgetServerLookup();
  return servers.length;
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** SIGTERM, then SIGKILL whatever is still alive after 10 s. */
async function stopLinux(pids: number[]): Promise<void> {
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ } }
  for (let i = 0; i < 40 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 250));
  for (const pid of pids.filter(alive)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  for (let i = 0; i < 20 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 250));
  if (pids.some(alive)) throw new Error('Could not stop this server instance.');
}

/** FACEIT Anti-Cheat blocks launching the dedicated cs2.exe ("Access denied"). */
export async function isFaceitRunning(): Promise<boolean> {
  return (await probe()).faceit;
}
