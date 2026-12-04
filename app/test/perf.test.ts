import { describe, expect, it } from 'vitest';
import { dropDuplicateLogMatches, type MatchRecord } from '../src/core/matches.js';
import { buildStats, type MatchStatsFile } from '../src/core/stats.js';

/** Years of LAN parties: these used to grow with the square (or cube) of the number of matches. */
describe('scales with many matches', () => {
  const n = 1500;
  const maps = ['de_mirage', 'de_inferno', 'de_nuke', 'de_dust2', 'de_ancient'];
  const p2 = (x: number) => String(x).padStart(2, '0');
  const records: MatchRecord[] = [];
  const files: MatchStatsFile[] = [];
  for (let i = 0; i < n; i++) {
    const start = Date.UTC(2026, 0, 1) + i * 3_600_000;
    const map = maps[i % 5];
    const d = new Date(start);
    const id = `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}-${p2(d.getUTCHours())}0000_${map}`;
    const logId = id.replace('0000_', '0005_');
    records.push({ id, map, startedAt: start, lastAt: start + 2_400_000, score: { team1: 13, team2: 11 }, players: [], source: 'backup',
      rounds: Array.from({ length: 24 }, (_, r) => ({ round: r, timestamp: 'x', time: start + r * 100_000, file: `round${p2(r)}.txt` })) } as MatchRecord);
    records.push({ id: logId, map, startedAt: start + 5000, lastAt: start + 2_400_000, score: { team1: 13, team2: 11 }, players: [], rounds: [], source: 'log' } as MatchRecord);
    files.push({ id: logId, map, startedAt: start + 5000, lastAt: start + 2_400_000, finished: true, score: { ct: 13, t: 11 },
      rounds: Array.from({ length: 24 }, (_, r) => ({ round: r + 1, winner: r % 2 ? 'CT' : 'T', reason: 'elimination' })), players: [] } as MatchStatsFile);
  }

  it('links every backup to its log record quickly', () => {
    const t0 = performance.now();
    const kept = dropDuplicateLogMatches(records);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(kept).toHaveLength(n);
    expect(kept.every((m) => m.statsId === m.id.replace('0000_', '0005_'))).toBe(true);
  });

  it('builds the stats report quickly', () => {
    const t0 = performance.now();
    const report = buildStats(records, files);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(report.totals.matches).toBe(n);
    expect(report.totals.detailedMatches).toBe(n);
  });
});
