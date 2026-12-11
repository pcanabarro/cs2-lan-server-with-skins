import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export async function downloadFile(url: string, dest: string, fetchImpl: typeof fetch = fetch, opts: { sha256?: string; maxBytes?: number; timeoutMs?: number } = {}): Promise<void> {
  const max = opts.maxBytes ?? 512 * 1024 * 1024;
  const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000) });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  if (Number(res.headers?.get('content-length')) > max) { await res.body?.cancel(); throw new Error('Download exceeds size limit.'); }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.partial`;
  const file = await fs.open(tmp, 'w');
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    const append = async (data: Uint8Array) => {
      bytes += data.length;
      if (bytes > max) throw new Error('Download exceeds size limit.');
      hash.update(data);
      await file.writeFile(data);
    };
    if (res.body) {
      const reader = res.body.getReader();
      try { for (;;) { const { done, value } = await reader.read(); if (done) break; await append(value); } }
      finally { await reader.cancel().catch(() => undefined); }
    } else await append(new Uint8Array(await res.arrayBuffer()));
    if (!bytes) throw new Error('Empty download.');
    const actual = hash.digest('hex');
    if (opts.sha256 && actual !== opts.sha256.toLowerCase()) throw new Error('SHA-256 mismatch; package not installed.');
    await file.close();
    await fs.rename(tmp, dest);
  } catch (err) {
    await file.close().catch(() => undefined);
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

export function isSafeZipPath(name: string): boolean {
  const normalized = name.replace(/\\/g, '/');
  return !!normalized && !normalized.startsWith('/') && !normalized.includes(':') && !normalized.split('/').some((p) => p === '..' || p === '.') && !normalized.includes('\0');
}

/** Extract a zip over destDir, overwriting existing files (same as Expand-Archive -Force). */
export function extractZip(zipFile: string, destDir: string): void {
  const zip = new AdmZip(zipFile);
  let size = 0;
  const entries = zip.getEntries();
  if (!entries.length || entries.length > 100_000) throw new Error('Invalid package entry count.');
  for (const entry of entries) {
    size += entry.header.size;
    if (!isSafeZipPath(entry.entryName) || ((entry.attr >>> 16) & 0o170000) === 0o120000 || size > 2 * 1024 ** 3) throw new Error('Unsafe or oversized ZIP package.');
  }
  // keepOriginalPermission: Linux packages carry executables (steamcmd, .NET host) that must stay +x.
  zip.extractAllTo(destDir, true, process.platform !== 'win32');
}

/**
 * Lines of `tar -tvzf`: only regular files and folders with safe relative names are accepted
 * (no links, devices or paths that climb out of the destination).
 */
export function validateTarListing(verbose: string, names: string): void {
  const types = verbose.split('\n').filter((l) => l.trim()).map((l) => l[0]);
  const list = names.split('\n').filter((l) => l.trim()).map((l) => l.replace(/\/$/, ''));
  if (!list.length || list.length > 100_000 || types.length !== list.length) throw new Error('Invalid package entry count.');
  if (types.some((t) => t !== '-' && t !== 'd')) throw new Error('Unsafe TAR package (links or special files).');
  if (list.some((n) => !isSafeZipPath(n))) throw new Error('Unsafe TAR package path.');
}

/** Extract a .tar.gz over destDir with the system tar (Linux packages: MetaMod, steamcmd). */
export function extractTarGz(file: string, destDir: string): void {
  const run = (args: string[]) => execFileSync('tar', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  validateTarListing(run(['-tvzf', file]), run(['-tzf', file]));
  execFileSync('tar', ['-xzf', file, '-C', destDir, '--no-same-owner'], { stdio: 'ignore' });
}

/** Extracts a downloaded package by its extension. */
export function extractArchive(file: string, destDir: string): void {
  if (/\.tar\.gz$|\.tgz$/i.test(file)) extractTarGz(file, destDir);
  else extractZip(file, destDir);
}
