import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { serverPaths } from '../src/core/paths.js';
import { withSetupTransaction, recoverSetup, restoreHostCfgs, pruneSetupBackups } from '../src/core/setupTransaction.js';
import { syncCfgTemplates } from '../src/core/cfg.js';
import { downloadFile } from '../src/core/download.js';
import { SettingsStore } from '../src/core/settings.js';
import { readMatches, type MatchRecord } from '../src/core/matches.js';
import { readStatsFiles, deleteStatsFor, statsDir, type MatchStatsFile } from '../src/core/stats.js';

describe('recoverable setup', () => {
  it('preserves invalid UTF-8 settings byte-for-byte', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const file = path.join(root, 'settings.json'); const original = Buffer.from([255, 0, 1]);
      await fs.writeFile(file, original);
      await expect(new SettingsStore(file).load()).rejects.toThrow(/no defaults/);
      const preserved = (await fs.readdir(root)).find((n) => n.includes('.corrupt-'))!;
      expect(await fs.readFile(path.join(root, preserved))).toEqual(original);
      expect(await fs.readFile(file)).toEqual(original);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('recovers valid settings while preserving corrupt bytes separately', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const file = path.join(root, 'settings.json'); const store = new SettingsStore(file);
      await store.update({ hostname: 'Saved host', eventMode: true });
      await fs.writeFile(file, '{broken');
      const restored = await new SettingsStore(file).load();
      expect(restored).toMatchObject({ hostname: 'Saved host', eventMode: true });
      const preserved = (await fs.readdir(root)).find((n) => n.includes('.corrupt-'))!;
      expect(await fs.readFile(path.join(root, preserved), 'utf8')).toBe('{broken');
      expect(JSON.parse(await fs.readFile(file, 'utf8')).hostname).toBe('Saved host');
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('never replaces corrupt settings with defaults without a valid backup', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const file = path.join(root, 'settings.json'); await fs.writeFile(file, '{broken');
      await expect(new SettingsStore(file).load()).rejects.toThrow(/no defaults/);
      expect(await fs.readFile(file, 'utf8')).toBe('{broken');
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('treats unsupported settings field types as corrupt instead of coercing defaults', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const file = path.join(root, 'settings.json'); const original = '{"mode":"constructor"}'; await fs.writeFile(file, original);
      await expect(new SettingsStore(file).load()).rejects.toThrow(/no defaults/);
      expect(await fs.readFile(file, 'utf8')).toBe(original);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('restores a missing settings file from last-good rather than generating a fresh profile', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const file = path.join(root, 'settings.json'); await new SettingsStore(file).update({ hostname: 'Saved host' });
      await fs.rm(file);
      expect((await new SettingsStore(file).load()).hostname).toBe('Saved host');
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('skips malformed archive and stats files without deleting them', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-')); const p = serverPaths(root);
    try {
      const id = '20261203-120000_de_nuke';
      const dir = path.join(root, 'lan-host', 'matches', id); await fs.mkdir(dir, { recursive: true });
      const malformed = JSON.stringify({ id, map: 'de_nuke', startedAt: 1000, lastAt: 2000, rounds: null, score: { team1: 1, team2: 0 }, players: [] });
      await fs.writeFile(path.join(dir, 'match.json'), malformed);
      expect(await readMatches(p)).toHaveLength(0); expect(await fs.readFile(path.join(dir, 'match.json'), 'utf8')).toBe(malformed);
      await fs.mkdir(statsDir(p), { recursive: true }); await fs.writeFile(path.join(statsDir(p), `${id}.json`), '{"map":"de_nuke","players":[{}]}');
      expect(await readStatsFiles(p)).toHaveLength(0);
      await fs.access(path.join(statsDir(p), `${id}.json`));
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('deletes only the explicitly associated stats of adjacent same-map matches', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-')); const p = serverPaths(root);
    try {
      const first: MatchRecord = { id: '20261203-120000_de_nuke', map: 'de_nuke', startedAt: 1000, lastAt: 60_000, rounds: [], players: [], score: { team1: 13, team2: 7 }, source: 'log' };
      const second = { ...first, id: '20261203-120200_de_nuke', startedAt: 120_000, lastAt: 180_000 };
      await fs.mkdir(statsDir(p), { recursive: true });
      for (const record of [first, second]) {
        const f: MatchStatsFile = { id: record.id, map: record.map, startedAt: record.startedAt, lastAt: record.lastAt, rounds: [], players: [], score: { ct: 13, t: 7 }, finished: true };
        await fs.writeFile(path.join(statsDir(p), `${record.id}.json`), JSON.stringify(f));
      }
      await deleteStatsFor(p, first, [first, second]);
      expect((await readStatsFiles(p)).map((f) => f.id)).toEqual([second.id]);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('prunes only tagged completed backups, preserving newest, in-flight and user data', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-')); const p = serverPaths(root);
    try {
      const base = path.join(root, 'lan-host', 'setup-backups');
      const journal = { owner: 'cs2-lan-host', format: 1, status: 'complete', existed: { addons: false, cfg: false, gameinfo: false } };
      for (const [name, createdAt] of [['update-1', 1], ['update-2', 2], ['update-3', 3], ['update-active', 4], ['update-custom', 5], ['update-legacy', 0]] as const) {
        const dir = path.join(base, name); await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, 'journal.json'), JSON.stringify(name === 'update-legacy' ? { status: 'complete', existed: journal.existed } : { ...journal, createdAt, status: name === 'update-active' ? 'applying' : 'complete' }));
      }
      await fs.writeFile(path.join(base, 'update-custom', 'notes.txt'), 'user work');
      await pruneSetupBackups(p, { keepCount: 1, maxMB: 128 });
      expect((await fs.readdir(base)).sort()).toEqual(['update-3', 'update-active', 'update-custom', 'update-legacy']);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('does not weaken live event policy when settings persistence fails', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const file = path.join(root, 'settings.json'); const store = new SettingsStore(file);
      await store.update({ eventMode: true });
      await fs.mkdir(`${file}.tmp`); // make the next atomic write fail without Windows ACL assumptions
      await expect(store.update({ eventMode: false })).rejects.toThrow();
      expect((await store.load()).eventMode).toBe(true);
      expect(JSON.parse(await fs.readFile(file, 'utf8')).eventMode).toBe(true);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('serializes concurrent settings mutations without losing fields', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const file = path.join(root, 'settings.json'); const store = new SettingsStore(file);
      await Promise.all([store.update({ hostname: 'First' }), store.update({ eventMode: true })]);
      expect(await store.toPublic()).toMatchObject({ hostname: 'First', eventMode: true });
      expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({ hostname: 'First', eventMode: true });
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('preserves host cfg even if SteamCMD validate overwrites it', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-')); const p = serverPaths(root);
    try {
      await fs.mkdir(p.cfgDir, { recursive: true }); await fs.writeFile(path.join(p.cfgDir, 'server.cfg'), 'custom hostname');
      await withSetupTransaction(p, async (backup) => {
        await fs.writeFile(path.join(p.cfgDir, 'server.cfg'), 'upstream default');
        await restoreHostCfgs(p, backup);
      });
      expect(await fs.readFile(path.join(p.cfgDir, 'server.cfg'), 'utf8')).toBe('custom hostname');
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('restores overwritten plugins/config and removes newly created targets on failure', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-')); const p = serverPaths(root);
    try {
      await fs.mkdir(p.addonsDir, { recursive: true }); await fs.writeFile(path.join(p.addonsDir, 'original.dll'), 'old');
      await expect(withSetupTransaction(p, async () => {
        await fs.writeFile(path.join(p.addonsDir, 'original.dll'), 'broken');
        await fs.mkdir(p.cfgDir, { recursive: true }); await fs.writeFile(path.join(p.cfgDir, 'server.cfg'), 'new');
        throw new Error('synthetic install failure');
      })).rejects.toThrow(/synthetic/);
      expect(await fs.readFile(path.join(p.addonsDir, 'original.dll'), 'utf8')).toBe('old');
      await expect(fs.access(p.cfgDir)).rejects.toThrow();
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('recovers an interrupted applying journal on the next operation', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-')); const p = serverPaths(root);
    try {
      const dir = path.join(root, 'lan-host', 'setup-backups', 'update-fixture');
      await fs.mkdir(path.join(dir, 'addons'), { recursive: true });
      await fs.writeFile(path.join(dir, 'addons', 'plugin.dll'), 'good');
      await fs.writeFile(path.join(dir, 'journal.json'), JSON.stringify({ status: 'applying', existed: { addons: true, cfg: false, gameinfo: false } }));
      await fs.mkdir(p.addonsDir, { recursive: true }); await fs.writeFile(path.join(p.addonsDir, 'plugin.dll'), 'bad');
      await recoverSetup(p);
      expect(await fs.readFile(path.join(p.addonsDir, 'plugin.dll'), 'utf8')).toBe('good');
      await recoverSetup(p); // idempotent
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('preserves customized cfg and only installs missing templates', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const src = path.join(root, 'templates'); const dest = path.join(root, 'cfg');
      await fs.mkdir(src); await fs.mkdir(dest);
      await fs.writeFile(path.join(src, 'server.cfg'), 'hostname "template"'); await fs.writeFile(path.join(src, 'new.cfg'), 'new');
      await fs.writeFile(path.join(dest, 'server.cfg'), 'hostname "custom"\nrcon_password "old"\n');
      await syncCfgTemplates(src, dest);
      expect(await fs.readFile(path.join(dest, 'server.cfg'), 'utf8')).toBe('hostname "custom"\n');
      expect(await fs.readFile(path.join(dest, 'new.cfg'), 'utf8')).toBe('new');
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('does not publish a download with a mismatched checksum', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-recovery-'));
    try {
      const dest = path.join(root, 'package.zip'); await fs.writeFile(dest, 'previous');
      const reply = (async () => new Response('tampered')) as typeof fetch;
      await expect(downloadFile('https://fixture.invalid/package', dest, reply, { sha256: '0'.repeat(64) })).rejects.toThrow(/SHA-256/);
      expect(await fs.readFile(dest, 'utf8')).toBe('previous');
      await expect(fs.access(`${dest}.partial`)).rejects.toThrow();
      const hash = createHash('sha256').update('tampered').digest('hex');
      await downloadFile('https://fixture.invalid/package', dest, reply, { sha256: hash });
      expect(await fs.readFile(dest, 'utf8')).toBe('tampered');
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
});
