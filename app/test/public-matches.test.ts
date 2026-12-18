import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { matchesDir, type MatchRecord } from '../src/core/matches.js';
import { serverPaths } from '../src/core/paths.js';
import type { SettingsStore } from '../src/core/settings.js';
import { createApp } from '../src/server/app.js';
import { createLiveApp } from '../src/server/live.js';

describe('public matches', () => {
  let root: string;
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-public-')); });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('shows a match on the friends page as soon as the host makes it public, and hides it again', async () => {
    const startedAt = new Date(2026, 11, 2, 20, 0, 0).getTime();
    const record: MatchRecord = {
      id: '20261202-200000_de_mirage', map: 'de_mirage', startedAt, lastAt: startedAt + 60_000, rounds: [], score: { team1: 13, team2: 7 },
      players: [{ name: 'Nitron', team: 1, kills: 20, deaths: 10, assists: 1, mvps: 0 }], source: 'log', teamLabels: ['CT', 'T'], finished: true,
    };
    const dir = path.join(matchesDir(serverPaths(root)), record.id);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'match.json'), JSON.stringify(record));

    // Demos: a finished one, one cut by a crash long ago, and one still being recorded.
    const replays = path.join(serverPaths(root).csgoDir, 'replays');
    await fs.mkdir(replays, { recursive: true });
    const demo = (time: string) => `auto-20261202-${time}-de_mirage-LAN.dem`;
    const closed = Buffer.alloc(40);
    closed.write('PBDEMS2', 'latin1'); closed.writeInt32LE(20, 8);
    closed.set([2, 0, 5, 0x0d], 20); closed.writeFloatLE(1500, 24);
    await fs.writeFile(path.join(replays, demo('1955')), closed);
    await fs.writeFile(path.join(replays, demo('2001')), 'cut');
    await fs.utimes(path.join(replays, demo('2001')), new Date(startedAt), new Date(startedAt));
    await fs.writeFile(path.join(replays, demo('2002')), 'recording');

    const live = createLiveApp({ token: 't', liveUiDir: path.resolve('ui/live') });
    const settings = { load: async () => ({ serverDir: root }) } as unknown as SettingsStore;
    const panel = createApp({ settings, bundledManifestPath: '', cfgTemplatesDir: '', uiDir: path.resolve('ui'), liveWatchMs: 0,
      live: { port: 80, match: live.match, setHooks: live.setHooks, refreshStats: live.refreshStats } });
    const servers = [live.app.listen(0, '127.0.0.1'), panel.listen(0, '127.0.0.1')];
    await Promise.all(servers.map((s) => s.listening || new Promise((r) => s.once('listening', r))));
    const [friends, host] = servers.map((s) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`);
    const get = async (route: string) => (await fetch(friends + route)).json();
    const download = (name: string) => fetch(`${friends}/api/public-matches/${record.id}/demo/${encodeURIComponent(name)}`);
    const mark = (id: string, body: unknown) => fetch(`${host}/api/matches/${id}/public`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      expect(await get('/api/public-matches')).toEqual({ available: true, matches: [] });
      expect(await get('/api/stats')).toMatchObject({ total: 0, choices: [], matches: [], players: [], totals: { matches: 0 } });

      expect((await download(demo('1955'))).status).toBe(404); // private match
      expect((await mark(record.id, { public: true })).status).toBe(200);
      expect((await get('/api/public-matches')).matches).toMatchObject([{ id: record.id, score: [13, 7] }]);
      expect((await get('/api/stats')).choices).toMatchObject([{ id: record.id }]);

      const [shown] = (await get('/api/public-matches')).matches;
      expect(shown.demos).toEqual([{ name: demo('1955'), size: 40, durationSec: 1500 }, { name: demo('2001'), size: 3, durationSec: null }]);
      const got = await download(demo('1955'));
      expect(got.headers.get('content-disposition')).toContain(demo('1955'));
      expect(Buffer.from(await got.arrayBuffer()).equals(closed)).toBe(true);
      expect((await download(demo('2002'))).status).toBe(404);
      expect((await download('../../match.json')).status).toBe(404);

      expect((await mark(record.id, { public: false })).status).toBe(200);
      expect((await download(demo('1955'))).status).toBe(404);
      expect((await get('/api/public-matches')).matches).toEqual([]);
      expect((await get(`/api/stats?ids=${record.id}`)).totals.matches).toBe(0);

      expect((await mark(record.id, { public: 'yes' })).status).toBe(400);
      expect((await mark('20261202-200000_de_nuke', { public: true })).status).toBe(404);
      const bad = await fetch(`${friends}/api/public-matches/%ff/demo/x`);
      expect(bad.status).toBe(400);
      expect(await bad.text()).not.toContain('node_modules'); // no stack trace with the host's folders
      // Friends cannot change it: the route only exists on the panel.
      expect((await fetch(`${friends}/api/matches/${record.id}/public`, { method: 'POST' })).status).toBe(404);
    } finally { servers.forEach((s) => s.close()); }
  });
});
