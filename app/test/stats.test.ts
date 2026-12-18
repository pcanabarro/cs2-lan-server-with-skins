import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hltvRating, MatchState } from '../src/core/live/match.js';
import { RatingRound } from '../src/core/live/rating.js';
import type { MatchRecord } from '../src/core/matches.js';
import { serverPaths, type ServerPaths } from '../src/core/paths.js';
import { buildStats, deleteStatsFor, parseStatsFilter, readStatsFiles, saveMatchStats, type MatchStatsFile } from '../src/core/stats.js';
import {
  applyVetoAction, createVeto, currentStep, parseSetup, planSteps, recordMapResult, remainingMaps, seriesProgress, setMapResult, sideAtRound, type VetoSetup,
} from '../src/core/veto.js';

const ts = (msg: string) => `11/30/2026 - 20:15:01.123 - ${msg}`;
const lines = (...msgs: string[]) => msgs.map(ts).join('\n');
const CT1 = '"Nitron<2><[U:1:1001]><CT>"';
const CT2 = '"Mate<5><[U:1:1003]><CT>"';
const T1 = '"Friend<4><[U:1:1002]><TERRORIST>"';
const T2 = '"Bot Kelvin<3><BOT><TERRORIST>"';
const kill = (a: string, v: string, extra = '') => `${a} [0 0 0] killed ${v} [0 0 0] with "ak47"${extra}`;

describe('detailed match stats', () => {
  function liveMatch() {
    const m = new MatchState(() => 1000);
    m.reset('de_mirage');
    m.ingest(lines(
      'World triggered "Match_Start" on "de_mirage"',
      `${CT1} entered the game`, `${CT2} entered the game`, `${T1} entered the game`, `${T2} entered the game`,
      'World triggered "Round_Start"',
      // Nitron opens, Mate dies, Nitron is left 1v1 and wins it: a 2k with a clutch.
      kill(CT1, T2, ' (headshot) (noscope)'),
      kill(T1, CT2),
      `${CT1} [0 0 0] attacked ${T1} [0 0 0] with "hegrenade" (damage "40") (damage_armor "0") (health "60") (armor "0") (hitgroup "generic")`,
      kill(CT1, T1),
      'Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")',
    ));
    return m;
  }

  it('tracks opening kills, multi-kills, clutches, weapons and utility damage', () => {
    const s = liveMatch().statsSnapshot();
    const nitron = s.players.find((p) => p.name === 'Nitron')!;
    expect(nitron).toMatchObject({
      key: '[U:1:1001]', kills: 2, headshots: 1, firstKills: 1, rounds: 1, multiKills: [0, 1, 0, 0, 0],
      clutchesWon: 1, bestClutch: 1, utilityDamage: 40, special: { noscope: 1 },
    });
    expect(nitron.weapons.ak47).toEqual({ kills: 2, headshots: 1 });
    expect(s.players.find((p) => p.name === 'Bot Kelvin')).toMatchObject({ firstDeaths: 1, bot: true });
    // Friend was also last alive for T (1v1) and lost.
    expect(s.players.find((p) => p.name === 'Friend')).toMatchObject({ clutchesLost: 1 });
  });

  it('keeps SteamIDs out of the public snapshot but rates players', () => {
    const snap = liveMatch().snapshot();
    expect(JSON.stringify(snap)).not.toContain('U:1:');
    expect(snap.players.find((p) => p.name === 'Nitron')!.rating).toBeGreaterThan(1);
  });

  it('shows a rating during round 1, before any round ends', () => {
    const m = new MatchState(() => 1000);
    m.reset('de_nuke');
    m.ingest(lines('World triggered "Match_Start" on "de_nuke"', `${CT1} entered the game`, `${T1} entered the game`, 'World triggered "Round_Start"', kill(CT1, T1)));
    const players = m.snapshot().players;
    expect(players.find((p) => p.name === 'Nitron')!.rating).toBeGreaterThan(1);
    expect(players.find((p) => p.name === 'Friend')!.rating).toBe(0);
    expect(players.find((p) => p.name === 'Nitron')!.lanRating).toBeGreaterThan(1);
    expect(players.find((p) => p.name === 'Friend')!.lanRating).toBeLessThan(1);
    expect(m.statsSnapshot().players.every((p) => p.rounds === 0)).toBe(true);
  });

  it('computes the HLTV 1.0 rating', () => {
    expect(hltvRating(0, 5, 1, [])).toBeNull();
    // An average pro line (0.679 KPR, 0.317 survival, 1.277 RMK) rates 1.00.
    expect(hltvRating(1000, 679, 683, [1277, 0, 0, 0, 0])).toBe(1);
  });
});

describe('live LAN rating', () => {
  const players = [
    { key: 'a', team: 'CT', alive: true, connected: true },
    { key: 'b', team: 'CT', alive: true, connected: true },
    { key: 'c', team: 'T', alive: true, connected: true },
    { key: 'd', team: 'T', alive: true, connected: true },
  ] as const;
  const round = () => {
    const rating = new RatingRound(2);
    for (const p of players) rating.join(p);
    return rating;
  };

  it('uses equipment evidence and defaults to neutral without it', () => {
    const killValue = (victimWeapon?: string) => {
      const r = round();
      r.observeGear('a', 'weapon_ak47');
      if (victimWeapon) r.observeGear('c', victimWeapon);
      r.kill('a', 'c', 'CT', 1000, { ct: 2, t: 2 }, false, players);
      return r.totals().get('a')!.kills;
    };
    expect(killValue()).toBe(1);
    expect(killValue('weapon_glock')).toBeLessThan(1);
    expect(killValue('weapon_awp')).toBeGreaterThan(1);
  });

  it('values a balanced duel over cleanup and splits impact with a damage assist', () => {
    const opening = round();
    opening.hit('b', 'c', 50);
    opening.kill('a', 'c', 'CT', 1000, { ct: 2, t: 2 }, false, players);
    const cleanup = round();
    cleanup.kill('a', 'c', 'CT', 1000, { ct: 2, t: 1 }, false, players);
    const a = opening.totals().get('a')!;
    const b = opening.totals().get('b')!;
    expect(a.swing + b.swing).toBeGreaterThan(cleanup.totals().get('a')!.swing);
    expect(b).toMatchObject({ damage: 50, kast: 1 });
    expect(b.swing).toBeGreaterThan(0);
  });

  it('uses log time to recognize trades in a single batch and resumes from a checkpoint', () => {
    const match = new MatchState(() => 1000);
    match.reset('de_mirage', 'wingman');
    match.ingest(lines('World triggered "Match_Start" on "de_mirage"', ...[CT1, CT2, T1, T2].map(p => `${p} entered the game`)));
    const initial = match.snapshot().players.find(p => p.name === 'Mate')!.lanRating!;
    match.ingest(`11/30/2026 - 20:15:01.000 - ${kill(T1, CT2)}\n11/30/2026 - 20:15:03.000 - ${kill(CT1, T1)}`);
    const traded = match.snapshot().players.find(p => p.name === 'Mate')!.lanRating!;
    expect(traded).toBeGreaterThan(0);
    expect(traded).toBeLessThan(initial);
    match.ingest(lines('Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")'));
    const completed = match.snapshot().players.find(p => p.name === 'Nitron')!.lanRating;
    match.ingest(lines('World triggered "Round_Start"', kill(T2, CT1)));
    match.restoreTo(1);
    match.ingest(lines('Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "2") (T "0")'));
    expect(match.snapshot().players.find(p => p.name === 'Nitron')!.lanRating).not.toBeNull();
    expect(completed).toBeGreaterThan(1);
  });
});

describe('stats report', () => {
  let root: string;
  let paths: ServerPaths;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-stats-'));
    paths = serverPaths(root);
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  const t0 = new Date(2026, 11, 2, 20, 0, 0).getTime();
  const player = (key: string, name: string, team: 'CT' | 'T', kills: number, deaths: number) => ({
    key, name, bot: false, team, kills, deaths, assists: 2, flashAssists: 1, headshots: Math.floor(kills / 2), damage: kills * 90,
    utilityDamage: 30, rounds: 20, firstKills: 3, firstDeaths: 1, multiKills: [5, 2, 1, 0, kills > 20 ? 1 : 0] as [number, number, number, number, number],
    clutchesWon: 1, clutchesLost: 0, bestClutch: 2, plants: 1, defuses: 0, weapons: { ak47: { kills, headshots: 2 } }, special: { penetrated: 1 },
  });
  const file: MatchStatsFile = {
    id: '20261202-200000_de_mirage', map: 'de_mirage', startedAt: t0, lastAt: t0 + 40 * 60000, finished: true,
    score: { ct: 13, t: 7 }, rounds: [{ round: 1, winner: 'CT', reason: 'elimination' }, { round: 2, winner: 'T', reason: 'bomb exploded' }],
    players: [player('[U:1:1]', 'Nitron', 'CT', 25, 10), player('[U:1:2]', 'Friend', 'T', 12, 18)],
  };
  const logRecord: MatchRecord = {
    id: file.id, map: 'de_mirage', startedAt: t0, lastAt: t0 + 40 * 60000, rounds: [], score: { team1: 13, team2: 7 },
    players: [], source: 'log', teamLabels: ['CT', 'T'], finished: true,
  };
  const backupRecord: MatchRecord = {
    id: '20261203-210000_de_nuke', map: 'de_nuke', startedAt: t0 + 86400000, lastAt: t0 + 86400000 + 3600000,
    rounds: [{ round: 1, timestamp: '', time: 0, file: 'round01.txt' }], score: { team1: 5, team2: 13 },
    players: [{ name: 'Nitron', team: 1, kills: 10, deaths: 15, assists: 1, mvps: 2 }, { name: 'Stranger', team: 2, kills: 20, deaths: 8, assists: 0, mvps: 5 }],
  };

  it('filters by period, newest matches and chosen matches', () => {
    const filtered = (filter: Parameters<typeof buildStats>[3]) => buildStats([logRecord, backupRecord], [file], t0, filter);
    const maps = (filter: Parameters<typeof buildStats>[3]) => filtered(filter).matches.map((m) => m.map);
    expect(maps({})).toEqual(['de_nuke', 'de_mirage']);
    expect(maps({ last: 1 })).toEqual(['de_nuke']);
    expect(maps({ to: logRecord.startedAt })).toEqual(['de_mirage']);
    expect(maps({ from: logRecord.startedAt + 1 })).toEqual(['de_nuke']);
    expect(maps({ to: logRecord.startedAt, last: 1 })).toEqual(['de_mirage']); // period first
    expect(maps({ ids: [logRecord.id] })).toEqual(['de_mirage']);
    const r = filtered({ ids: [logRecord.id] });
    expect(r.players.find((p) => p.name === 'Nitron')).toMatchObject({ matches: 1, kills: 25 });
    expect(r.choices.map((m) => m.map)).toEqual(['de_nuke', 'de_mirage']); // the picker still lists every match
    expect(r.records.find((x) => x.label === 'Aces')?.detail).toBe('filtered matches');
    expect(filtered({ from: 1, to: 2 }).totals.matches).toBe(0);
  });

  it('counts only public matches', () => {
    const report = (filter: Parameters<typeof buildStats>[3], ids: string[]) => buildStats([logRecord, backupRecord], [file], t0, filter, new Set(ids));
    const maps = (filter: Parameters<typeof buildStats>[3], ids = [logRecord.id]) => report(filter, ids).matches.map((m) => m.map);
    const r = report({}, [logRecord.id]);
    expect(r.matches.map((m) => m.map)).toEqual(['de_mirage']);
    expect(r.choices.map((m) => m.map)).toEqual(['de_mirage']);
    expect(r.total).toBe(1);
    expect(r.totals).toMatchObject({ matches: 1, players: 2 });
    expect(r.players.find((p) => p.name === 'Nitron')).toMatchObject({ matches: 1, kills: 25 });
    expect(maps({ last: 1 })).toEqual(['de_mirage']); // the newest public one
    expect(maps({ listAll: true })).toEqual(['de_mirage']);
    expect(report({ ids: [backupRecord.id] }, [logRecord.id]).totals.matches).toBe(0); // a private id asked by hand
    expect(maps({}, [])).toEqual([]);
  });

  it('reads the filter from a public query and ignores nonsense', () => {
    expect(parseStatsFilter({})).toEqual({});
    expect(parseStatsFilter({ listAll: 'true' })).toEqual({});
    expect(parseStatsFilter({ from: '1000', to: '2000', last: '5' })).toEqual({ from: 1000, to: 2000, last: 5 });
    expect(parseStatsFilter({ from: '-1', to: 'abc', last: ['5'], ids: '../../etc,x' })).toEqual({});
    expect(parseStatsFilter({ ids: `${backupRecord.id},${logRecord.id},${logRecord.id},../x` })).toEqual({ ids: [backupRecord.id, logRecord.id].sort() });
  });

  it('merges detailed and backup-only matches by player', () => {
    const r = buildStats([logRecord, backupRecord], [file]);
    expect(r.totals).toMatchObject({ matches: 2, detailedMatches: 1, rounds: 38, players: 3, aces: 1 });
    const nitron = r.players.find((p) => p.name === 'Nitron')!;
    expect(nitron).toMatchObject({ matches: 2, wins: 1, losses: 1, kills: 35, deaths: 25, mvps: 2, adr: 113, hsPercent: 48, form: ['L', 'W'] });
    expect(nitron.maps.map((m) => m.map).sort()).toEqual(['de_mirage', 'de_nuke']);
    expect(r.players.find((p) => p.name === 'Stranger')).toMatchObject({ adr: null, rating: null, wins: 1 });
    expect(r.maps.find((m) => m.map === 'de_mirage')).toMatchObject({ ctRounds: 1, tRounds: 1 });
    expect(r.records.find((x) => x.label === 'Most kills')).toMatchObject({ player: 'Nitron', value: '25' });
    expect(r.matches[0].map).toBe('de_nuke'); // newest first
    expect(JSON.stringify(r)).not.toContain('U:1:');
  });

  it('shows the same Rating 3.0 as the live scoreboard, and none for older files', async () => {
    const m = new MatchState(() => t0);
    m.reset('de_mirage', 'wingman');
    m.ingest(lines('World triggered "Match_Start" on "de_mirage"', ...[CT1, CT2, T1, T2].map((p) => `${p} entered the game`), kill(CT1, T1),
      'Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")', 'Game Over: wingman de_mirage score 1:0 after 1 min'));
    const live = m.snapshot().players.find((p) => p.name === 'Nitron')!.lanRating!;
    expect(live).toBeGreaterThan(1);
    await saveMatchStats(paths, m.statsSnapshot(), t0 + 60000);
    const [saved] = await readStatsFiles(paths);
    const fresh = { ...logRecord, id: saved.id, startedAt: saved.startedAt };
    const r = buildStats([fresh], [saved]);
    expect(r.players.find((p) => p.name === 'Nitron')!.lanRating).toBe(live);
    expect(r.matches[0].players.find((p) => p.name === 'Nitron')!.lanRating).toBe(live);
    // A match saved before the totals existed keeps its 1.0 rating and does not change the 3.0 one.
    const old = { ...file, id: '20261201-200000_de_mirage', startedAt: t0 - 86400000 };
    const key = saved.players.find((p) => p.name === 'Nitron')!.key;
    old.players = [{ ...file.players[0], key }];
    const both = buildStats([{ ...logRecord, id: old.id, startedAt: old.startedAt }, fresh], [old, saved]);
    expect(both.players.find((p) => p.name === 'Nitron')).toMatchObject({ matches: 2, lanRating: live });
    expect(both.matches[1].players[0]).toMatchObject({ lanRating: null });
    expect(both.matches[1].players[0].rating).not.toBeNull();
    saved.players[0].lanTotals!.kills = NaN;
    expect(buildStats([fresh], [saved]).matches[0].detailed).toBe(false);
  });

  it('keeps the stats when the other record of the same match stays', async () => {
    const m = new MatchState(() => t0);
    m.reset('de_mirage');
    m.ingest(lines('World triggered "Match_Start" on "de_mirage"', 'World triggered "Round_Start"', kill(CT1, T1), 'Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")'));
    await saveMatchStats(paths, m.statsSnapshot(), t0 + 60000);
    // Same match, two records: the log one is deleted, the backup one (10 s later) stays.
    const backupTwin = { ...logRecord, id: '20261202-200010_de_mirage', statsId: logRecord.id, startedAt: t0 + 10000 };
    await deleteStatsFor(paths, logRecord, [logRecord, backupTwin]);
    expect(await readStatsFiles(paths)).toHaveLength(1);
    await deleteStatsFor(paths, backupTwin, [backupTwin]);
    expect(await readStatsFiles(paths)).toHaveLength(0);
  });

  it('saves, reads and deletes stats files', async () => {
    const m = new MatchState(() => t0);
    m.reset('de_mirage');
    m.ingest(lines('World triggered "Match_Start" on "de_mirage"', 'World triggered "Round_Start"', kill(CT1, T1), 'Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")'));
    expect(await saveMatchStats(paths, m.statsSnapshot(), t0 + 60000)).toBe(file.id);
    expect(await readStatsFiles(paths)).toHaveLength(1);
    await deleteStatsFor(paths, logRecord);
    expect(await readStatsFiles(paths)).toHaveLength(0);
  });
});

describe('map veto', () => {
  const MAPS = ['de_ancient', 'de_anubis', 'de_dust2', 'de_inferno', 'de_mirage', 'de_nuke', 'de_train'];
  const setup = (format: 'bo1' | 'bo3' | 'bo5' | 'bo7', pool = MAPS): VetoSetup => parseSetup({ format, pool, teams: ['Alpha', 'Bravo'] }) as VetoSetup;

  it('plans the usual tournament order', () => {
    expect(planSteps(7, 3).map((s) => `${s.team}${s.action}`)).toEqual(['0ban', '1ban', '0pick', '1pick', '0ban', '1ban']);
    expect(planSteps(7, 1).every((s) => s.action === 'ban')).toBe(true);
    expect(planSteps(3, 3).map((s) => s.action)).toEqual(['pick', 'pick']);
  });

  it('validates the setup', () => {
    expect(parseSetup({ format: 'bo3', pool: ['de_mirage'] })).toMatch(/at least 3/);
    expect(parseSetup({ format: 'bo9', pool: MAPS })).toMatch(/BO1/);
    expect(parseSetup({ format: 'bo1', pool: ['de_mirage', 'bad map;quit'], teams: ['"; quit', ''] })).toEqual({
      format: 'bo1', mode: 'veto', pool: ['de_mirage'], teams: ['quit', 'Team B'],
    });
  });

  it('runs a BO3: picks get a side from the other team, the decider from the team that did not ban last', () => {
    const v = createVeto(setup('bo3'));
    expect(applyVetoAction(v, 1, { action: 'ban', map: 'de_nuke' })).toMatch(/Alpha's turn/);
    expect(applyVetoAction(v, 0, { action: 'ban', map: 'de_nuke' })).toBeNull();
    expect(applyVetoAction(v, 1, { action: 'ban', map: 'de_nuke' })).toMatch(/not available/);
    applyVetoAction(v, 1, { action: 'ban', map: 'de_train' });
    applyVetoAction(v, 0, { action: 'pick', map: 'de_mirage' });
    expect(currentStep(v)).toMatchObject({ team: 1, action: 'side', map: 'de_mirage' });
    applyVetoAction(v, 1, { action: 'side', side: 'CT' });
    applyVetoAction(v, 1, { action: 'pick', map: 'de_inferno' });
    applyVetoAction(v, 0, { action: 'side', side: 'knife' });
    applyVetoAction(v, 0, { action: 'ban', map: 'de_ancient' });
    applyVetoAction(v, 1, { action: 'ban', map: 'de_anubis' });
    expect(remainingMaps(v)).toEqual(['de_dust2']);
    expect(currentStep(v)).toMatchObject({ team: 0, action: 'side', map: 'de_dust2' });
    applyVetoAction(v, 0, { action: 'side', side: 'T' });
    expect(v.status).toBe('done');
    expect(v.series).toEqual([
      { map: 'de_mirage', pickedBy: 0, startsCt: 1, knife: false },
      { map: 'de_inferno', pickedBy: 1, startsCt: null, knife: true },
      { map: 'de_dust2', pickedBy: null, startsCt: 1, knife: false },
    ]);
  });

  it('runs a BO7: seven maps are only picks and a decider, extra maps add bans, first to 4', () => {
    expect(parseSetup({ format: 'bo7', pool: MAPS.slice(1) })).toMatch(/at least 7/);
    expect(planSteps(9, 7).map((s) => s.action)).toEqual(['ban', 'ban', ...Array(6).fill('pick')]);
    const v = createVeto(setup('bo7'));
    while (v.status === 'running') {
      const step = currentStep(v)!;
      expect(applyVetoAction(v, step.team, step.action === 'side' ? { action: 'side', side: 'CT' } : { action: step.action, map: remainingMaps(v)[0] })).toBeNull();
    }
    expect(v.series.map((m) => m.map)).toEqual(MAPS);
    expect(v.series.map((m) => m.pickedBy)).toEqual([0, 1, 0, 1, 0, 1, null]);
    for (const i of [0, 1, 2]) setMapResult(v, i, 0);
    expect(seriesProgress(v)).toMatchObject({ needed: 4, winner: null, next: 3 });
    setMapResult(v, 3, 0);
    expect(seriesProgress(v)).toMatchObject({ winner: 0, next: null });
  });

  it('with exactly the maps of the series, only orders them', () => {
    const v = createVeto(setup('bo1', ['de_mirage']));
    expect(currentStep(v)).toMatchObject({ team: 1, action: 'side', map: 'de_mirage' });
  });

  it('knows each side per round (MR12, overtime in MR3 halves)', () => {
    expect([1, 12, 13, 24, 25, 27, 28, 30, 31, 33, 34, 36, 37].map((r) => sideAtRound(0, 0, r))).toEqual(['CT', 'CT', 'T', 'T', 'T', 'T', 'CT', 'CT', 'CT', 'CT', 'T', 'T', 'T']);
    // Sides seen in the log of a real server with mp_maxrounds 2 and mp_overtime_maxrounds 4.
    expect([1, 2, 3, 4, 5, 6, 7].map((r) => sideAtRound(0, 0, r, { maxRounds: 2, otMaxRounds: 4 }))).toEqual(['CT', 'T', 'T', 'T', 'CT', 'CT', 'CT']);
    expect(sideAtRound(0, 1, 5)).toBe('T');
  });

  it('follows a custom match length (mp_maxrounds 4, OT of 6)', () => {
    const mr2 = { maxRounds: 4, otMaxRounds: 6 };
    expect([1, 2, 3, 4, 5, 7, 8, 10, 11].map((r) => sideAtRound(0, 0, r, mr2))).toEqual(['CT', 'CT', 'T', 'T', 'T', 'T', 'CT', 'CT', 'CT']);
    const v = createVeto(setup('bo1', ['de_mirage']));
    applyVetoAction(v, 1, { action: 'side', side: 'CT' }); // Bravo starts CT
    // 3:1 after 4 rounds of MR2: the half was after round 2, so Alpha is CT at the end and won.
    expect(recordMapResult(v, 'de_mirage', { ct: 3, t: 1 }, 1, mr2)).toBe(true);
    expect(v.series[0].result).toMatchObject({ winner: 0, score: [3, 1] });
  });

  it('gives an overtime win to the right team', () => {
    const v = createVeto(setup('bo1', ['de_mirage']));
    applyVetoAction(v, 1, { action: 'side', side: 'T' }); // Alpha starts CT, so it is CT again at the end of the first overtime
    expect(recordMapResult(v, 'de_mirage', { ct: 16, t: 13 }, 1)).toBe(true);
    expect(v.series[0].result).toMatchObject({ winner: 0, score: [16, 13] });
  });

  it('records map results, follows the series and ends it', () => {
    const v = createVeto({ ...setup('bo3', ['de_dust2', 'de_nuke', 'de_mirage']) });
    // No bans: picks set the order; sides: Bravo starts CT on Dust2, Alpha on Nuke, knife on the decider.
    applyVetoAction(v, 0, { action: 'pick', map: 'de_dust2' });
    applyVetoAction(v, 1, { action: 'side', side: 'CT' });
    applyVetoAction(v, 1, { action: 'pick', map: 'de_nuke' });
    applyVetoAction(v, 0, { action: 'side', side: 'CT' });
    applyVetoAction(v, 0, { action: 'side', side: 'knife' });
    expect(v.status).toBe('done');
    expect(seriesProgress(v)).toEqual({ wins: [0, 0], needed: 2, winner: null, next: 0, complete: false });

    // Dust2 ends 13:7 after 20 rounds; Alpha started T, so after the half it is CT: Alpha won 13-7.
    expect(recordMapResult(v, 'de_dust2', { ct: 13, t: 7 }, 1)).toBe(true);
    expect(v.series[0].result).toEqual({ winner: 0, score: [13, 7], source: 'auto', at: 1 });
    expect(recordMapResult(v, 'de_dust2', { ct: 1, t: 13 }, 2)).toBe(false); // already played
    expect(seriesProgress(v).next).toBe(1);

    // The host fixes Nuke by hand: Bravo won.
    expect(setMapResult(v, 1, 1)).toBeNull();
    expect(seriesProgress(v)).toMatchObject({ wins: [1, 1], next: 2 });

    // Knife decider: the app cannot tell who is who, the host confirms.
    recordMapResult(v, 'de_mirage', { ct: 10, t: 13 }, 3);
    expect(v.series[2].result).toMatchObject({ winner: null, score: [10, 13] });
    setMapResult(v, 2, 0);
    expect(v.series[2].result).toMatchObject({ winner: 0, score: [13, 10], source: 'manual' });
    expect(seriesProgress(v)).toEqual({ wins: [2, 1], needed: 2, winner: 0, next: null, complete: true });
    expect(recordMapResult(v, 'de_inferno', { ct: 13, t: 2 })).toBe(false); // not in the series
    setMapResult(v, 2, undefined);
    expect(v.series[2].result).toBeUndefined();
  });

  it('draws maps, order and sides in random mode', () => {
    const v = createVeto({ ...setup('bo3'), mode: 'random' }, 0, () => 0);
    expect(v.status).toBe('done');
    expect(v.series.map((s) => s.map)).toEqual(['de_ancient', 'de_anubis', 'de_dust2']);
    expect(v.series.every((s) => s.startsCt === 0)).toBe(true);
  });
});
