import fs from 'node:fs/promises';
import path from 'node:path';

const RCON_PASSWORD_LINE = /^[ \t]*rcon_password\b[^\r\n]*(\r?\n|$)/gim;

/**
 * cfg files run after the launch arguments, so an rcon_password inside them
 * silently overrides the password the app passes (the Web UI then gets "auth failed").
 */
export function stripRconPassword(content: string): { content: string; changed: boolean } {
  const stripped = content.replace(RCON_PASSWORD_LINE, '');
  return { content: stripped, changed: stripped !== content };
}

/** Install missing templates only; updates never overwrite the host's custom server/plugin cfg. */
export async function syncCfgTemplates(templatesDir: string, serverCfgDir: string): Promise<void> {
  await fs.mkdir(serverCfgDir, { recursive: true });
  await fs.cp(templatesDir, serverCfgDir, { recursive: true, force: false, errorOnExist: false });
  await stripRconPasswordInFile(path.join(serverCfgDir, 'server.cfg'));
}

export async function stripRconPasswordInFile(file: string): Promise<boolean> {
  let original: string;
  try {
    original = await fs.readFile(file, 'utf8');
  } catch {
    return false;
  }
  const { content, changed } = stripRconPassword(original);
  if (changed) await fs.writeFile(file, content, 'utf8');
  return changed;
}

/**
 * FollowCS2ServerGuidelines=true makes CounterStrikeSharp block what Valve forbids
 * (e.g. skins). Returns false when core.json does not exist yet.
 */
export async function setFollowServerGuidelines(coreJsonPath: string, follow: boolean): Promise<boolean> {
  let raw: string;
  try {
    raw = await fs.readFile(coreJsonPath, 'utf8');
  } catch {
    return false;
  }
  const json = JSON.parse(raw.replace(/^﻿/, '')) as Record<string, unknown>;
  json.FollowCS2ServerGuidelines = follow;
  await fs.writeFile(coreJsonPath, JSON.stringify(json, null, 2), 'utf8');
  return true;
}
