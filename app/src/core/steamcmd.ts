import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadFile, extractArchive } from './download.js';
import { runStreaming } from './exec.js';
import os from 'node:os';
import type { ServerPaths } from './paths.js';

export const STEAMCMD_URL = 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip';
export const STEAMCMD_LINUX_URL = 'https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz';
export const CS2_APP_ID = '730';

export interface SteamcmdProgress {
  state: string;
  percent: number;
}

/** Parses lines like " Update state (0x61) downloading, progress: 12.34 (123 / 456)". */
export function parseSteamcmdProgress(line: string): SteamcmdProgress | null {
  const m = line.match(/Update state \(0x[0-9a-f]+\)\s+([^,]+),\s+progress:\s+([\d.]+)/i);
  return m ? { state: m[1].trim(), percent: Number(m[2]) } : null;
}

export function isSteamcmdSuccess(output: string): boolean {
  return new RegExp(`Success! App '${CS2_APP_ID}' fully installed`).test(output);
}

export function parseAppManifestBuildId(acf: string): string | null {
  return acf.match(/"buildid"\s+"(\d+)"/)?.[1] ?? null;
}

export function parseSteamInf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

export interface InstalledCs2 {
  installed: boolean;
  patchVersion: string | null;
  versionDate: string | null;
  buildId: string | null;
}

export async function readInstalledCs2(paths: ServerPaths): Promise<InstalledCs2> {
  const installed = await exists(paths.gameBin);
  const inf = await fs.readFile(paths.steamInf, 'utf8').then(parseSteamInf).catch(() => ({} as Record<string, string>));
  const buildId = await fs.readFile(paths.appManifest, 'utf8').then(parseAppManifestBuildId).catch(() => null);
  return { installed, patchVersion: inf.PatchVersion ?? null, versionDate: inf.VersionDate ?? null, buildId };
}

export async function ensureSteamcmd(paths: ServerPaths, log: (msg: string) => void): Promise<void> {
  if (await exists(paths.steamcmdExe)) return;
  log(`steamcmd not found, downloading to ${paths.steamcmdDir}...`);
  const linux = paths.steamcmdExe.endsWith('.sh');
  const archive = path.join(paths.tempDir, linux ? 'steamcmd_linux.tar.gz' : 'steamcmd.zip');
  await downloadFile(linux ? STEAMCMD_LINUX_URL : STEAMCMD_URL, archive);
  await fs.mkdir(paths.steamcmdDir, { recursive: true });
  extractArchive(archive, paths.steamcmdDir);
  if (linux) await fs.chmod(paths.steamcmdExe, 0o755);
}

/**
 * Install or update the CS2 dedicated server (app 730, anonymous login).
 * steamcmd sometimes fails while it self-updates, so it is retried.
 */
export async function updateCs2(
  paths: ServerPaths,
  opts: { validate?: boolean; attempts?: number; log: (msg: string) => void; onProgress?: (p: SteamcmdProgress) => void },
): Promise<void> {
  const { validate = true, attempts = 3, log, onProgress } = opts;
  await fs.mkdir(paths.serverDir, { recursive: true });
  const args = ['+force_install_dir', paths.serverDir, '+login', 'anonymous', '+app_update', CS2_APP_ID];
  if (validate) args.push('validate');
  args.push('+quit');

  for (let attempt = 1; attempt <= attempts; attempt++) {
    log(`steamcmd attempt ${attempt} of ${attempts}...`);
    let output = '';
    let lastPercentLogged = -10;
    const code = await runStreaming(paths.steamcmdExe, args, paths.steamcmdDir, (line) => {
      output += line + '\n';
      const progress = parseSteamcmdProgress(line);
      if (progress) {
        onProgress?.(progress);
        // Keep the log readable: one line per 10%.
        if (progress.percent - lastPercentLogged >= 10 || progress.percent >= 100) {
          lastPercentLogged = progress.percent;
          log(`  ${progress.state}: ${progress.percent.toFixed(1)}%`);
        }
      } else {
        log(`  ${line.trim()}`);
      }
    });
    if (isSteamcmdSuccess(output)) return;
    log(`steamcmd exited with code ${code} without confirming the install.`);
    // Linux: the 32-bit loader/libraries are missing. Retrying cannot help.
    if (code === 127 || /cannot execute: required file not found|error while loading shared libraries/i.test(output)) {
      throw new Error('steamcmd could not run: the 32-bit libraries are missing (Debian/Ubuntu: sudo apt install lib32gcc-s1 lib32stdc++6).');
    }
  }
  throw new Error('steamcmd failed 3 times. Check your internet connection and free disk space (~80 GB).');
}

/**
 * Linux: the dedicated server loads ~/.steam/sdk64/steamclient.so ("failed to load steamclient.so" otherwise).
 * steamcmd ships the library; copy it there (refreshed when steamcmd updates it). No-op on Windows.
 */
export async function ensureSteamclientSdk(paths: ServerPaths, home = os.homedir()): Promise<boolean> {
  if (!paths.steamclientSrc) return false;
  const src = await fs.stat(paths.steamclientSrc).catch(() => null);
  if (!src?.isFile()) return false;
  const dest = path.join(home, '.steam', 'sdk64', 'steamclient.so');
  const current = await fs.stat(dest).catch(() => null);
  if (current?.isFile() && current.size === src.size && current.mtimeMs >= src.mtimeMs) return false;
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.rm(dest, { force: true }); // may be a dangling symlink from another tool
  await fs.copyFile(paths.steamclientSrc, dest);
  return true;
}

async function exists(p: string): Promise<boolean> {
  return fs.access(p).then(() => true, () => false);
}
