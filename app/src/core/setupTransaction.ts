import fs from 'node:fs/promises';
import path from 'node:path';
import type { ServerPaths } from './paths.js';
import { object, integer, timestamp } from './schema.js';

const targets = (p: ServerPaths) => ({ addons: p.addonsDir, cfg: p.cfgDir, gameinfo: p.gameinfo });
type Key = keyof ReturnType<typeof targets>;
interface Journal { status: 'prepared' | 'applying' | 'complete' | 'rolled-back'; existed: Record<Key, boolean>; owner?: 'cs2-lan-host'; format?: 1; createdAt?: number }
const exists = (file: string) => fs.access(file).then(() => true, () => false);

export interface BackupPolicy { keepCount: number; maxMB: number }
export const DEFAULT_BACKUP_POLICY: BackupPolicy = { keepCount: 5, maxMB: 2048 };
export interface BackupCandidate { name: string; createdAt: number; bytes: number }

export function backupsToPrune(backups: readonly BackupCandidate[], policy: BackupPolicy): string[] {
  if (!integer(policy.keepCount, 0, 50) || !integer(policy.maxMB, 128, 32768)) throw new Error('Invalid backup policy.');
  if (policy.keepCount === 0) return [];
  const ordered = [...backups].sort((a, b) => b.createdAt - a.createdAt || a.name.localeCompare(b.name));
  const removed = new Set(ordered.slice(Math.max(1, policy.keepCount)).map((b) => b.name));
  let bytes = ordered.filter((b) => !removed.has(b.name)).reduce((sum, b) => sum + b.bytes, 0);
  for (let i = ordered.length - 1; i >= 1 && bytes > policy.maxMB * 1024 ** 2; i--) {
    if (removed.has(ordered[i].name)) continue;
    removed.add(ordered[i].name); bytes -= ordered[i].bytes;
  }
  return [...removed]; // the most recent recoverable snapshot is never removed
}

async function folderBytes(file: string): Promise<number> {
  const stat = await fs.lstat(file).catch((err: NodeJS.ErrnoException) => { if (err.code === 'ENOENT') return null; throw err; });
  if (!stat) return 0;
  if (!stat.isDirectory() || stat.isSymbolicLink()) return stat.size;
  let bytes = 0;
  for (const name of await fs.readdir(file)) bytes += await folderBytes(path.join(file, name));
  return bytes;
}

/** Only tagged, completed, recognizable app snapshots are eligible. Legacy/user/in-flight data stays. */
export async function pruneSetupBackups(p: ServerPaths, policy: BackupPolicy = DEFAULT_BACKUP_POLICY): Promise<string[]> {
  const root = path.join(p.serverDir, 'lan-host', 'setup-backups');
  const candidates: BackupCandidate[] = [];
  for (const name of await fs.readdir(root).catch(() => [] as string[])) {
    if (!/^update-[a-zA-Z0-9_-]+$/.test(name)) continue;
    const dir = path.join(root, name); const stat = await fs.lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
    const entries = await fs.readdir(dir);
    if (entries.some((n) => !['addons', 'cfg', 'gameinfo', 'journal.json', 'journal.json.tmp'].includes(n))) continue;
    const journalFile = path.join(dir, 'journal.json');
    const journalStat = await fs.lstat(journalFile).catch(() => null);
    if (!journalStat?.isFile() || journalStat.isSymbolicLink()) continue;
    let journal: unknown;
    try { journal = JSON.parse(await fs.readFile(journalFile, 'utf8')); } catch { continue; }
    if (!object(journal) || journal.owner !== 'cs2-lan-host' || journal.format !== 1 || !timestamp(journal.createdAt) || !['complete', 'rolled-back'].includes(journal.status as string)) continue;
    if (!object(journal.existed) || Object.keys(targets(p)).some((k) => typeof (journal.existed as Record<string, unknown>)[k] !== 'boolean')) continue;
    candidates.push({ name, createdAt: journal.createdAt, bytes: await folderBytes(dir) });
  }
  const remove = backupsToPrune(candidates, policy);
  for (const name of remove) await fs.rm(path.join(root, name), { recursive: true, force: true });
  return remove;
}

async function writeJournal(dir: string, journal: Journal) {
  const file = path.join(dir, 'journal.json');
  await fs.writeFile(`${file}.tmp`, JSON.stringify(journal));
  await fs.rename(`${file}.tmp`, file);
}

async function rollback(p: ServerPaths, dir: string, journal: Journal) {
  // Validate all backups before touching any live target. Never trust target paths from a journal.
  for (const key of Object.keys(targets(p)) as Key[]) {
    if (typeof journal.existed?.[key] !== 'boolean') throw new Error('Invalid setup recovery journal.');
    if (journal.existed[key]) await fs.access(path.join(dir, key));
  }
  for (const [key, dest] of Object.entries(targets(p)) as [Key, string][]) {
    await fs.rm(dest, { recursive: true, force: true });
    if (journal.existed[key]) await fs.cp(path.join(dir, key), dest, { recursive: true });
  }
  journal.status = 'rolled-back';
  await writeJournal(dir, journal);
}

/** Recover interrupted plugin/config updates. Steam-managed game binaries are NOT rolled back. */
export async function recoverSetup(p: ServerPaths): Promise<void> {
  const root = path.join(p.serverDir, 'lan-host', 'setup-backups');
  for (const name of await fs.readdir(root).catch(() => [] as string[])) {
    if (!/^update-[a-zA-Z0-9_-]+$/.test(name)) continue;
    const dir = path.join(root, name);
    const journalFile = path.join(dir, 'journal.json');
    if (!(await exists(journalFile))) continue; // incomplete snapshot: live files were never touched
    const journal = JSON.parse(await fs.readFile(journalFile, 'utf8')) as Journal;
    if (journal.status === 'applying') await rollback(p, dir, journal);
  }
}

/** SteamCMD validate can reset these files too; restore the host's versions before applying settings. */
export async function restoreHostCfgs(p: ServerPaths, backup: string): Promise<void> {
  for (const name of ['server.cfg', 'InventorySimulator/config.cfg']) {
    const src = path.join(backup, 'cfg', name);
    if (!(await exists(src))) continue;
    const dest = path.join(p.cfgDir, name);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(src, dest);
  }
}

export async function withSetupTransaction(p: ServerPaths, apply: (backupDir: string) => Promise<void>, policy: BackupPolicy = DEFAULT_BACKUP_POLICY): Promise<void> {
  await recoverSetup(p);
  await pruneSetupBackups(p, policy).catch(() => console.warn('Backup cleanup failed; snapshots were kept.'));
  if (policy.keepCount > 0) {
    let size = 0;
    for (const file of Object.values(targets(p))) size += await folderBytes(file);
    if (size > policy.maxMB * 1024 ** 2) throw new Error('Snapshot exceeds the backup budget. Increase the limit in Settings before updating.');
  }
  const root = path.join(p.serverDir, 'lan-host', 'setup-backups');
  await fs.mkdir(root, { recursive: true });
  const dir = await fs.mkdtemp(path.join(root, 'update-'));
  const journal: Journal = { owner: 'cs2-lan-host', format: 1, createdAt: Date.now(), status: 'prepared', existed: { addons: false, cfg: false, gameinfo: false } };
  for (const [key, src] of Object.entries(targets(p)) as [Key, string][]) {
    journal.existed[key] = await exists(src);
    if (journal.existed[key]) await fs.cp(src, path.join(dir, key), { recursive: true });
  }
  journal.status = 'applying';
  await writeJournal(dir, journal);
  try {
    await apply(dir);
    journal.status = 'complete';
    await writeJournal(dir, journal);
  } catch (err) {
    try { await rollback(p, dir, journal); }
    catch (recoveryError) { throw new Error(`Setup failed; recovery failed too. Backup kept at ${dir}. ${String(recoveryError)}`); }
    await pruneSetupBackups(p, policy).catch(() => console.warn('Backup cleanup failed; snapshots were kept.'));
    throw err;
  }
  await pruneSetupBackups(p, policy).catch(() => console.warn('Backup cleanup failed; recoverable snapshots were kept.'));
}
