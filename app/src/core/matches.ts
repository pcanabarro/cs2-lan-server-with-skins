/**
 * Match history: archives CS2 round backups (backup_roundNN.txt) per match and pairs them with demos.
 *
 * CS2 writes one backup file per round into game/csgo and overwrites them on the next match, so after a
 * crash the rounds survive only until someone starts a new match. The archiver copies every new backup
 * into <serverDir>/lan-host/matches/<matchId>/ and groups them into matches:
 *   - a round 0 file, another map, or a gap of more than MATCH_GAP_MS starts a new match;
 *   - anything else (including rounds replayed after a restore) belongs to the latest match.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { listDemos, readDemoInfo, type DemoFile, type DemoInfo } from './demos.js';
import type { LiveSnapshot } from './live/match.js';
import type { ServerPaths } from './paths.js';
import type { GameMode } from './launcher.js';
import { isGameMode } from './launcher.js';
import { object, text, integer, timestamp, mapName, optionalBoolean } from './schema.js';

export const MATCH_GAP_MS = 60 * 60 * 1000;
/** tv_autorecord starts at map load, so a demo can begin a long warmup before round 0. */
const DEMO_LEAD_MS = 75 * 60 * 1000;
const DEMO_TAIL_MS = 10 * 60 * 1000;
const BACKUP_RE = /^(.+)_round(\d+)\.txt$/i;
const MATCH_ID_RE = /^\d{8}-\d{6}_[a-z0-9_]+$/i;
/** File the restore button copies a backup to (must sit in game/csgo for mp_backup_restore_load_file). */
export const RESTORE_FILE = 'lanhost_restore.txt';

// ---------- Valve KeyValues ----------

export type KvNode = { [key: string]: string | KvNode };

/** Minimal KeyValues parser: quoted or bare tokens, nested blocks, // comments. */
export function parseKeyValues(text: string): KvNode {
  const tokens: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])|\/\/[^\n]*|([^\s{}"]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) tokens.push(`"${m[1]}`);
    else if (m[2]) tokens.push(m[2]);
    else if (m[3]) tokens.push(`"${m[3]}`);
  }
  let i = 0;
  const block = (): KvNode => {
    const node: KvNode = {};
    while (i < tokens.length) {
      const t = tokens[i++];
      if (t === '}') return node;
      if (t === '{') continue;
      const key = t.slice(1);
      const next = tokens[i];
      if (next === '{') {
        i++;
        node[key] = block();
      } else if (next !== undefined && next !== '}') {
        node[key] = tokens[i++].slice(1);
      }
    }
    return node;
  };
  return block();
}

// ---------- backup files ----------

export interface BackupPlayer {
  name: string;
  team: 1 | 2;
  kills: number;
  deaths: number;
  assists: number;
  mvps: number;
}

export interface BackupInfo {
  /** "2026-08-22 03:21:33" as written by the server (local time). */
  timestamp: string;
  time: number;
  map: string;
  round: number;
  score: { team1: number; team2: number };
  players: BackupPlayer[];
}

const num = (v: unknown) => (typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : 0);
const sub = (node: KvNode | undefined, key: string): KvNode | undefined => {
  const v = node?.[key];
  return v && typeof v === 'object' ? v : undefined;
};

/** Server timestamps are local time without zone: "YYYY-MM-DD HH:MM:SS". */
export function parseLocalTimestamp(ts: string): number {
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
}

export function parseBackup(text: string): BackupInfo | null {
  const root = parseKeyValues(text);
  const save = sub(root, 'SaveFile');
  if (!save || typeof save.map !== 'string' || typeof save.timestamp !== 'string') return null;
  const time = parseLocalTimestamp(save.timestamp);
  if (Number.isNaN(time)) return null;
  // Score = sum of every half (FirstHalfScore, SecondHalfScore, overtime halves...).
  const score = { team1: 0, team2: 0 };
  for (const [key, value] of Object.entries(save)) {
    if (/HalfScore$|^OvertimeScore/i.test(key) && typeof value === 'object') {
      score.team1 += num(value.team1);
      score.team2 += num(value.team2);
    }
  }
  const players: BackupPlayer[] = [];
  for (const team of [1, 2] as const) {
    for (const p of Object.values(sub(save, `PlayersOnTeam${team}`) ?? {})) {
      if (typeof p !== 'object' || typeof p.name !== 'string') continue;
      players.push({ name: p.name, team, kills: num(p.kills), deaths: num(p.deaths), assists: num(p.assists), mvps: num(p.mvps) });
    }
  }
  return { timestamp: save.timestamp, time, map: save.map, round: num(save.round), score, players };
}

// ---------- archive ----------

export interface ArchivedRound {
  round: number;
  timestamp: string;
  time: number;
  file: string;
  /** Score when this backup was written (restoring it resumes at round + 1). */
  score?: { team1: number; team2: number };
}

export interface MatchRecord {
  /** Explicit link to the log/stat record; backups can have an earlier timestamp-based id. */
  statsId?: string;
  mode?: GameMode;
  id: string;
  map: string;
  startedAt: number;
  lastAt: number;
  rounds: ArchivedRound[];
  score: { team1: number; team2: number };
  players: BackupPlayer[];
  /**
   * 'backup': built from CS2 round backups (restore points). 'log': built from the server log the app
   * receives (stats only, no restore), used when CS2 writes no backups. Missing = 'backup' (older records).
   */
  source?: 'backup' | 'log';
  /** Labels for team 1 / team 2. Log records use the sides at the last save (CT, T). */
  teamLabels?: [string, string];
  /** Log records: the match reached game over. */
  finished?: boolean;
}

export function matchesDir(paths: ServerPaths): string {
  return path.join(paths.serverDir, 'lan-host', 'matches');
}

function pad(n: number, len = 2) {
  return String(n).padStart(len, '0');
}

export function makeMatchId(time: number, map: string): string {
  const d = new Date(time);
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${stamp}_${map.replace(/[^a-z0-9_]/gi, '_')}`;
}

export function isMatchId(id: string): boolean {
  return typeof id === 'string' && id.length <= 160 && MATCH_ID_RE.test(id);
}

export function validMatchRecord(value: unknown): value is MatchRecord {
  if (!object(value) || !isMatchId(value.id as string) || !mapName(value.map) || !timestamp(value.startedAt) || !timestamp(value.lastAt) || value.lastAt < value.startedAt) return false;
  if (!object(value.score) || !integer(value.score.team1) || !integer(value.score.team2)) return false;
  if (value.statsId !== undefined && !isMatchId(value.statsId as string)) return false;
  if (value.mode !== undefined && !isGameMode(value.mode)) return false;
  if (!optionalBoolean(value.finished) || (value.source !== undefined && value.source !== 'backup' && value.source !== 'log')) return false;
  if (value.teamLabels !== undefined && (!Array.isArray(value.teamLabels) || value.teamLabels.length !== 2 || !value.teamLabels.every((v) => text(v)))) return false;
  if (!Array.isArray(value.rounds) || value.rounds.length > 1000 || !value.rounds.every((r) => object(r) && integer(r.round, 0, 999) && timestamp(r.time) && text(r.timestamp, 64) && text(r.file, 32) && /^round\d{2,3}\.txt$/.test(r.file) &&
    (r.score === undefined || (object(r.score) && integer(r.score.team1) && integer(r.score.team2))))) return false;
  return Array.isArray(value.players) && value.players.length <= 128 && value.players.every((p) => object(p) && text(p.name) && (p.team === 1 || p.team === 2) && integer(p.kills, -1_000_000) && integer(p.deaths) && integer(p.assists) && integer(p.mvps));
}

async function readMatch(dir: string): Promise<MatchRecord | null> {
  const file = path.join(dir, 'match.json');
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > 4 * 1024 ** 2) return null;
  const raw = await fs.readFile(file, 'utf8').catch(() => null);
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!validMatchRecord(value) || value.id !== path.basename(dir)) {
      console.warn('Ignoring an invalid match archive:', path.basename(dir));
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

export async function readMatches(paths: ServerPaths): Promise<MatchRecord[]> {
  const root = matchesDir(paths);
  const ids = await fs.readdir(root).catch(() => [] as string[]);
  const out: MatchRecord[] = [];
  for (const id of ids) {
    if (!isMatchId(id)) continue;
    const m = await readMatch(path.join(root, id));
    if (m) out.push(m);
  }
  return out.sort((a, b) => b.startedAt - a.startedAt);
}

/** Decides which match a backup belongs to. Returns null when it must start a new one. */
export function pickMatch(matches: MatchRecord[], b: BackupInfo, gapMs = MATCH_GAP_MS): MatchRecord | null {
  if (b.round === 0) {
    // Round 0 is rewritten when the same match is restored to the start: keep it only if identical.
    return matches.find((m) => m.rounds.some((r) => r.round === 0 && r.time === b.time)) ?? null;
  }
  const candidates = matches.filter((m) => m.map === b.map && b.time >= m.startedAt && b.time - m.lastAt <= gapMs);
  // A match that already has backups wins over a log-only record of the same match (round 0 is often
  // written a moment before the log's Match_Start).
  const hasRounds = (m: MatchRecord) => (m.rounds.length > 0 ? 1 : 0);
  return candidates.sort((x, y) => hasRounds(y) - hasRounds(x) || y.startedAt - x.startedAt)[0] ?? null;
}

export interface SyncResult {
  archived: number;
  newMatches: string[];
}

/**
 * Copies new round backups from game/csgo into the archive. Safe to run often: files already archived
 * (same round + timestamp) are skipped.
 */
export async function syncMatchArchive(paths: ServerPaths): Promise<SyncResult> {
  const names = await fs.readdir(paths.csgoDir).catch(() => [] as string[]);
  const backups: { file: string; info: BackupInfo }[] = [];
  for (const name of names) {
    if (!BACKUP_RE.test(name) || name === RESTORE_FILE) continue;
    const full = path.join(paths.csgoDir, name);
    const text = await fs.readFile(full, 'utf8').catch(() => null);
    const info = text ? parseBackup(text) : null;
    if (info) backups.push({ file: full, info });
  }
  // Oldest first so matches grow in order.
  backups.sort((a, b) => a.info.time - b.info.time || a.info.round - b.info.round);

  const root = matchesDir(paths);
  const matches = await readMatches(paths);
  const deleted = await readDeleted(paths);
  // Rounds of deleted matches stay in game/csgo until the next match overwrites them: never re-archive them.
  const seen = new Set([...matches.flatMap((m) => m.rounds.map((r) => `${r.round}@${r.time}`)), ...deleted.rounds]);
  const dirty = new Set<MatchRecord>();
  const result: SyncResult = { archived: 0, newMatches: [] };
  let deletedChanged = false;

  for (const { file, info } of backups) {
    if (seen.has(`${info.round}@${info.time}`)) continue;
    let match = pickMatch(matches, info);
    // Deleted while being played: its next rounds must not bring it back (or join an older match).
    const gone = deleted.open.find((d) => d.map === info.map && info.round === d.round + 1 && info.time >= d.lastAt && info.time - d.lastAt <= MATCH_GAP_MS);
    if (gone && (!match || match.startedAt <= gone.startedAt)) {
      Object.assign(gone, { round: info.round, lastAt: info.time });
      deleted.rounds.push(`${info.round}@${info.time}`);
      seen.add(`${info.round}@${info.time}`);
      deletedChanged = true;
      continue;
    }
    if (!match) {
      match = { id: makeMatchId(info.time, info.map), map: info.map, startedAt: info.time, lastAt: info.time, rounds: [], score: info.score, players: info.players };
      matches.push(match);
      result.newMatches.push(match.id);
    }
    const dir = path.join(root, match.id);
    await fs.mkdir(dir, { recursive: true });
    const target = `round${pad(info.round)}.txt`;
    await fs.copyFile(file, path.join(dir, target));
    match.source = 'backup';
    delete match.teamLabels;
    match.rounds = match.rounds.filter((r) => r.round !== info.round);
    match.rounds.push({ round: info.round, timestamp: info.timestamp, time: info.time, file: target, score: info.score });
    match.rounds.sort((a, b) => a.round - b.round);
    match.startedAt = Math.min(match.startedAt, info.time);
    if (info.time >= match.lastAt) {
      match.lastAt = info.time;
      match.score = info.score;
      match.players = info.players;
    }
    seen.add(`${info.round}@${info.time}`);
    dirty.add(match);
    result.archived++;
  }
  if (deletedChanged) await writeDeleted(paths, deleted);
  for (const m of dirty) {
    await writeMatch(root, m);
  }
  // Persist unambiguous log-to-backup links once, rather than re-associating stats by end time.
  for (const linked of linkMatchStats(matches)) {
    const original = matches.find((m) => m.id === linked.id)!;
    if (linked.statsId !== original.statsId) await writeMatch(root, linked);
  }
  return result;
}

async function writeMatch(root: string, record: MatchRecord): Promise<void> {
  const dir = path.join(root, record.id);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'match.json');
  await fs.writeFile(`${file}.tmp`, JSON.stringify(record, null, 2));
  await fs.rename(`${file}.tmp`, file);
}

// ---------- demos ----------

/** auto-20260402-1616-de_dust2-Host.dem -> local start time + map. */
export function parseDemoName(name: string): { time: number; map: string } | null {
  const m = name.match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(?:(\d{2}))?-([a-z0-9_]+?)-/i);
  if (!m) return null;
  return { time: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime(), map: m[7] };
}

/**
 * Pairs each demo with the match it recorded: the demo that was already recording when round 0 was saved
 * (latest one of that map started before the match), plus demos started during the match (server restarts).
 */
export function assignDemos(matches: Pick<MatchRecord, 'id' | 'map' | 'startedAt' | 'lastAt'>[], demos: DemoFile[]): Map<string, DemoFile[]> {
  const out = new Map<string, DemoFile[]>();
  const add = (key: string, demo: DemoFile) => out.set(key, [...(out.get(key) ?? []), demo]);
  const info = demos.map((demo) => {
    const parsed = parseDemoName(demo.name);
    return { demo, map: parsed?.map ?? null, start: parsed?.time ?? demo.mtime };
  });
  const used = new Set<DemoFile>();
  for (const m of matches) {
    const sameMap = info.filter((d) => (d.map === null || d.map === m.map) && !used.has(d.demo));
    const during = sameMap.filter((d) => d.start >= m.startedAt && d.start <= m.lastAt + DEMO_TAIL_MS);
    const before = sameMap
      .filter((d) => d.start < m.startedAt && d.start >= m.startedAt - DEMO_LEAD_MS)
      .sort((a, b) => b.start - a.start)[0];
    for (const d of [...(before ? [before] : []), ...during]) {
      used.add(d.demo);
      add(m.id, d.demo);
    }
  }
  for (const d of info) if (!used.has(d.demo)) add('', d.demo);
  return out;
}

/** valid: the host marked this demo as a real match (it shows as a match card, never as a test). */
export type DemoSummary = { name: string; size: number; time: number; map: string | null; valid?: boolean } & DemoInfo;

export interface MatchSummary extends MatchRecord {
  /** Listed on the public page (Matches tab, Stats match picker). */
  public: boolean;
  demos: DemoSummary[];
}

/**
 * Saves the match the app followed through the server log, as a 'log' record (overwritten at every
 * round). Does nothing before the first round ends, or when CS2 backups already filled the record.
 */
export async function saveLogMatch(
  paths: ServerPaths,
  snap: Pick<LiveSnapshot, 'map' | 'phase' | 'startedAt' | 'score' | 'players' | 'rounds' | 'mode'>,
  now = Date.now(),
): Promise<string | null> {
  if (!snap.map || !snap.startedAt || snap.rounds.length === 0) return null;
  const id = makeMatchId(snap.startedAt, snap.map);
  if ((await readDeleted(paths)).ids.includes(id)) return null;
  const dir = path.join(matchesDir(paths), id);
  const existing = await readMatch(dir);
  if (existing?.rounds.length) return id;
  const players: BackupPlayer[] = snap.players
    .filter((p) => p.team === 'CT' || p.team === 'T')
    .map((p) => ({ name: p.name, team: p.team === 'CT' ? 1 : 2, kills: p.kills, deaths: p.deaths, assists: p.assists, mvps: 0 }));
  const record: MatchRecord = {
    id, map: snap.map, mode: snap.mode, startedAt: snap.startedAt, lastAt: now, rounds: [],
    score: { team1: snap.score.ct, team2: snap.score.t }, players,
    source: 'log', teamLabels: ['CT', 'T'], finished: snap.phase === 'over',
  };
  await writeMatch(matchesDir(paths), record);
  return id;
}

/** Legacy migration only: round 0 normally precedes Match_Start by a few seconds. Ambiguity is kept. */
export function linkMatchStats(records: MatchRecord[]): MatchRecord[] {
  const backups = records.filter((m) => m.rounds.length > 0);
  // Log records per map, so each backup only looks at its own map (this ran once per match per backup before).
  const logsByMap = new Map<string, MatchRecord[]>();
  for (const m of records) {
    if (m.source !== 'log' || m.rounds.length) continue;
    const list = logsByMap.get(m.map) ?? [];
    list.push(m);
    logsByMap.set(m.map, list);
  }
  const candidates = new Map<MatchRecord, MatchRecord[]>();
  const claims = new Map<string, number>(); // log id -> how many backups could be it
  for (const b of backups) {
    const list = (logsByMap.get(b.map) ?? []).filter((log) => Math.abs(log.startedAt - b.startedAt) <= 15_000 && log.startedAt <= b.lastAt + 15_000);
    candidates.set(b, list);
    for (const log of list) claims.set(log.id, (claims.get(log.id) ?? 0) + 1);
  }
  // Linked only when it is unambiguous both ways: one log for the backup, one backup for the log.
  return records.map((m) => {
    if (!m.rounds.length || m.statsId) return m;
    const choices = candidates.get(m) ?? [];
    if (choices.length !== 1 || claims.get(choices[0].id) !== 1) return m;
    return { ...m, statsId: choices[0].id };
  });
}

/** A log record and a backup record of the same match: keep the backup one (it has restore points). */
export function dropDuplicateLogMatches(matches: MatchRecord[]): MatchRecord[] {
  const linked = linkMatchStats(matches.filter(validMatchRecord));
  const backedUp = new Set(linked.filter((m) => m.rounds.length > 0).map((m) => m.statsId ?? m.id));
  return linked.filter((m) => m.rounds.length > 0 || !backedUp.has(m.id));
}

// ---------- delete ----------

interface DeletedList {
  /** Match ids deleted by the host (the log recorder must not recreate them). */
  ids: string[];
  /** "round@time" keys of their backups (the archiver must not re-import them). */
  rounds: string[];
  /** Last round of each deleted match: the ones that follow belong to it too (deleted while being played). */
  open: { map: string; startedAt: number; lastAt: number; round: number }[];
}

function deletedFile(paths: ServerPaths): string {
  return path.join(paths.serverDir, 'lan-host', 'deleted.json');
}

async function readDeleted(paths: ServerPaths): Promise<DeletedList> {
  try {
    const d = JSON.parse(await fs.readFile(deletedFile(paths), 'utf8')) as Partial<DeletedList>;
    return { ids: Array.isArray(d.ids) ? d.ids : [], rounds: Array.isArray(d.rounds) ? d.rounds : [], open: Array.isArray(d.open) ? d.open : [] };
  } catch {
    return { ids: [], rounds: [], open: [] };
  }
}

async function writeDeleted(paths: ServerPaths, deleted: DeletedList): Promise<void> {
  const KEEP = 500;
  const list: DeletedList = { ids: [...new Set(deleted.ids)].slice(-KEEP), rounds: [...new Set(deleted.rounds)].slice(-KEEP * 30), open: deleted.open.slice(-20) };
  await fs.mkdir(path.dirname(deletedFile(paths)), { recursive: true });
  await fs.writeFile(`${deletedFile(paths)}.tmp`, JSON.stringify(list, null, 2));
  await fs.rename(`${deletedFile(paths)}.tmp`, deletedFile(paths));
}

export async function isDeletedMatch(paths: ServerPaths, id: string): Promise<boolean> {
  return (await readDeleted(paths)).ids.includes(id);
}

/** Removes a match from the archive for good, with the log record hidden behind it. Returns false when it does not exist. */
export async function deleteMatch(paths: ServerPaths, id: string): Promise<boolean> {
  if (!isMatchId(id)) return false;
  const dir = path.join(matchesDir(paths), id);
  const match = linkMatchStats(await readMatches(paths)).find((m) => m.id === id);
  if (!match) return false;
  const deleted = await readDeleted(paths);
  deleted.ids.push(id);
  if (match.statsId) deleted.ids.push(match.statsId);
  deleted.rounds.push(...match.rounds.map((r) => `${r.round}@${r.time}`));
  const last = match.rounds.at(-1);
  if (last) deleted.open.push({ map: match.map, startedAt: match.startedAt, lastAt: match.lastAt, round: last.round });
  await writeDeleted(paths, deleted);
  await fs.rm(dir, { recursive: true, force: true });
  if (match.statsId) await fs.rm(path.join(matchesDir(paths), match.statsId), { recursive: true, force: true });
  await setMatchPublic(paths, match, false);
  return true;
}

// ---------- public matches ----------

/**
 * Matches the host shows on the public page. Kept apart from match.json, which is rewritten at every round
 * (and replaced when a CS2 backup record takes over from the log record).
 */
function publicMatchesFile(paths: ServerPaths): string {
  return path.join(paths.serverDir, 'lan-host', 'public-matches.json');
}

export async function readPublicMatches(paths: ServerPaths): Promise<Set<string>> {
  try {
    const ids = JSON.parse(await fs.readFile(publicMatchesFile(paths), 'utf8')) as unknown;
    return new Set(Array.isArray(ids) ? ids.filter(isMatchId) : []);
  } catch {
    return new Set();
  }
}

/** A backup record also counts when it was marked under the id of its log record. */
export const isPublicMatch = (m: Pick<MatchRecord, 'id' | 'statsId'>, ids: ReadonlySet<string>): boolean =>
  ids.has(m.id) || (m.statsId !== undefined && ids.has(m.statsId));

/** A cut demo (server crash) is never closed: quiet for this long, it is no longer being recorded. */
const DEMO_QUIET_MS = 10 * 60 * 1000;

export interface PublicDemo { name: string; size: number; durationSec: number | null }

/**
 * Demos friends may download, by match id: public matches only, and never one still being recorded (it would show
 * the match in progress) or written after `before` (spectator delay).
 */
export async function listPublicDemos(paths: ServerPaths, before = Infinity, now = Date.now()): Promise<Map<string, PublicDemo[]>> {
  const [all, demos, publicIds] = await Promise.all([readMatches(paths), listDemos(paths, Infinity), readPublicMatches(paths)]);
  const matches = dropDuplicateLogMatches(all);
  const byMatch = assignDemos(matches, demos);
  const out = new Map<string, PublicDemo[]>();
  for (const m of matches) {
    if (!isPublicMatch(m, publicIds) || m.lastAt > before) continue;
    const list: PublicDemo[] = [];
    for (const d of byMatch.get(m.id) ?? []) {
      const { durationSec, complete } = await readDemoInfo(d);
      if (d.mtime <= before && (complete || now - d.mtime > DEMO_QUIET_MS)) list.push({ name: d.name, size: d.size, durationSec });
    }
    if (list.length) out.set(m.id, list);
  }
  return out;
}

/** One change at a time: two quick clicks must not overwrite each other. */
let publicWrites: Promise<unknown> = Promise.resolve();
export function setMatchPublic(paths: ServerPaths, match: Pick<MatchRecord, 'id' | 'statsId'>, isPublic: boolean): Promise<void> {
  const write = publicWrites.then(async () => {
    const ids = await readPublicMatches(paths);
    if (isPublicMatch(match, ids) === isPublic) return;
    if (isPublic) ids.add(match.id);
    else for (const id of [match.id, match.statsId]) if (id) ids.delete(id);
    const file = publicMatchesFile(paths);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(`${file}.tmp`, JSON.stringify([...ids].sort(), null, 2));
    await fs.rename(`${file}.tmp`, file);
  });
  publicWrites = write.catch(() => undefined);
  return write;
}

/** Demos the host marked as real matches (short ones are hidden as tests by default). */
function demoFlagsFile(paths: ServerPaths): string {
  return path.join(paths.serverDir, 'lan-host', 'demo-flags.json');
}

export async function readDemoFlags(paths: ServerPaths): Promise<Record<string, boolean>> {
  try {
    const parsed = JSON.parse(await fs.readFile(demoFlagsFile(paths), 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export async function setDemoValid(paths: ServerPaths, name: string, valid: boolean): Promise<void> {
  const flags = await readDemoFlags(paths);
  if (valid) flags[name] = true;
  else delete flags[name];
  await fs.mkdir(path.dirname(demoFlagsFile(paths)), { recursive: true });
  await fs.writeFile(demoFlagsFile(paths), JSON.stringify(flags, null, 2));
}

export async function listMatchHistory(paths: ServerPaths): Promise<{ matches: MatchSummary[]; otherDemos: DemoSummary[] }> {
  const [all, demos, flags, publicIds] = await Promise.all([readMatches(paths), listDemos(paths, Infinity), readDemoFlags(paths), readPublicMatches(paths)]);
  const matches = dropDuplicateLogMatches(all);
  const byMatch = assignDemos(matches, demos);
  const infos = new Map(await Promise.all(demos.map(async (d) => [d, await readDemoInfo(d)] as const)));
  const slim = (d: DemoFile, inMatch: boolean): DemoSummary => {
    const parsed = parseDemoName(d.name);
    const info = infos.get(d)!;
    // A demo that recorded a real match (round backups exist) is never a test.
    const valid = flags[d.name] === true;
    return { name: d.name, size: d.size, time: parsed?.time ?? d.mtime, map: parsed?.map ?? null, ...info, test: inMatch || valid ? false : info.test, valid };
  };
  return {
    matches: matches.map((m) => ({ ...m, public: isPublicMatch(m, publicIds), demos: (byMatch.get(m.id) ?? []).map((d) => slim(d, true)) })),
    otherDemos: (byMatch.get('') ?? []).map((d) => slim(d, false)),
  };
}

/** Absolute path of an archived round file, or null (validates ids, no traversal). */
export async function archivedRoundPath(paths: ServerPaths, matchId: string, round: number): Promise<string | null> {
  if (!isMatchId(matchId) || !Number.isInteger(round) || round < 0 || round > 99) return null;
  const file = path.join(matchesDir(paths), matchId, `round${pad(round)}.txt`);
  return (await fs.access(file).then(() => true, () => false)) ? file : null;
}

/** Copies an archived round next to the server so `mp_backup_restore_load_file` can read it. */
export async function stageRestore(paths: ServerPaths, matchId: string, round: number): Promise<{ map: string } | null> {
  const file = await archivedRoundPath(paths, matchId, round);
  const match = file ? await readMatch(path.dirname(file)) : null;
  if (!file || !match) return null;
  await fs.copyFile(file, path.join(paths.csgoDir, RESTORE_FILE));
  return { map: match.map };
}
