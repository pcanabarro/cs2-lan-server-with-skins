/**
 * Stats page data. Every match the app follows through the server log leaves a detailed file in
 * <serverDir>/lan-host/stats/<matchId>.json (headshots, damage, opening kills, multi-kills, clutches,
 * weapons). Matches known only from CS2 round backups still count, with kills, deaths and assists.
 *
 * buildStats() merges both into one public report. It sends player names only: SteamIDs stay on disk.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { hltvRating, type MatchStatsSnapshot, type PlayerMatchStats, type RoundResult } from './live/match.js';
import { addRating, emptyRating, lanRating, type RatingTotals } from './live/rating.js';
import { dropDuplicateLogMatches, linkMatchStats, isDeletedMatch, isMatchId, isPublicMatch, makeMatchId, readMatches, readPublicMatches, type MatchRecord } from './matches.js';
import type { ServerPaths } from './paths.js';
import type { GameMode } from './launcher.js';
import { isGameMode } from './launcher.js';
import { object, text, integer, timestamp, mapName, optionalBoolean } from './schema.js';

export interface MatchStatsFile {
  complete?: boolean;
  mode?: GameMode;
  maxRounds?: number;
  otMaxRounds?: number;
  id: string;
  map: string;
  startedAt: number;
  lastAt: number;
  finished: boolean;
  score: { ct: number; t: number };
  rounds: RoundResult[];
  players: PlayerMatchStats[];
}

/** Explicit lifecycle wins over score heuristics. Legacy backups only: MR12/MR8, MR3 overtime. */
export function matchFinished(score: readonly number[], explicit?: boolean, mode: GameMode = 'competitive'): boolean {
  if (explicit !== undefined) return explicit;
  if (mode !== 'competitive' && mode !== 'wingman') return false;
  const regulation = mode === 'wingman' ? 16 : 24;
  const total = score[0] + score[1];
  const target = total <= regulation ? regulation / 2 + 1 : regulation / 2 + 4 + Math.floor((total - regulation - 1) / 6) * 3;
  return Number.isInteger(total) && Math.max(...score) >= target && Math.abs(score[0] - score[1]) >= 2;
}

export function statsDir(paths: ServerPaths): string {
  return path.join(paths.serverDir, 'lan-host', 'stats');
}

/** Saves the detailed stats of the match being played (overwritten at every round end). */
export async function saveMatchStats(paths: ServerPaths, snap: MatchStatsSnapshot, now = Date.now()): Promise<string | null> {
  if (!snap.map || !snap.startedAt || snap.rounds.length === 0) return null;
  const id = makeMatchId(snap.startedAt, snap.map);
  if (await isDeletedMatch(paths, id)) return null;
  const file: MatchStatsFile = {
    id, map: snap.map, mode: snap.mode, complete: snap.complete, maxRounds: snap.maxRounds, otMaxRounds: snap.otMaxRounds, startedAt: snap.startedAt, lastAt: now, finished: snap.phase === 'over',
    score: snap.score, rounds: snap.rounds, players: snap.players,
  };
  await fs.mkdir(statsDir(paths), { recursive: true });
  const dest = path.join(statsDir(paths), `${id}.json`);
  await fs.writeFile(`${dest}.tmp`, JSON.stringify(file));
  await fs.rename(`${dest}.tmp`, dest);
  return id;
}

/** A match left unfinished this long ago can still be the one on the server (a restore or a long pause included). */
const RESUME_WINDOW_MS = 2 * 60 * 60 * 1000;

/** The newest stats file, when its match was still being played: what an app restart resumes from. */
export async function loadUnfinishedStats(paths: ServerPaths, now = Date.now()): Promise<MatchStatsFile | null> {
  const names = (await fs.readdir(statsDir(paths)).catch(() => [] as string[])).filter((n) => n.endsWith('.json')).sort();
  const newest = names.at(-1); // ids start with the date
  if (!newest) return null;
  const file: unknown = await fs.readFile(path.join(statsDir(paths), newest), 'utf8').then(JSON.parse).catch(() => null);
  if (!validStatsFile(file) || file.finished || now - file.lastAt > RESUME_WINDOW_MS) return null;
  return file;
}

const validRating = (v: unknown) => v === undefined || (object(v) && Object.keys(emptyRating()).every((k) => Number.isFinite(v[k])) && integer(v.rounds));

export function validStatsFile(v: unknown): v is MatchStatsFile {
  if (!object(v) || !isMatchId(v.id as string) || !mapName(v.map) || !timestamp(v.startedAt) || !timestamp(v.lastAt) || v.lastAt < v.startedAt || typeof v.finished !== 'boolean' || !optionalBoolean(v.complete)) return false;
  if (v.mode !== undefined && !isGameMode(v.mode)) return false;
  if ((v.maxRounds !== undefined && !integer(v.maxRounds, 1, 99)) || (v.otMaxRounds !== undefined && !integer(v.otMaxRounds, 1, 99))) return false;
  if (!object(v.score) || !integer(v.score.ct) || !integer(v.score.t) || !Array.isArray(v.rounds) || v.rounds.length > 1000 || !v.rounds.every((r) => object(r) && integer(r.round, 1, 1000) && ['CT', 'T', 'SPEC', 'NONE'].includes(r.winner as string) && text(r.reason))) return false;
  const counters = ['deaths', 'assists', 'flashAssists', 'headshots', 'damage', 'utilityDamage', 'rounds', 'firstKills', 'firstDeaths', 'clutchesWon', 'clutchesLost', 'bestClutch', 'plants', 'defuses'];
  return Array.isArray(v.players) && v.players.length <= 128 && v.players.every((p) => object(p) && text(p.key, 128) && text(p.name) && validRating(p.lanTotals) && typeof p.bot === 'boolean' && ['CT', 'T', 'SPEC', 'NONE'].includes(p.team as string) && integer(p.kills, -1_000_000) && counters.every((k) => integer(p[k])) &&
    Array.isArray(p.multiKills) && p.multiKills.length === 5 && p.multiKills.every((n) => integer(n)) && object(p.weapons) && Object.entries(p.weapons).length <= 128 && Object.entries(p.weapons).every(([k, w]) => /^[a-z0-9_]{1,64}$/i.test(k) && !['__proto__', 'constructor', 'prototype'].includes(k) && object(w) && integer(w.kills) && integer(w.headshots)) &&
    object(p.special) && Object.entries(p.special).length <= 64 && Object.entries(p.special).every(([k, n]) => /^[a-z0-9_]{1,64}$/i.test(k) && !['__proto__', 'constructor', 'prototype'].includes(k) && integer(n)));
}

export async function readStatsFiles(paths: ServerPaths): Promise<MatchStatsFile[]> {
  const dir = statsDir(paths);
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const out: MatchStatsFile[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const file = path.join(dir, name);
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size > 4 * 1024 ** 2) continue;
      const f = JSON.parse(await fs.readFile(file, 'utf8')) as MatchStatsFile;
      if (validStatsFile(f) && `${f.id}.json` === name) out.push(f);
    } catch {
      // Half-written or foreign file: skip.
    }
  }
  return out;
}

/**
 * Removes the stats files of a deleted match (called with the record before it is removed).
 * The same match often has two records (one from the log, one from CS2 backups): stats that also
 * belong to a record that stays are kept.
 */
export async function deleteStatsFor(
  paths: ServerPaths,
  match: MatchRecord,
  remaining: MatchRecord[] = [],
): Promise<void> {
  const linked = linkMatchStats([...remaining.filter((m) => m.id !== match.id), match]);
  const target = linked.find((m) => m.id === match.id)!;
  const id = target.statsId ?? target.id;
  const referenced = linked.some((m) => m.id !== target.id && (m.statsId ?? m.id) === id);
  if (referenced) return;
  for (const f of await readStatsFiles(paths)) {
    if (f.map === target.map && f.id === id) await fs.rm(path.join(statsDir(paths), `${f.id}.json`), { force: true });
  }
}

// ---------- report ----------

type Result = 'W' | 'L' | 'D';

export interface PlayerLine {
  name: string;
  team: 'A' | 'B';
  kills: number;
  deaths: number;
  assists: number;
  adr: number | null;
  hsPercent: number | null;
  /** HLTV 1.0 formula. */
  rating: number | null;
  /** Rating 3.0 estimate, same as the live scoreboard. Null when no match recorded its totals. */
  lanRating: number | null;
}

export interface StatsMatch {
  id: string;
  map: string;
  startedAt: number;
  durationMin: number;
  /** Team A / team B: CT / T at the end for log matches, team 1 / team 2 for backup matches. */
  labels: [string, string];
  score: [number, number];
  finished: boolean;
  detailed: boolean;
  rounds: { winner: 'CT' | 'T' | null; reason: string }[];
  /** Match length when known (log matches): the history's round strip puts the half there. */
  maxRounds?: number;
  otMaxRounds?: number;
  players: PlayerLine[];
}

export interface StatsPlayer {
  id: number;
  name: string;
  bot: boolean;
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  rounds: number;
  kills: number;
  deaths: number;
  assists: number;
  kd: number;
  /** Null when no match of this player has detailed stats (backups only). */
  adr: number | null;
  hsPercent: number | null;
  /** HLTV 1.0 formula. */
  rating: number | null;
  /** Rating 3.0 estimate, same as the live scoreboard. Null when no match recorded its totals. */
  lanRating: number | null;
  kpr: number | null;
  firstKills: number;
  firstDeaths: number;
  multiKills: [number, number, number, number, number];
  clutchesWon: number;
  clutchesLost: number;
  bestClutch: number;
  flashAssists: number;
  utilityDamage: number;
  plants: number;
  defuses: number;
  mvps: number;
  special: Record<string, number>;
  weapons: { weapon: string; kills: number; hsPercent: number }[];
  maps: { map: string; matches: number; wins: number }[];
  /** Last results, newest first. */
  form: Result[];
  best: { kills: number; map: string; at: number } | null;
}

/** What the Stats page asks for. Empty = every match. The period applies first, then the matches. */
export interface StatsFilter {
  from?: number;
  to?: number;
  /** Only the newest N matches of the period. */
  last?: number;
  ids?: string[];
  /** Matches tab: list every match, without the length limit of the history. Never read from a query. */
  listAll?: boolean;
}

/** Reads the query of /api/stats (public page): anything invalid is left out. */
export function parseStatsFilter(query: Record<string, unknown>): StatsFilter {
  const number = (v: unknown, max: number) => {
    const n = typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : 0;
    return n >= 1 && n <= max ? n : undefined;
  };
  const ids = typeof query.ids === 'string' ? [...new Set(query.ids.split(','))].filter(isMatchId).slice(0, 100) : [];
  const filter: StatsFilter = {
    from: number(query.from, 8.64e15), to: number(query.to, 8.64e15), last: number(query.last, 1000), ids: ids.length ? ids.sort() : undefined,
  };
  return Object.fromEntries(Object.entries(filter).filter(([, v]) => v !== undefined));
}

export interface StatsReport {
  generatedAt: number;
  /** Public matches whatever the filter. */
  total: number;
  /** The newest public matches whatever the filter, for the match picker. */
  choices: { id: string; map: string; startedAt: number; score: [number, number] }[];
  totals: { matches: number; detailedMatches: number; rounds: number; kills: number; headshotPercent: number | null; players: number; hours: number; aces: number };
  players: StatsPlayer[];
  maps: { map: string; matches: number; rounds: number; ctRounds: number; tRounds: number; avgRounds: number; reasons: Record<string, number> }[];
  weapons: { weapon: string; kills: number; hsPercent: number }[];
  records: { label: string; detail: string; player: string; value: string; map: string; at: number }[];
  matches: StatsMatch[];
}

interface Acc {
  id: number;
  key: string;
  name: string;
  nameAt: number;
  bot: boolean;
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  rounds: number;
  kills: number;
  deaths: number;
  assists: number;
  mvps: number;
  // Detailed-only totals (and the rounds/kills they cover, for ADR / HS% / rating).
  dRounds: number;
  dKills: number;
  dDeaths: number;
  lanTotals: RatingTotals;
  headshots: number;
  damage: number;
  utilityDamage: number;
  flashAssists: number;
  firstKills: number;
  firstDeaths: number;
  multiKills: [number, number, number, number, number];
  clutchesWon: number;
  clutchesLost: number;
  bestClutch: number;
  plants: number;
  defuses: number;
  special: Record<string, number>;
  weapons: Record<string, { kills: number; headshots: number }>;
  maps: Record<string, { matches: number; wins: number }>;
  results: { at: number; r: Result }[];
  best: { kills: number; map: string; at: number } | null;
}

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Short map name: de_dust2 -> Dust2. */
export function mapLabel(map: string): string {
  const s = map.replace(/^[a-z]+_/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function resultFor(side: 'A' | 'B', score: [number, number], finished: boolean): Result | null {
  if (!finished) return null;
  if (score[0] === score[1]) return 'D';
  return (score[0] > score[1]) === (side === 'A') ? 'W' : 'L';
}

/**
 * Builds the public stats report from the match archive and the detailed stats files.
 * `liveId` (the match in progress) is shown but does not count as a result yet.
 * `publicIds`: matches the host made public; the others are left out of everything. Undefined = all are public.
 */
export function buildStats(records: MatchRecord[], files: MatchStatsFile[], now = Date.now(), filter: StatsFilter = {}, publicIds?: ReadonlySet<string>): StatsReport {
  const accs = new Map<string, Acc>();
  let nextId = 1;
  const acc = (key: string, name: string, bot: boolean, at: number): Acc => {
    let a = accs.get(key);
    if (!a) {
      a = {
        id: nextId++, key, name, nameAt: at, bot, matches: 0, wins: 0, losses: 0, draws: 0, rounds: 0, kills: 0, deaths: 0, assists: 0, mvps: 0,
        dRounds: 0, dKills: 0, dDeaths: 0, lanTotals: emptyRating(), headshots: 0, damage: 0, utilityDamage: 0, flashAssists: 0, firstKills: 0, firstDeaths: 0,
        multiKills: [0, 0, 0, 0, 0], clutchesWon: 0, clutchesLost: 0, bestClutch: 0, plants: 0, defuses: 0, special: {}, weapons: {},
        maps: {}, results: [], best: null,
      };
      accs.set(key, a);
    }
    if (at >= a.nameAt) {
      a.name = name;
      a.nameAt = at;
    }
    return a;
  };

  const all = dropDuplicateLogMatches(records)
    .filter((m) => m.score.team1 + m.score.team2 > 0 && (!publicIds || isPublicMatch(m, publicIds)))
    .sort((a, b) => a.startedAt - b.startedAt);
  let matches = all.filter((m) => m.startedAt >= (filter.from ?? 0) && m.startedAt <= (filter.to ?? Infinity));
  if (filter.ids) matches = matches.filter((m) => filter.ids!.includes(m.id));
  if (filter.last) matches = matches.slice(-filter.last);
  const career = Object.keys(filter).length ? 'filtered matches' : 'all time';
  const out: StatsMatch[] = [];
  const mapAcc = new Map<string, StatsReport['maps'][number]>();
  const weaponAcc: Record<string, { kills: number; headshots: number }> = {};
  const records2: { label: string; detail: string; player: string; value: number; shown: string; map: string; at: number }[] = [];
  const consider = (label: string, detail: string, player: string, value: number, shown: string, map: string, at: number) => {
    const cur = records2.find((r) => r.label === label);
    if (!cur) records2.push({ label, detail, player, value, shown, map, at });
    else if (value > cur.value) Object.assign(cur, { player, value, shown, map, at });
  };
  let totalRounds = 0;
  let totalKills = 0;
  let totalHs = 0;
  let detailedKills = 0;
  let ms = 0;

  // Valid stats files by map + id (first one wins), validated once: a lookup per match instead of a scan.
  const fileIndex = new Map<string, MatchStatsFile>();
  for (const f of files) {
    if (!validStatsFile(f) || f.complete === false) continue;
    const key = `${f.map}|${f.id}`;
    if (!fileIndex.has(key)) fileIndex.set(key, f);
  }

  for (const m of matches) {
    const file = fileIndex.get(`${m.map}|${m.statsId ?? m.id}`);
    const map = mapAcc.get(m.map) ?? { map: m.map, matches: 0, rounds: 0, ctRounds: 0, tRounds: 0, avgRounds: 0, reasons: {} };
    mapAcc.set(m.map, map);
    map.matches++;
    const roundsPlayed = file ? file.score.ct + file.score.t : m.score.team1 + m.score.team2;
    map.rounds += roundsPlayed;
    totalRounds += roundsPlayed;
    ms += Math.max(0, m.lastAt - m.startedAt);

    let entry: StatsMatch;
    if (file) {
      const score: [number, number] = [file.score.ct, file.score.t];
      const finished = matchFinished(score, file.finished, file.mode ?? m.mode);
      entry = {
        id: m.id, map: m.map, startedAt: m.startedAt, durationMin: Math.round((m.lastAt - m.startedAt) / 60000),
        labels: ['CT', 'T'], score, finished, detailed: true,
        rounds: file.rounds.map((r) => ({ winner: r.winner === 'CT' || r.winner === 'T' ? r.winner : null, reason: r.reason })), players: [],
        maxRounds: file.maxRounds, otMaxRounds: file.otMaxRounds,
      };
      for (const r of file.rounds) {
        if (r.winner === 'CT') map.ctRounds++;
        if (r.winner === 'T') map.tRounds++;
        map.reasons[r.reason] = (map.reasons[r.reason] ?? 0) + 1;
      }
      for (const p of file.players) {
        const side = p.team === 'CT' ? 'A' : 'B';
        const a = acc(p.key, p.name, p.bot, m.startedAt);
        a.matches++;
        a.rounds += p.rounds;
        a.kills += p.kills;
        a.deaths += p.deaths;
        a.assists += p.assists;
        a.dRounds += p.rounds;
        a.dKills += p.kills;
        a.dDeaths += p.deaths;
        if (p.lanTotals) addRating(a.lanTotals, p.lanTotals);
        a.headshots += p.headshots;
        a.damage += p.damage;
        a.utilityDamage += p.utilityDamage;
        a.flashAssists += p.flashAssists;
        a.firstKills += p.firstKills;
        a.firstDeaths += p.firstDeaths;
        p.multiKills.forEach((n, i) => (a.multiKills[i] += n));
        a.clutchesWon += p.clutchesWon;
        a.clutchesLost += p.clutchesLost;
        a.bestClutch = Math.max(a.bestClutch, p.bestClutch);
        a.plants += p.plants;
        a.defuses += p.defuses;
        for (const [k, v] of Object.entries(p.special ?? {})) a.special[k] = (a.special[k] ?? 0) + v;
        for (const [w, v] of Object.entries(p.weapons ?? {})) {
          const aw = (a.weapons[w] ??= { kills: 0, headshots: 0 });
          aw.kills += v.kills;
          aw.headshots += v.headshots;
          const gw = (weaponAcc[w] ??= { kills: 0, headshots: 0 });
          gw.kills += v.kills;
          gw.headshots += v.headshots;
        }
        totalKills += p.kills;
        totalHs += p.headshots;
        detailedKills += p.kills;
        const adr = p.rounds ? Math.round(p.damage / p.rounds) : null;
        const rating = hltvRating(p.rounds, p.kills, p.deaths, p.multiKills);
        const rating3 = p.lanTotals ? lanRating(p.lanTotals) : null;
        entry.players.push({
          name: p.name, team: side, kills: p.kills, deaths: p.deaths, assists: p.assists, adr,
          hsPercent: p.kills ? pct(p.headshots, p.kills) : 0, rating, lanRating: rating3,
        });
        finishPlayer(a, side, entry, m);
        if (!p.bot) {
          consider('Most kills', 'in one match', p.name, p.kills, String(p.kills), m.map, m.startedAt);
          if (adr !== null && p.rounds >= 10) consider('Highest ADR', 'one match, 10+ rounds', p.name, adr, String(adr), m.map, m.startedAt);
          if (rating !== null && p.rounds >= 10) consider('Best rating 1.0', 'one match, 10+ rounds', p.name, rating, rating.toFixed(2), m.map, m.startedAt);
          if (rating3 !== null && p.lanTotals!.rounds >= 10) consider('Best rating 3.0', 'one match, 10+ rounds', p.name, rating3, rating3.toFixed(2), m.map, m.startedAt);
          if (p.kills >= 10) consider('Headshot machine', 'HS% in one match, 10+ kills', p.name, pct(p.headshots, p.kills), `${pct(p.headshots, p.kills)}%`, m.map, m.startedAt);
          if (p.bestClutch) consider('Biggest clutch', 'won alone against', p.name, p.bestClutch, `1v${p.bestClutch}`, m.map, m.startedAt);
          if (p.utilityDamage) consider('Grenade damage', 'in one match', p.name, p.utilityDamage, String(p.utilityDamage), m.map, m.startedAt);
          if (p.firstKills) consider('Entry fragger', 'opening kills in one match', p.name, p.firstKills, String(p.firstKills), m.map, m.startedAt);
        }
      }
    } else {
      const score: [number, number] = [m.score.team1, m.score.team2];
      const finished = matchFinished(score, m.finished, m.mode);
      entry = {
        id: m.id, map: m.map, startedAt: m.startedAt, durationMin: Math.round((m.lastAt - m.startedAt) / 60000),
        labels: m.teamLabels ?? ['Team A', 'Team B'], score, finished, detailed: false, rounds: [], players: [],
      };
      for (const [index, p] of m.players.entries()) {
        const side = p.team === 1 ? 'A' : 'B';
        // Backups have names only: join a player already known by SteamID under the same name.
        const known = [...accs.values()].filter((x) => x.name === p.name && !x.key.startsWith('name:'));
        const ambiguous = m.players.filter((x) => x.name === p.name).length > 1 || known.length > 1;
        const a = !ambiguous && known.length === 1 ? known[0] : acc(ambiguous ? `name:${m.id}:${index}:${p.name}` : `name:${p.name}`, p.name, false, m.startedAt);
        a.matches++;
        a.rounds += roundsPlayed;
        a.kills += p.kills;
        a.deaths += p.deaths;
        a.assists += p.assists;
        a.mvps += p.mvps;
        totalKills += p.kills;
        entry.players.push({ name: p.name, team: side, kills: p.kills, deaths: p.deaths, assists: p.assists, adr: null, hsPercent: null, rating: null, lanRating: null });
        finishPlayer(a, side, entry, m);
        consider('Most kills', 'in one match', p.name, p.kills, String(p.kills), m.map, m.startedAt);
      }
    }
    entry.players.sort((x, y) => y.kills - x.kills || x.deaths - y.deaths);
    out.push(entry);
  }

  function finishPlayer(a: Acc, side: 'A' | 'B', entry: StatsMatch, m: MatchRecord) {
    const r = resultFor(side, entry.score, entry.finished);
    if (r === 'W') a.wins++;
    if (r === 'L') a.losses++;
    if (r === 'D') a.draws++;
    if (r) a.results.push({ at: m.startedAt, r });
    const mp = (a.maps[m.map] ??= { matches: 0, wins: 0 });
    mp.matches++;
    if (r === 'W') mp.wins++;
    const kills = entry.players[entry.players.length - 1].kills;
    if (!a.best || kills > a.best.kills) a.best = { kills, map: m.map, at: m.startedAt };
  }

  const players: StatsPlayer[] = [...accs.values()].map((a) => ({
    id: a.id, name: a.name, bot: a.bot, matches: a.matches, wins: a.wins, losses: a.losses, draws: a.draws, rounds: a.rounds,
    kills: a.kills, deaths: a.deaths, assists: a.assists, kd: round2(a.kills / Math.max(1, a.deaths)),
    adr: a.dRounds ? Math.round(a.damage / a.dRounds) : null,
    hsPercent: a.dRounds ? pct(a.headshots, a.dKills) : null,
    rating: hltvRating(a.dRounds, a.dKills, a.dDeaths, a.multiKills),
    lanRating: lanRating(a.lanTotals),
    kpr: a.rounds ? round2(a.kills / a.rounds) : null,
    firstKills: a.firstKills, firstDeaths: a.firstDeaths, multiKills: a.multiKills, clutchesWon: a.clutchesWon, clutchesLost: a.clutchesLost,
    bestClutch: a.bestClutch, flashAssists: a.flashAssists, utilityDamage: a.utilityDamage, plants: a.plants, defuses: a.defuses, mvps: a.mvps,
    special: a.special,
    weapons: Object.entries(a.weapons).map(([weapon, v]) => ({ weapon, kills: v.kills, hsPercent: pct(v.headshots, v.kills) }))
      .sort((x, y) => y.kills - x.kills).slice(0, 6),
    maps: Object.entries(a.maps).map(([map, v]) => ({ map, ...v })).sort((x, y) => y.matches - x.matches),
    form: a.results.sort((x, y) => y.at - x.at).slice(0, 8).map((x) => x.r),
    best: a.best,
  })).sort((x, y) => (y.rating ?? 0) - (x.rating ?? 0) || y.kills - x.kills);

  // Career records (humans with enough rounds to mean something).
  for (const p of players) {
    if (p.bot) continue;
    if (p.multiKills[4]) consider('Aces', career, p.name, p.multiKills[4], String(p.multiKills[4]), '', 0);
    if (p.clutchesWon) consider('Clutch king', `clutches won, ${career}`, p.name, p.clutchesWon, String(p.clutchesWon), '', 0);
    if (p.special.noscope) consider('No-scope artist', `no-scope kills, ${career}`, p.name, p.special.noscope, String(p.special.noscope), '', 0);
    if (p.special.penetrated) consider('Wallbanger', `kills through walls, ${career}`, p.name, p.special.penetrated, String(p.special.penetrated), '', 0);
    if (p.special.throughsmoke) consider('Smoke criminal', `kills through smoke, ${career}`, p.name, p.special.throughsmoke, String(p.special.throughsmoke), '', 0);
    if (p.special.attackerblind) consider('Blind luck', `kills while flashed, ${career}`, p.name, p.special.attackerblind, String(p.special.attackerblind), '', 0);
    if (p.defuses) consider('Wire cutter', `bomb defuses, ${career}`, p.name, p.defuses, String(p.defuses), '', 0);
    const knife = p.weapons.find((w) => w.weapon.startsWith('knife') || w.weapon === 'bayonet');
    if (knife) consider('Knife fights', `knife kills, ${career}`, p.name, knife.kills, String(knife.kills), '', 0);
  }

  return {
    generatedAt: now,
    total: all.length,
    choices: all.slice(-200).reverse().map((m) => {
      const file = fileIndex.get(`${m.map}|${m.statsId ?? m.id}`);
      return { id: m.id, map: m.map, startedAt: m.startedAt, score: file ? [file.score.ct, file.score.t] : [m.score.team1, m.score.team2] };
    }),
    totals: {
      matches: out.length, detailedMatches: out.filter((m) => m.detailed).length, rounds: totalRounds, kills: totalKills,
      headshotPercent: detailedKills ? pct(totalHs, detailedKills) : null, players: players.filter((p) => !p.bot).length,
      hours: Math.round((ms / 3_600_000) * 10) / 10, aces: players.reduce((n, p) => n + p.multiKills[4], 0),
    },
    players,
    maps: [...mapAcc.values()].map((m) => ({ ...m, avgRounds: m.matches ? Math.round((m.rounds / m.matches) * 10) / 10 : 0 })).sort((a, b) => b.matches - a.matches),
    weapons: Object.entries(weaponAcc).map(([weapon, v]) => ({ weapon, kills: v.kills, hsPercent: pct(v.headshots, v.kills) })).sort((a, b) => b.kills - a.kills).slice(0, 12),
    records: records2.map(({ label, detail, player, shown, map, at }) => ({ label, detail, player, value: shown, map, at })),
    matches: out.reverse().slice(0, filter.listAll ? undefined : 40),
  };
}

/** Reads the archive once; the result builds the report for any filter. */
export async function loadStats(paths: ServerPaths, before = Infinity): Promise<(filter?: StatsFilter) => StatsReport> {
  const [records, files, publicIds] = await Promise.all([readMatches(paths), readStatsFiles(paths), readPublicMatches(paths)]);
  const shownRecords = records.filter((m) => m.lastAt <= before);
  const shownFiles = files.filter((f) => f.lastAt <= before);
  const at = Date.now();
  return (filter) => buildStats(shownRecords, shownFiles, at, filter, publicIds);
}
