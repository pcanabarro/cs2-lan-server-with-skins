import { runPowerShell } from './exec.js';

export interface ProcessInfo {
  pid: number;
  commandLine: string;
}

/** The player's own CS2 client is also cs2.exe; only the dedicated server has -dedicated. */
export function isDedicatedCommandLine(commandLine: string | null | undefined): boolean {
  return /(^|\s)-dedicated(\s|$)/i.test(commandLine ?? '');
}

export function parseProcessJson(stdout: string): ProcessInfo[] {
  const text = stdout.trim();
  if (!text) return [];
  const parsed = JSON.parse(text) as unknown;
  const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ ProcessId?: number; CommandLine?: string | null }>;
  return rows
    .filter((r) => typeof r.ProcessId === 'number')
    .map((r) => ({ pid: r.ProcessId as number, commandLine: r.CommandLine ?? '' }));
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
interface Probe { servers: ProcessInfo[]; faceit: boolean }
let serverCache: { at: number; value: Promise<Probe> } | null = null;

/** One PowerShell for both questions the app keeps asking: cs2.exe processes and FACEIT. */
const PROBE_SCRIPT =
  "$p = @(Get-CimInstance Win32_Process -Filter \"Name='cs2.exe'\" | Select-Object ProcessId,CommandLine); " +
  "$f = [bool]((Get-Process FACEIT -ErrorAction SilentlyContinue) -or ((Get-Service FACEITService -ErrorAction SilentlyContinue).Status -eq 'Running')); " +
  "@{ cs2 = $p; faceit = $f } | ConvertTo-Json -Compress -Depth 3";

export function parseProbeJson(stdout: string): Probe {
  const parsed = JSON.parse(stdout.trim() || '{}') as { cs2?: unknown; faceit?: boolean };
  const rows = parsed.cs2 ? JSON.stringify(parsed.cs2) : '';
  return { servers: (rows ? parseProcessJson(rows) : []).filter((p) => isDedicatedCommandLine(p.commandLine)), faceit: parsed.faceit === true };
}

function probe(): Promise<Probe> {
  if (serverCache && Date.now() - serverCache.at < SERVER_CACHE_MS) return serverCache.value;
  const value = runPowerShell(PROBE_SCRIPT).then(({ stdout }) => {
    try {
      return parseProbeJson(stdout);
    } catch {
      return { servers: [], faceit: false };
    }
  });
  serverCache = { at: Date.now(), value };
  value.catch(() => (serverCache = null));
  return value;
}

export async function findDedicatedServers(): Promise<ProcessInfo[]> {
  return (await probe()).servers;
}

/** After starting or stopping the server: the next question gets a fresh answer. */
export function forgetServerLookup(): void {
  serverCache = null;
}

export async function stopDedicatedServers(): Promise<number> {
  const servers = await findDedicatedServers();
  if (servers.length === 0) return 0;
  const ids = servers.map((s) => s.pid).join(',');
  await runPowerShell(`Stop-Process -Id ${ids} -Force -ErrorAction SilentlyContinue`);
  forgetServerLookup();
  return servers.length;
}

/** FACEIT Anti-Cheat blocks launching the dedicated cs2.exe ("Access denied"). */
export async function isFaceitRunning(): Promise<boolean> {
  return (await probe()).faceit;
}
