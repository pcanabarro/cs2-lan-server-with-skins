import { runPowerShell } from './exec.js';
import path from 'node:path';
import fs from 'node:fs/promises';
import type { ServerPaths } from './paths.js';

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
  if (!exe || !path.win32.isAbsolute(exe)) return false;
  if (path.win32.normalize(exe).toLowerCase() !== path.win32.normalize(paths.gameBin).toLowerCase()) return false;
  const index = args.findIndex((a) => a.toLowerCase() === '-port');
  const actualPort = index < 0 ? 27015 : Number(args[index + 1]);
  return actualPort === port;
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

function probe(): Promise<Probe> {
  if (serverCache && (serverCache.pending || Date.now() - serverCache.at < SERVER_CACHE_MS)) return serverCache.value;
  const value = runPowerShell(PROBE_SCRIPT).then(({ stdout, code }) => {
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
  if (paths && result.unidentified?.some((p) => !p.executablePath || path.win32.normalize(p.executablePath).toLowerCase() === path.win32.normalize(paths.gameBin).toLowerCase())) throw new Error('CS2 identity could not be inspected; refusing to operate on an unknown process.');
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
  const ids = servers.map((s) => s.pid).join(',');
  const result = await runPowerShell(`$ErrorActionPreference = 'Stop'; Stop-Process -Id ${ids} -Force`);
  if (result.code !== 0) throw new Error('Could not stop this server instance.');
  forgetServerLookup();
  return servers.length;
}

/** FACEIT Anti-Cheat blocks launching the dedicated cs2.exe ("Access denied"). */
export async function isFaceitRunning(): Promise<boolean> {
  return (await probe()).faceit;
}
