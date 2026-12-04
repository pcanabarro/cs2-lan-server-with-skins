import fs from 'node:fs/promises';
import path from 'node:path';
import type { ServerPaths } from './paths.js';
import { BoundedCache } from './boundedCache.js';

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

export interface DemoInfo {
  /** Playback length from the demo's file-info block; null when the recording was never finalized. */
  durationSec: number | null;
  /** False when the server stopped/crashed (or is still recording) before closing the demo. */
  complete: boolean;
  /** Short or tiny recordings: server tests, map loads without players. */
  test: boolean;
}

export const TEST_DEMO_SECONDS = 180;
export const TEST_DEMO_BYTES = 5 * 1024 * 1024;

function readVarint(buf: Buffer, pos: number): [number, number] {
  let value = 0;
  let shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    value += (b & 0x7f) * 2 ** shift;
    if (!(b & 0x80)) return [value, pos];
    shift += 7;
  }
  throw new Error('truncated varint');
}

/**
 * CS2 demo ("PBDEMS2\0"): bytes 8-11 hold the offset of the DEM_FileInfo message, written when the recording
 * ends. Its protobuf (CDemoFileInfo) starts with field 1 = playback_time (float seconds).
 */
export function parseDemoFileInfo(header: Buffer, tail: Buffer | null): number | null {
  if (header.length < 12 || header.toString('latin1', 0, 7) !== 'PBDEMS2' || !tail) return null;
  try {
    let pos = 0;
    let cmd: number;
    [cmd, pos] = readVarint(tail, pos);
    if ((cmd & ~64) !== 2) return null; // DEM_FileInfo (64 = compressed flag, not used for this message)
    [, pos] = readVarint(tail, pos); // tick
    let size: number;
    [size, pos] = readVarint(tail, pos);
    const msg = tail.subarray(pos, pos + size);
    if (msg[0] !== 0x0d || msg.length < 5) return null;
    const seconds = msg.readFloatLE(1);
    return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null;
  } catch {
    return null;
  }
}

const infoCache = new BoundedCache<string, { size: number; mtime: number; info: DemoInfo }>();

export async function readDemoInfo(demo: DemoFile): Promise<DemoInfo> {
  const cached = infoCache.get(demo.path);
  if (cached?.size === demo.size && cached.mtime === demo.mtime && cached.info.complete) return cached.info;
  let durationSec: number | null = null;
  const fh = await fs.open(demo.path, 'r').catch(() => null);
  if (fh) {
    try {
      const header = Buffer.alloc(16);
      await fh.read(header, 0, 16, 0);
      const offset = header.readInt32LE(8);
      let tail: Buffer | null = null;
      if (offset > 16 && offset < demo.size) {
        tail = Buffer.alloc(Math.min(64, demo.size - offset));
        await fh.read(tail, 0, tail.length, offset);
      }
      durationSec = parseDemoFileInfo(header, tail);
    } finally {
      await fh.close();
    }
  }
  const info: DemoInfo = {
    durationSec,
    complete: durationSec !== null,
    test: durationSec !== null ? durationSec < TEST_DEMO_SECONDS : demo.size < TEST_DEMO_BYTES,
  };
  infoCache.set(demo.path, { size: demo.size, mtime: demo.mtime, info });
  return info;
}
