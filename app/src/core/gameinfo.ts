import fs from 'node:fs/promises';

const METAMOD_LINE = /^\s*Game\s+csgo\/addons\/metamod\s*$/im;
const ANCHOR = /(Game_LowViolence\s+csgo_lv[^\r\n]*\r?\n)/;

export interface PatchResult {
  content: string;
  changed: boolean;
}

/**
 * CS2 updates (and steamcmd validate) restore gameinfo.gi, dropping the MetaMod
 * search path. Without it no plugin loads. Inserts it right after Game_LowViolence.
 */
export function ensureMetamodSearchPath(content: string): PatchResult {
  if (METAMOD_LINE.test(content)) return { content, changed: false };
  if (!ANCHOR.test(content)) {
    throw new Error('gameinfo.gi: could not find the "Game_LowViolence csgo_lv" line to anchor the MetaMod search path.');
  }
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const patched = content.replace(ANCHOR, (anchor) => `${anchor}\t\t\tGame\tcsgo/addons/metamod${eol}`);
  return { content: patched, changed: true };
}

export function hasMetamodSearchPath(content: string): boolean {
  return METAMOD_LINE.test(content);
}

export async function patchGameinfoFile(file: string): Promise<boolean> {
  const original = await fs.readFile(file, 'utf8');
  const { content, changed } = ensureMetamodSearchPath(original);
  if (changed) await fs.writeFile(file, content, 'utf8');
  return changed;
}

/** Drops the MetaMod search path: the server runs vanilla (no plugins, no skins). */
export function removeMetamodSearchPath(content: string): PatchResult {
  const stripped = content.replace(/^[ \t]*Game[ \t]+csgo\/addons\/metamod[ \t]*\r?\n/gim, '');
  return { content: stripped, changed: stripped !== content };
}

/** Plugins on = MetaMod search path present; off = vanilla gameinfo.gi. */
export async function setMetamodEnabledFile(file: string, enabled: boolean): Promise<boolean> {
  const original = await fs.readFile(file, 'utf8');
  const { content, changed } = enabled ? ensureMetamodSearchPath(original) : removeMetamodSearchPath(original);
  if (changed) await fs.writeFile(file, content, 'utf8');
  return changed;
}

export async function readMetamodEnabled(file: string): Promise<boolean | null> {
  try {
    return hasMetamodSearchPath(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}
