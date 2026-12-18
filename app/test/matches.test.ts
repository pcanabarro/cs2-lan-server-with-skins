import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  archivedRoundPath, assignDemos, listMatchHistory, parseBackup, parseDemoName, parseKeyValues, readMatches,
  deleteMatch, matchesDir, readPublicMatches, RESTORE_FILE, saveLogMatch, setDemoValid, setMatchPublic, stageRestore, syncMatchArchive,
} from '../src/core/matches.js';
import { serverPaths, type ServerPaths } from '../src/core/paths.js';
import { parseStatusMap } from '../src/core/rcon.js';

function backup(opts: { ts: string; map?: string; round: number; first?: [number, number]; second?: [number, number] }) {
  const [a1, b1] = opts.first ?? [0, 0];
  const second = opts.second ? `\t"SecondHalfScore"\n\t{\n\t\t"team1"\t\t"${opts.second[0]}"\n\t\t"team2"\t\t"${opts.second[1]}"\n\t}\n` : '';
  return `"SaveFile"
{
\t"timestamp"\t\t"${opts.ts}"
\t"map"\t\t"${opts.map ?? 'de_overpass'}"
\t"round"\t\t"${opts.round}"
\t"FirstHalfScore"
\t{
\t\t"team1"\t\t"${a1}"
\t\t"team2"\t\t"${b1}"
\t}
${second}\t"PlayersOnTeam1"
\t{
\t\t"200146876"
\t\t{
\t\t\t"name"\t\t"flp9"
\t\t\t"kills"\t\t"26"
\t\t\t"assists"\t\t"0"
\t\t\t"deaths"\t\t"11"
\t\t\t"mvps"\t\t"6"
\t\t\t"Items"
\t\t\t{
\t\t\t\t"item"\t\t"weapon_knife"
\t\t\t}
\t\t}
\t}
\t"PlayersOnTeam2"
\t{
\t\t"55"
\t\t{
\t\t\t"name"\t\t"Name with \\"quotes\\""
\t\t\t"kills"\t\t"9"
\t\t\t"deaths"\t\t"20"
\t\t\t"assists"\t\t"3"
\t\t}
\t}
}
`;
}

describe('round backups', () => {
  it('parses KeyValues with nested blocks and comments', () => {
    expect(parseKeyValues('"a" { "b" "1" // note\n "c" { "d" "x y" } }')).toEqual({ a: { b: '1', c: { d: 'x y' } } });
  });

  it('reads map, round, score (all halves) and players', () => {
    const info = parseBackup(backup({ ts: '2026-08-22 03:45:55', round: 20, first: [9, 3], second: [4, 4] }))!;
    expect(info).toMatchObject({ map: 'de_overpass', round: 20, score: { team1: 13, team2: 7 } });
    expect(info.time).toBe(new Date(2026, 7, 22, 3, 45, 55).getTime());
    expect(info.players).toEqual([
      { name: 'flp9', team: 1, kills: 26, deaths: 11, assists: 0, mvps: 6 },
      { name: 'Name with \\"quotes\\"', team: 2, kills: 9, deaths: 20, assists: 3, mvps: 0 },
    ]);
  });

  it('rejects files that are not round backups', () => {
    expect(parseBackup('"Other" { "x" "1" }')).toBeNull();
  });

  it('reads the map from status', () => {
    expect(parseStatusMap('loaded spawngroup(  1)  : SV:  [1: de_dust2 | main lump | mapload]')).toBe('de_dust2');
    expect(parseStatusMap('nothing')).toBeNull();
  });
});

describe('match archive', () => {
  let root: string;
  let paths: ServerPaths;
  const write = (name: string, text: string) => fs.writeFile(path.join(paths.csgoDir, name), text);

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-matches-'));
    paths = serverPaths(root);
    await fs.mkdir(paths.csgoDir, { recursive: true });
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('archives rounds once and survives the server overwriting them', async () => {
    await write('backup_round00.txt', backup({ ts: '2026-08-22 03:13:00', round: 0 }));
    await write('backup_round01.txt', backup({ ts: '2026-08-22 03:14:00', round: 1, first: [1, 0] }));
    expect(await syncMatchArchive(paths)).toMatchObject({ archived: 2 });
    expect(await syncMatchArchive(paths)).toMatchObject({ archived: 0 });

    // Crash, then a new match on another map overwrites round 0 and 1.
    await write('backup_round00.txt', backup({ ts: '2026-08-22 05:00:00', map: 'de_nuke', round: 0 }));
    await write('backup_round01.txt', backup({ ts: '2026-08-22 05:02:00', map: 'de_nuke', round: 1, first: [0, 1] }));
    await syncMatchArchive(paths);

    const matches = await readMatches(paths);
    expect(matches.map((m) => [m.map, m.rounds.map((r) => r.round)])).toEqual([['de_nuke', [0, 1]], ['de_overpass', [0, 1]]]);
    expect(matches[1].score).toEqual({ team1: 1, team2: 0 });
    const old = await archivedRoundPath(paths, matches[1].id, 1);
    expect(await fs.readFile(old!, 'utf8')).toContain('03:14:00');
  });

  it('keeps rounds replayed after a restore in the same match, and a new round 0 starts a new one', async () => {
    await write('backup_round00.txt', backup({ ts: '2026-08-22 03:13:00', round: 0 }));
    await write('backup_round05.txt', backup({ ts: '2026-08-22 03:25:00', round: 5, first: [4, 1] }));
    await syncMatchArchive(paths);
    // Server crashed, restored round 4 and played round 5 again.
    await write('backup_round05.txt', backup({ ts: '2026-08-22 03:40:00', round: 5, first: [3, 2] }));
    await syncMatchArchive(paths);
    let matches = await readMatches(paths);
    expect(matches).toHaveLength(1);
    expect(matches[0].rounds.map((r) => r.timestamp)).toEqual(['2026-08-22 03:13:00', '2026-08-22 03:40:00']);
    expect(matches[0].score).toEqual({ team1: 3, team2: 2 });

    // mp_restartgame on the same map: new round 0 = new match.
    await write('backup_round00.txt', backup({ ts: '2026-08-22 03:50:00', round: 0 }));
    await syncMatchArchive(paths);
    matches = await readMatches(paths);
    expect(matches).toHaveLength(2);
  });

  it('pairs demos with their match and stages a restore', async () => {
    await write('backup_round00.txt', backup({ ts: '2026-08-22 03:13:00', round: 0 }));
    await write('backup_round03.txt', backup({ ts: '2026-08-22 03:20:00', round: 3 }));
    await write('auto-20260822-0301-de_overpass-My_Server.dem', 'demo');
    await write('auto-20260822-0301-de_nuke-My_Server.dem', 'other map');
    await syncMatchArchive(paths);

    const { matches, otherDemos } = await listMatchHistory(paths);
    expect(matches[0].demos.map((d) => d.name)).toEqual(['auto-20260822-0301-de_overpass-My_Server.dem']);
    expect(otherDemos.map((d) => d.name)).toEqual(['auto-20260822-0301-de_nuke-My_Server.dem']);

    expect(await stageRestore(paths, matches[0].id, 3)).toEqual({ map: 'de_overpass' });
    expect(await fs.readFile(path.join(paths.csgoDir, RESTORE_FILE), 'utf8')).toContain('"round"\t\t"3"');
    expect(await stageRestore(paths, '../../etc', 3)).toBeNull();
    expect(await archivedRoundPath(paths, matches[0].id, 7)).toBeNull();
  });

  it('parses demo names and assigns demos by time window', () => {
    const t = new Date(2026, 3, 2, 16, 16).getTime();
    expect(parseDemoName('auto-20260402-1616-de_dust2-CS2_LAN_-_Nitron.dem')).toEqual({ time: t, map: 'de_dust2' });
    const m = { id: 'x', map: 'de_dust2', startedAt: t + 20 * 60_000, lastAt: t + 60 * 60_000 };
    const late = { name: 'auto-20260402-2000-de_dust2-H.dem', path: '', mtime: 0, size: 1 };
    const ok = { name: 'auto-20260402-1616-de_dust2-H.dem', path: '', mtime: 0, size: 1 };
    const out = assignDemos([m], [ok, late]);
    expect(out.get('x')?.map((d) => d.name)).toEqual([ok.name]);
    expect(out.get('')?.map((d) => d.name)).toEqual([late.name]);
  });
});

describe('demo pairing', () => {
  it('keeps only the demo recording at round 0 plus demos started during the match', () => {
    const at = (h: number, m: number) => new Date(2026, 7, 22, h, m).getTime();
    const demo = (name: string) => ({ name, path: '', mtime: 0, size: 1 });
    const match = { id: 'm', map: 'de_overpass', startedAt: at(3, 13), lastAt: at(3, 45) };
    const out = assignDemos([match], [
      demo('auto-20260822-0235-de_overpass-H.dem'), // earlier session
      demo('auto-20260822-0312-de_overpass-H.dem'), // recording when the match started
      demo('auto-20260822-0330-de_overpass-H.dem'), // after a crash
    ]);
    expect(out.get('m')?.map((d) => d.name)).toEqual(['auto-20260822-0312-de_overpass-H.dem', 'auto-20260822-0330-de_overpass-H.dem']);
    expect(out.get('')?.map((d) => d.name)).toEqual(['auto-20260822-0235-de_overpass-H.dem']);
  });
});

describe('demo info', () => {
  it('reads the playback time from the DEM_FileInfo block', async () => {
    const { parseDemoFileInfo } = await import('../src/core/demos.js');
    const header = Buffer.from('PBDEMS2\0\0\0\0\0\0\0\0\0', 'latin1');
    // Real bytes from a 28 min demo: cmd 2, tick, size 13, field 1 = float 1692.48 s
    const tail = Buffer.from('029fce060d0d808fd344109fce0618c2b706', 'hex');
    expect(parseDemoFileInfo(header, tail)).toBe(1692);
    expect(parseDemoFileInfo(header, null)).toBeNull();
    expect(parseDemoFileInfo(Buffer.from('not a demo at all'), tail)).toBeNull();
  });

  it('flags short or tiny demos as tests', async () => {
    const { readDemoInfo } = await import('../src/core/demos.js');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-demo-'));
    const file = path.join(dir, 'auto-20260822-0312-de_mirage-H.dem');
    await fs.writeFile(file, Buffer.from('PBDEMS2\0\0\0\0\0\0\0\0\0', 'latin1'));
    expect(await readDemoInfo({ name: path.basename(file), path: file, mtime: 1, size: 16 })).toEqual({ durationSec: null, complete: false, test: true });
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('matches from the server log', () => {
  let root: string;
  let paths: ServerPaths;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2-logmatch-'));
    paths = serverPaths(root);
    await fs.mkdir(paths.csgoDir, { recursive: true });
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  const started = new Date(2026, 11, 2, 11, 36, 0).getTime();
  const player = (name: string, team: 'CT' | 'T' | 'NONE', kills: number) => ({
    id: 1, name, team, bot: false, kills, deaths: 1, assists: 0, headshots: 0, damage: 0, adr: 0, hsPercent: 0, money: null, alive: true, connected: true,
    health: 100, rounds: 0, rating: null,
  });
  const snap = (rounds: number, phase: 'live' | 'over' = 'live') => ({
    map: 'de_mirage', phase, startedAt: started, score: { ct: rounds - 1, t: 1 },
    players: [player('nitron', 'T', 3), player('flp9', 'CT', 2), player('SourceTV', 'NONE', 0)],
    rounds: Array.from({ length: rounds }, (_, i) => ({ round: i + 1, winner: 'CT' as const, reason: 'Elimination' })),
  });

  it('saves the live match without backups and keeps updating it', async () => {
    expect(await saveLogMatch(paths, { ...snap(1), rounds: [] })).toBeNull();
    const id = await saveLogMatch(paths, snap(2), started + 4 * 60000);
    await saveLogMatch(paths, snap(6, 'over'), started + 12 * 60000);
    const [m] = await readMatches(paths);
    expect(m.id).toBe(id);
    expect(m).toMatchObject({ source: 'log', map: 'de_mirage', rounds: [], score: { team1: 5, team2: 1 }, teamLabels: ['CT', 'T'], finished: true });
    expect(m.players.map((p) => [p.name, p.team])).toEqual([['nitron', 2], ['flp9', 1]]);
    const { matches } = await listMatchHistory(paths);
    expect(matches).toHaveLength(1);
  });

  it('a backup record of the same match replaces the log record', async () => {
    await saveLogMatch(paths, snap(2), started + 4 * 60000);
    const ts = (min: number) => `2026-12-02 11:${String(36 + min).padStart(2, '0')}:00`;
    await fs.writeFile(path.join(paths.csgoDir, 'backup_round00.txt'), backup({ ts: ts(0).replace(':36:00', ':35:58'), map: 'de_mirage', round: 0 }));
    await fs.writeFile(path.join(paths.csgoDir, 'backup_round01.txt'), backup({ ts: ts(2), map: 'de_mirage', round: 1 }));
    await syncMatchArchive(paths);
    const { matches } = await listMatchHistory(paths);
    expect(matches).toHaveLength(1);
    expect(matches[0].rounds.length).toBeGreaterThan(0);
    expect(matches[0].source).toBe('backup');
  });

  it('a deleted match stays deleted (backups still in game/csgo, log recorder still running)', async () => {
    const ts = (min: number) => `2026-12-02 11:${String(36 + min).padStart(2, '0')}:00`;
    await fs.writeFile(path.join(paths.csgoDir, 'backup_round00.txt'), backup({ ts: ts(0), map: 'de_mirage', round: 0 }));
    await fs.writeFile(path.join(paths.csgoDir, 'backup_round01.txt'), backup({ ts: ts(2), map: 'de_mirage', round: 1 }));
    await syncMatchArchive(paths);
    const [backupMatch] = await readMatches(paths);
    const logId = await saveLogMatch(paths, { ...snap(2), startedAt: started + 60 * 60000 * 3 });
    expect(await readMatches(paths)).toHaveLength(2);

    expect(await deleteMatch(paths, backupMatch.id)).toBe(true);
    expect(await deleteMatch(paths, logId!)).toBe(true);
    expect(await deleteMatch(paths, logId!)).toBe(false);
    expect(await deleteMatch(paths, '../etc')).toBe(false);

    expect(await syncMatchArchive(paths)).toMatchObject({ archived: 0 });
    expect(await saveLogMatch(paths, { ...snap(3), startedAt: started + 60 * 60000 * 3 })).toBeNull();
    expect(await readMatches(paths)).toHaveLength(0);
  });

  it('keeps a match public when it is saved again, when its backups take over, and until it is hidden or deleted', async () => {
    const shown = async () => (await listMatchHistory(paths)).matches.map((m) => m.public);
    const id = (await saveLogMatch(paths, snap(2), started + 4 * 60000))!;
    expect(await shown()).toEqual([false]); // private by default
    await setMatchPublic(paths, { id }, true);
    await saveLogMatch(paths, snap(3), started + 6 * 60000);
    expect(await shown()).toEqual([true]);

    await fs.writeFile(path.join(paths.csgoDir, 'backup_round00.txt'), backup({ ts: '2026-12-02 11:35:58', map: 'de_mirage', round: 0 }));
    await fs.writeFile(path.join(paths.csgoDir, 'backup_round01.txt'), backup({ ts: '2026-12-02 11:38:00', map: 'de_mirage', round: 1 }));
    await syncMatchArchive(paths);
    const [m] = (await listMatchHistory(paths)).matches;
    expect(m).toMatchObject({ source: 'backup', public: true });

    await setMatchPublic(paths, m, false);
    expect(await shown()).toEqual([false]);
    await Promise.all([setMatchPublic(paths, m, true), setMatchPublic(paths, { id: '20261201-100000_de_nuke' }, true)]);
    expect([...await readPublicMatches(paths)].sort()).toEqual(['20261201-100000_de_nuke', m.id].sort());
    await deleteMatch(paths, m.id);
    expect([...await readPublicMatches(paths)]).toEqual(['20261201-100000_de_nuke']);
  });

  it('a match deleted while it is played does not come back with its next rounds', async () => {
    const write = (round: number, min: number) => fs.writeFile(path.join(paths.csgoDir, `backup_round0${round}.txt`), backup({ ts: `2026-12-02 11:${36 + min}:00`, map: 'de_mirage', round }));
    await write(0, 0); await write(1, 2);
    await syncMatchArchive(paths);
    const [m] = await readMatches(paths);
    await deleteMatch(paths, m.id);
    for (const [round, min] of [[2, 4], [3, 6]]) {
      await write(round, min);
      expect(await syncMatchArchive(paths)).toMatchObject({ archived: 0 });
    }
    expect(await readMatches(paths)).toHaveLength(0);
    await write(0, 10); await write(1, 12); // the next match is saved as usual
    await syncMatchArchive(paths);
    expect((await readMatches(paths)).map((x) => x.rounds.length)).toEqual([2]);
  });

  it('deleting a match also deletes its hidden log record', async () => {
    const logId = await saveLogMatch(paths, snap(2), started + 4 * 60000);
    const dir = path.join(matchesDir(paths), '20261202-113555_de_mirage');
    const [log] = await readMatches(paths);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'match.json'), JSON.stringify({ ...log, id: path.basename(dir), startedAt: started - 5000, source: 'backup',
      rounds: [{ round: 1, timestamp: '', time: started, file: 'round01.txt' }] }));
    expect((await listMatchHistory(paths)).matches.map((m) => m.id)).toEqual([path.basename(dir)]);
    await deleteMatch(paths, path.basename(dir));
    expect((await listMatchHistory(paths)).matches).toEqual([]);
    expect(await saveLogMatch(paths, snap(3))).toBeNull();
    expect(logId).not.toBeNull();
  });

  it('marks a short demo as a real match', async () => {
    const replays = path.join(paths.csgoDir, 'replays');
    await fs.mkdir(replays, { recursive: true });
    const name = 'auto-20261202-1107-de_mirage-CS2_LAN.dem';
    await fs.writeFile(path.join(replays, name), Buffer.alloc(2048));
    let { otherDemos } = await listMatchHistory(paths);
    expect(otherDemos[0]).toMatchObject({ name, test: true, valid: false });
    await setDemoValid(paths, name, true);
    ({ otherDemos } = await listMatchHistory(paths));
    expect(otherDemos[0]).toMatchObject({ name, test: false, valid: true });
    await setDemoValid(paths, name, false);
    ({ otherDemos } = await listMatchHistory(paths));
    expect(otherDemos[0]).toMatchObject({ test: true, valid: false });
  });
});
