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

export async function findDedicatedServers(): Promise<ProcessInfo[]> {
  return (await listCs2Processes()).filter((p) => isDedicatedCommandLine(p.commandLine));
}

export async function stopDedicatedServers(): Promise<number> {
  const servers = await findDedicatedServers();
  if (servers.length === 0) return 0;
  const ids = servers.map((s) => s.pid).join(',');
  await runPowerShell(`Stop-Process -Id ${ids} -Force -ErrorAction SilentlyContinue`);
  return servers.length;
}

/** FACEIT Anti-Cheat blocks launching the dedicated cs2.exe ("Access denied"). */
export async function isFaceitRunning(): Promise<boolean> {
  const { stdout } = await runPowerShell(
    "if ((Get-Process FACEIT -ErrorAction SilentlyContinue) -or ((Get-Service FACEITService -ErrorAction SilentlyContinue).Status -eq 'Running')) { 'FACEIT' }",
  );
  return stdout.includes('FACEIT');
}
