import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { encodePowerShell, runPowerShell } from './exec.js';
import { IS_LINUX } from './paths.js';

/** Free bytes on the drive that holds `dir` (walks up to the first folder that exists). */
export async function freeDiskBytes(dir: string): Promise<number | null> {
  let current = path.resolve(dir);
  for (;;) {
    try {
      const s = await fs.statfs(current);
      return s.bavail * s.bsize;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
}

export interface UpToDateResult {
  upToDate: boolean;
  requiredVersion: string | null;
}

/**
 * Asks Steam whether a server build is current (same check the CS2 server does at boot).
 * `serverVersion` is PatchVersion (1.42.0.1) from game/csgo/steam.inf. Returns null when offline.
 */
export async function checkCs2UpToDate(
  serverVersion: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5000,
): Promise<UpToDateResult | null> {
  try {
    const url = `https://api.steampowered.com/ISteamApps/UpToDateCheck/v1/?appid=730&version=${encodeURIComponent(serverVersion)}`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return parseUpToDateResponse(await res.json());
  } catch {
    return null;
  }
}

export function parseUpToDateResponse(body: unknown): UpToDateResult | null {
  const r = (body as { response?: { success?: boolean; up_to_date?: boolean; message?: string } })?.response;
  if (!r?.success || typeof r.up_to_date !== 'boolean') return null;
  // message looks like "Server version required: 1.42.0.2"
  const required = r.message?.match(/(\d+\.\d+\.\d+\.\d+)/)?.[1] ?? null;
  return { upToDate: r.up_to_date, requiredVersion: required };
}

/** Compares dotted versions ("1.42.0.1"). Negative when a < b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export interface PortOwner {
  pid: number;
  name: string;
  protocol: 'UDP' | 'TCP';
}

/** Processes holding the game port (UDP) or listening on it (TCP, RCON). */
export async function portOwners(port: number): Promise<PortOwner[]> {
  if (IS_LINUX) return portOwnersLinux(port);
  const script = `
$rows = @()
foreach ($e in @(Get-NetUDPEndpoint -LocalPort ${port} -ErrorAction SilentlyContinue)) { $rows += [pscustomobject]@{ pid = $e.OwningProcess; protocol = 'UDP' } }
foreach ($e in @(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue)) { $rows += [pscustomobject]@{ pid = $e.OwningProcess; protocol = 'TCP' } }
$rows | ForEach-Object { $_ | Add-Member name ((Get-Process -Id $_.pid -ErrorAction SilentlyContinue).ProcessName) -PassThru } | ConvertTo-Json -Compress`;
  const { stdout } = await runPowerShell(script, 20_000);
  return parsePortOwners(stdout);
}

function run(file: string, args: string[], timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve) => execFile(file, args, { timeout: timeoutMs }, (_err, stdout) => resolve(String(stdout ?? ''))));
}

/**
 * Lines of `ss -H -lnp -u|-t`: "UNCONN 0 0 0.0.0.0:27015 0.0.0.0:* users:(("cs2",pid=123,fd=5))".
 * Sockets of other users show no process (pid 0, name "?").
 */
export function parseSsOwners(stdout: string, port: number, protocol: 'UDP' | 'TCP'): PortOwner[] {
  const out: PortOwner[] = [];
  for (const line of stdout.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5) continue;
    const local = cols[3];
    if (Number(local.slice(local.lastIndexOf(':') + 1)) !== port) continue;
    const users = [...line.matchAll(/\("([^"]*)",pid=(\d+)/g)];
    if (!users.length) out.push({ pid: 0, name: '?', protocol });
    for (const u of users) out.push({ pid: Number(u[2]), name: u[1], protocol });
  }
  return out;
}

async function portOwnersLinux(port: number): Promise<PortOwner[]> {
  const [udp, tcp] = await Promise.all([run('ss', ['-H', '-lnpu']), run('ss', ['-H', '-lnpt'])]);
  return [...parseSsOwners(udp, port, 'UDP'), ...parseSsOwners(tcp, port, 'TCP')];
}

/**
 * Linux: steamcmd is a 32-bit program and needs the i386 libgcc (Ubuntu/Debian: lib32gcc-s1).
 * true = present, false = missing.
 */
export async function hasSteamcmdLibs(): Promise<boolean> {
  const any = async (files: string[]) => {
    for (const file of files) if (await fs.access(file).then(() => true, () => false)) return true;
    return false;
  };
  // The 32-bit loader (libc6-i386) and libgcc_s (lib32gcc-s1): without the loader steamcmd fails with
  // "cannot execute: required file not found".
  return (await any(['/lib/ld-linux.so.2', '/lib32/ld-linux.so.2', '/usr/lib32/ld-linux.so.2']))
    && (await any(['/usr/lib32/libgcc_s.so.1', '/lib/i386-linux-gnu/libgcc_s.so.1', '/usr/lib/i386-linux-gnu/libgcc_s.so.1', '/lib32/libgcc_s.so.1']));
}

export const STEAMCMD_LIBS_HELP = 'steamcmd is a 32-bit program and the 32-bit libraries are missing. Install them (Debian/Ubuntu: sudo apt install lib32gcc-s1 lib32stdc++6, or the fix in Health & updates) and run Setup again.';

/** Ubuntu/Debian: installs steamcmd's 32-bit libraries through pkexec (graphical password prompt). */
export async function installSteamcmdLibsElevated(): Promise<boolean> {
  if (!(await fs.access('/usr/bin/apt-get').then(() => true, () => false))) throw new Error('Install the 32-bit libgcc for steamcmd with your package manager (Debian/Ubuntu: lib32gcc-s1).');
  return runElevatedLinux('dpkg --add-architecture i386 && apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y lib32gcc-s1 lib32stdc++6');
}

/** Runs a shell script as root through pkexec. Returns false when the prompt was refused. */
export function runElevatedLinux(script: string, timeoutMs = 600_000): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('pkexec', ['/bin/sh', '-c', script], { timeout: timeoutMs }, (err) => resolve(!err));
  });
}

export function parsePortOwners(stdout: string): PortOwner[] {
  const text = stdout.trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ pid?: number; name?: string; protocol?: string }>;
    return rows
      .filter((r) => typeof r.pid === 'number')
      .map((r) => ({ pid: r.pid as number, name: r.name ?? '?', protocol: r.protocol === 'TCP' ? 'TCP' : 'UDP' }));
  } catch {
    return [];
  }
}

// Both rules keep the app's old name: the fix replaces the rule by name, so renaming would leave the old one behind.
export const FIREWALL_RULE_NAME = 'CS2 LAN Host (cs2.exe)';

/**
 * True when an enabled inbound allow rule covers UDP for this cs2.exe.
 * Uses the firewall COM API: Get-NetFirewallApplicationFilter takes ~40 s.
 */
/** True when an enabled inbound allow rule covers the program (and the port, when given). */
export async function firewallAllowsProgram(exe: string, protocol: 'UDP' | 'TCP' = 'UDP', port?: number): Promise<boolean | null> {
  // Linux: no per-program firewall to inspect (ufw/firewalld need root); the check is skipped.
  if (IS_LINUX) return null;
  const proto = protocol === 'UDP' ? 17 : 6;
  const portCheck = port ? ` -and ($_.LocalPorts -eq '*' -or (($_.LocalPorts -split ',') -contains '${Number(port)}'))` : '';
  const script = `
$p = $env:CS2_EXE
$hit = (New-Object -ComObject HNetCfg.FwPolicy2).Rules | Where-Object {
  $_.Enabled -and $_.Direction -eq 1 -and $_.Action -eq 1 -and $_.ApplicationName -eq $p -and ($_.Protocol -eq ${proto} -or $_.Protocol -eq 256)${portCheck}
} | Select-Object -First 1
if ($hit) { 'ALLOW' } else { 'NONE' }`;
  const { stdout } = await runPowerShell(script, 20_000, { CS2_EXE: exe });
  if (stdout.includes('ALLOW')) return true;
  if (stdout.includes('NONE')) return false;
  return null;
}

/**
 * Runs a script as Administrator (shows the UAC prompt) and waits for it.
 * Returns false when the user refused the prompt.
 */
export async function runElevated(script: string, timeoutMs = 120_000): Promise<boolean> {
  const wrapper = `
try {
  $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${encodePowerShell(script)}'
  "EXIT=$($p.ExitCode)"
} catch { 'CANCELLED' }`;
  const { stdout } = await runPowerShell(wrapper, timeoutMs);
  return /EXIT=0/.test(stdout);
}

export function stopFaceitElevated(): Promise<boolean> {
  return runElevated(`
Stop-Process -Name FACEIT -Force -ErrorAction SilentlyContinue
Stop-Service FACEITService -Force -ErrorAction SilentlyContinue
exit 0`);
}

/** Allows cs2.exe inbound on every profile (game UDP 27015, GOTV 27020, RCON TCP 27015). */
export function addFirewallRuleElevated(exe: string): Promise<boolean> {
  // Single quotes in a path are doubled for the PowerShell literal.
  const literal = exe.replace(/'/g, "''");
  return runElevated(`
Remove-NetFirewallRule -DisplayName '${FIREWALL_RULE_NAME}' -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName '${FIREWALL_RULE_NAME}' -Direction Inbound -Action Allow -Program '${literal}' -Profile Any | Out-Null
exit 0`);
}

export const LIVE_FIREWALL_RULE_NAME = 'CS2 LAN Host (live scoreboard)';

/** Lets phones/TVs on the LAN open the live scoreboard (TCP port, private/domain networks only). */
export function addLiveFirewallRuleElevated(exe: string, port: number): Promise<boolean> {
  const literal = exe.replace(/'/g, "''");
  return runElevated(`
Remove-NetFirewallRule -DisplayName '${LIVE_FIREWALL_RULE_NAME}' -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName '${LIVE_FIREWALL_RULE_NAME}' -Direction Inbound -Action Allow -Program '${literal}' -Protocol TCP -LocalPort ${Number(port)} -Profile Private,Domain | Out-Null
exit 0`);
}
