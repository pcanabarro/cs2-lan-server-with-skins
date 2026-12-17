import { describe, expect, it } from 'vitest';
import { buildStats, validStatsFile, type MatchStatsFile } from '../src/core/stats.js';
import { dropDuplicateLogMatches, linkMatchStats, validMatchRecord, type MatchRecord } from '../src/core/matches.js';
import { MatchState } from '../src/core/live/match.js';
import { parseStatusRoster } from '../src/core/rcon.js';
import { BoundedCache } from '../src/core/boundedCache.js';
import { isPanelNavigation } from '../src/core/navigation.js';
import { backupsToPrune } from '../src/core/setupTransaction.js';

const first: MatchRecord = { id: '20261203-120000_de_nuke', map: 'de_nuke', startedAt: 1000, lastAt: 60_000, rounds: [], players: [], score: { team1: 13, team2: 7 }, source: 'log', finished: true };
const second: MatchRecord = { ...first, id: '20261203-120200_de_nuke', startedAt: 120_000, lastAt: 180_000, score: { team1: 1, team2: 13 } };
const stats = (m: MatchRecord): MatchStatsFile => ({ id: m.id, map: m.map, startedAt: m.startedAt, lastAt: m.lastAt, finished: true, rounds: [], players: [], score: { ct: m.score.team1, t: m.score.team2 } });

describe('explicit match/stat identity', () => {
  it('never associates a nearby match with the latest overlapping stats file', () => {
    const r = buildStats([first, second], [stats(first), stats(second)]);
    expect(r.matches.find((m) => m.id === first.id)?.score).toEqual([13, 7]);
    expect(r.matches.find((m) => m.id === second.id)?.score).toEqual([1, 13]);
  });
  it('migrates an unambiguous backup/log twin to an explicit stats id', () => {
    const backup: MatchRecord = { ...first, id: '20261203-115959_de_nuke', source: 'backup', startedAt: 800, rounds: [{ round: 0, time: 800, timestamp: '', file: 'round00.txt' }] };
    const linked = linkMatchStats([backup, first, second]);
    expect(linked.find((m) => m.id === backup.id)?.statsId).toBe(first.id);
    expect(backup.statsId).toBeUndefined(); // no mutation of caller data
    const r = buildStats(linked, [stats(first), stats(second)]);
    expect(r.matches).toHaveLength(2);
    expect(r.matches.find((m) => m.id === backup.id)?.score).toEqual([13, 7]);
  });
  it('keeps ambiguous legacy records separate instead of guessing', () => {
    const backup: MatchRecord = { ...first, id: '20261203-115959_de_nuke', source: 'backup', rounds: [{ round: 0, time: 1000, timestamp: '', file: 'round00.txt' }] };
    const adjacent = { ...first, id: '20261203-120001_de_nuke', startedAt: 2000 };
    expect(linkMatchStats([backup, first, adjacent])[0].statsId).toBeUndefined();
    expect(dropDuplicateLogMatches([backup, first, adjacent])).toHaveLength(3);
  });
  it('skips malformed record structure rather than crashing history or stats', () => {
    const malformed = { ...first, rounds: undefined };
    expect(validMatchRecord(malformed)).toBe(false);
    expect(buildStats([malformed as unknown as MatchRecord], []).matches).toHaveLength(0);
    expect(validStatsFile({ ...stats(first), rounds: undefined })).toBe(false);
    expect(buildStats([first], [{ ...stats(first), rounds: undefined } as unknown as MatchStatsFile]).matches[0].detailed).toBe(false);
  });
});

describe('connection identity', () => {
  it('parses distinct RCON connection IDs for duplicate names', () => {
    const roster = parseStatusRoster("---------players--------\n1 BOT 0 0 active 0 'Same'\n2 BOT 0 0 active 0 'Same'\n#end");
    expect(roster.map((p) => p.userId)).toEqual([1, 2]);
  });
  it('removes only the missing connection when two players share a name', () => {
    const m = new MatchState();
    m.ingest('"Same<1><[U:1:1]><CT>" entered the game\n"Same<2><[U:1:2]><CT>" entered the game');
    m.syncPresent([{ userId: 2, name: 'Same' }]);
    expect(m.snapshot().players.filter((p) => p.connected)).toHaveLength(1);
    expect(JSON.stringify(m.snapshot())).not.toContain('U:1:');
  });
  it('updates a renamed connection without losing its identity', () => {
    const m = new MatchState(); m.ingest('"Old<2><[U:1:2]><CT>" entered the game');
    const id = m.snapshot().players[0].id;
    m.syncPresent([{ userId: 2, name: 'New' }]);
    expect(m.snapshot().players[0]).toMatchObject({ id, name: 'New', connected: true });
  });
  it('does not resurrect a departed player when a connection ID is reused', () => {
    const m = new MatchState();
    m.ingest('"Old<2><[U:1:1]><CT>" entered the game\n"New<2><[U:1:2]><CT>" entered the game');
    m.syncPresent([{ userId: 2, name: 'New' }]);
    expect(m.snapshot().players.filter((p) => p.connected).map((p) => p.name)).toEqual(['New']);
  });
  it('ignores the shifted connection ID of money lines', () => {
    const m = new MatchState();
    m.ingest('"Nitron<2><[U:1:1]><CT>" entered the game\n"Leo<3><[U:1:2]><TERRORIST>" entered the game');
    m.ingest('"Nitron<3><[U:1:1]><CT>" money change 800+3250 = $4050 (tracked)');
    m.syncPresent([{ userId: 2, name: 'Nitron' }, { userId: 3, name: 'Leo' }]);
    expect(m.snapshot().players.filter((p) => p.connected).map((p) => p.name).sort()).toEqual(['Leo', 'Nitron']);
    expect(m.snapshot().players.find((p) => p.name === 'Nitron')?.money).toBe(4050);
    expect(m.radarIdentity(2)?.name).toBe('Nitron');
    expect(m.radarIdentity(3)?.name).toBe('Leo');
  });
  it('brings back a player that status missed while the map was loading', () => {
    const m = new MatchState(); m.ingest('"Sarge<0><BOT><TERRORIST>" entered the game');
    m.syncPresent([]);
    expect(m.radarIdentity(0)).toBeNull();
    m.syncPresent([{ userId: 0, name: 'Sarge' }]);
    expect(m.radarIdentity(0)?.name).toBe('Sarge');
  });
  it('keeps same-named bots as separate connections', () => {
    const m = new MatchState(); m.ingest('"Bot<4><BOT><CT>" entered the game\n"Bot<5><BOT><CT>" entered the game');
    expect(m.snapshot().players).toHaveLength(2);
  });
});

describe('bounded demo cache', () => {
  it('evicts least-recently-used entries at capacity', () => {
    const c = new BoundedCache<string, number>(2); c.set('a', 1); c.set('b', 2); c.get('a'); c.set('c', 3);
    expect(c.size).toBe(2); expect(c.get('b')).toBeUndefined(); expect(c.get('a')).toBe(1);
  });
  it('replaces revisions of the same path instead of accumulating them', () => {
    const c = new BoundedCache<string, number>(2);
    for (let i = 0; i < 1000; i++) c.set('recording.dem', i);
    expect(c.size).toBe(1); expect(c.get('recording.dem')).toBe(999);
  });
  it('expires cached file info', () => {
    let now = 0; const c = new BoundedCache<string, number>(2, 100, () => now); c.set('a', 1); now = 100;
    expect(c.get('a')).toBeUndefined(); expect(c.size).toBe(0);
  });
});

describe('navigation authority', () => {
  it('allows only the panel origin without userinfo', () => {
    expect(isPanelNavigation('http://localhost:3000/config#settings', 'http://localhost:3000')).toBe(true);
    for (const candidate of ['http://localhost:3000@untrusted.example', 'http://localhost.untrusted.example:3000', 'http://localhost:3001', 'file:///config', 'javascript:alert(1)']) expect(isPanelNavigation(candidate, 'http://localhost:3000')).toBe(false);
  });
});

describe('backup retention policy', () => {
  const backups = [1, 2, 3].map((n) => ({ name: `update-${n}`, createdAt: n, bytes: 80 * 1024 ** 2 }));
  it('enforces both count and byte budget while preserving the newest recovery point', () => {
    expect(backupsToPrune(backups, { keepCount: 2, maxMB: 128 }).sort()).toEqual(['update-1', 'update-2']);
    expect(backupsToPrune(backups, { keepCount: 1, maxMB: 2048 }).sort()).toEqual(['update-1', 'update-2']);
  });
  it('does not delete snapshots when cleanup is disabled', () => expect(backupsToPrune(backups, { keepCount: 0, maxMB: 128 })).toEqual([]));
});
