import fs from 'node:fs/promises';
import path from 'node:path';
import type { ServerPaths } from './paths.js';

export interface DemoFile {
  name: string;
  path: string;
  mtime: number;
  size: number;
}

export async function listDemos(paths: ServerPaths, limit = 10): Promise<DemoFile[]> {
  const found: DemoFile[] = [];
  for (const dir of paths.demoDirs) {
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.toLowerCase().endsWith('.dem')) continue;
      const full = path.join(dir, name);
      const stat = await fs.stat(full).catch(() => null);
      if (stat?.isFile()) found.push({ name, path: full, mtime: stat.mtimeMs, size: stat.size });
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime).slice(0, limit);
}

/** Resolve a demo by bare file name only (no path traversal). */
export async function findDemo(paths: ServerPaths, name: string): Promise<string | null> {
  const safe = path.basename(name);
  if (safe !== name || !safe.toLowerCase().endsWith('.dem')) return null;
  for (const dir of paths.demoDirs) {
    const full = path.join(dir, safe);
    if (await fs.access(full).then(() => true, () => false)) return full;
  }
  return null;
}
