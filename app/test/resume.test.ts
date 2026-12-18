import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MatchState } from '../src/core/live/match.js';
import { warmupMap } from '../src/core/launcher.js';
import { lanRating } from '../src/core/live/rating.js';
import { serverPaths, type ServerPaths } from '../src/core/paths.js';
import { SettingsStore } from '../src/core/settings.js';
import { loadUnfinishedStats, saveMatchStats } from '../src/core/stats.js';

let dir: string;
let paths: ServerPaths;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'resume-')); paths = serverPaths(dir); });
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const CT = (i: number) => `"Ct${i}<${i}><[U:1:${100 + i}]><CT>"`;
const T = (i: number) => `"Te${i}<${i + 5}><[U:1:${200 + i}]><TERRORIST>"`;
const at = (msg: string) => `11/30/2026 - 20:15:01.123 - ${msg}`;
const feed = (m: MatchState, ...msgs: string[]) => m.ingest(msgs.map(at).join('\n'));
const hit = (a: string, v: string, damage: number, health: number) => `${a} [0 0 0] attacked ${v} [0 0 0] with "ak47" (damage "${damage}") (damage_armor "0") (health "${health}") (armor "0") (hitgroup "head")`;
const kill = (a: string, v: string) => `${a} [0 0 0] killed ${v} [0 0 0] with "ak47" (headshot)`;
const start = (m: MatchState) => feed(m, 'World triggered "Match_Start" on "de_nuke"', ...[1, 2, 3, 4, 5].flatMap((i) => [`${CT(i)} entered the game`, `${T(i)} entered the game`]));
const round = (n: number) => ['World triggered "Round_Start"', ...[1, 2, 3, 4, 5].flatMap((i) => [hit(CT(1 + (n + i) % 5), T(i), 100, 0), kill(CT(1 + (n + i) % 5), T(i))]),
  `Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "${n}") (T "0")`];
const sorted = (m: MatchState) => { const s = m.statsSnapshot(); return { ...s, players: [...s.players].sort((a, b) => a.key.localeCompare(b.key)) }; };

describe('app restarted during a match', () => {
  it('knows from the console log whether the server is warming up', () => {
    const log = (...msgs: string[]) => msgs.map((m) => `L 12/18/2026 - 14:46:24: ${m}`).join('\n');
    const started = 'World triggered "Match_Start" on "de_dust2"';
    const warmup = 'World triggered "Warmup_Start"';
    expect(warmupMap(log(started, warmup, 'rcon from "127.0.0.1:1": command "status"'))).toBe('de_dust2');
    expect(warmupMap(log(started, warmup, started))).toBeNull(); // the match started
    expect(warmupMap(log(started, warmup, 'World triggered "Round_Start"'))).toBeNull();
    expect(warmupMap(log(started, warmup, 'Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")'))).toBeNull();
    expect(warmupMap(log(warmup))).toBeNull(); // map unknown
    expect(warmupMap('')).toBeNull();
  });

  it('carries on with the same match, with the same numbers', async () => {
    const whole = new MatchState(() => 5000);
    start(whole);
    for (let n = 1; n <= 8; n++) feed(whole, ...round(n));

    const before = new MatchState(() => 5000);
    start(before);
    for (let n = 1; n <= 5; n++) feed(before, ...round(n));
    const id = await saveMatchStats(paths, before.statsSnapshot(), 6000);

    const after = new MatchState(() => 9000);
    after.offerResume((await loadUnfinishedStats(paths, 9000))!);
    for (let n = 6; n <= 8; n++) feed(after, ...round(n));
    const a = sorted(after);
    const w = sorted(whole);
    expect(a).toMatchObject({ complete: true, map: 'de_nuke', startedAt: 5000, score: { ct: 8, t: 0 } });
    expect(a.rounds).toEqual(w.rounds);
    a.players.forEach((p, i) => {
      // The round the app came back in has no clutches: the players are not known until their first log line.
      const { lanTotals: x, clutchesLost: _a, ...rest } = p;
      const { lanTotals: y, clutchesLost: _b, ...expected } = w.players[i];
      expect(rest).toEqual(expected);
      // That round's rating is an estimate for the same reason.
      expect(x!.rounds).toBe(y!.rounds);
      expect(Math.abs(lanRating(x!)! - lanRating(y!)!)).toBeLessThanOrEqual(0.05);
    });
    expect(await saveMatchStats(paths, after.statsSnapshot(), 9500)).toBe(id);
  });

  it('says the stats are partial when rounds were missed', () => {
    const before = new MatchState(() => 5000);
    start(before);
    feed(before, ...round(1));
    const after = new MatchState(() => 9000);
    after.offerResume({ ...before.statsSnapshot(), map: 'de_nuke', startedAt: 5000 });
    feed(after, ...round(4));
    expect(after.statsSnapshot()).toMatchObject({ complete: false, startedAt: 5000, score: { ct: 4, t: 0 } });
  });

  it('does not join a different match', () => {
    const before = new MatchState(() => 5000);
    start(before);
    for (let n = 1; n <= 5; n++) feed(before, ...round(n));
    const saved = { ...before.statsSnapshot(), map: 'de_nuke', startedAt: 5000 };
    const lower = new MatchState(() => 9000);
    lower.offerResume(saved);
    feed(lower, ...round(2));
    expect(lower.statsSnapshot()).toMatchObject({ complete: false, startedAt: 9000 });
    expect(lower.statsSnapshot().rounds).toHaveLength(1);
    const fresh = new MatchState(() => 9000);
    fresh.offerResume(saved);
    start(fresh);
    for (let n = 1; n <= 6; n++) feed(fresh, ...round(n));
    expect(fresh.statsSnapshot()).toMatchObject({ complete: true, startedAt: 9000 });
    expect(fresh.statsSnapshot().rounds).toHaveLength(6);
  });

  it('ignores finished and old matches', async () => {
    const m = new MatchState(() => 5000);
    start(m);
    feed(m, ...round(1));
    await saveMatchStats(paths, m.statsSnapshot(), 6000);
    expect(await loadUnfinishedStats(paths, 7000)).not.toBeNull();
    expect(await loadUnfinishedStats(paths, 6000 + 3 * 60 * 60 * 1000)).toBeNull();
    await saveMatchStats(paths, { ...m.statsSnapshot(), phase: 'over' }, 6000);
    expect(await loadUnfinishedStats(paths, 7000)).toBeNull();
  });
});

describe('deathmatch', () => {
  it('counts the damage of every life', () => {
    const m = new MatchState(() => 1000);
    m.reset('de_nuke', 'deathmatch');
    feed(m, 'World triggered "Match_Start" on "de_nuke"', 'World triggered "Round_Start"');
    for (let i = 0; i < 5; i++) feed(m, hit(CT(1), T(1), 100, 0), kill(CT(1), T(1)));
    const s = m.snapshot();
    expect(s.players.find((p) => p.name === 'Ct1')).toMatchObject({ kills: 5, damage: 500 });
    expect(s.players.find((p) => p.name === 'Te1')).toMatchObject({ deaths: 5, alive: true, health: 100 });
  });
});

describe('remote admin password', () => {
  it('drops the old published default and refuses weak ones', async () => {
    const file = path.join(dir, 'settings.json');
    await fs.writeFile(file, JSON.stringify({ onboarded: true, liveToken: 'a'.repeat(32), adminPassword: 'nitron' }));
    const store = new SettingsStore(file);
    expect((await store.load()).adminPassword).toBe('');
    expect((await store.toPublic()).hasAdminPassword).toBe(false);
    await expect(store.update({ adminPassword: 'short' })).rejects.toThrow(/8 characters/);
    await store.update({ adminPassword: 'long enough' });
    expect((await new SettingsStore(file).load()).adminPassword).toBe('long enough');
    expect((await store.toPublic()).hasAdminPassword).toBe(true);
    await store.update({ adminPassword: '' });
    expect((await store.toPublic()).hasAdminPassword).toBe(false);
  });
});
