/**
 * Map veto shared by everyone on the friends' page. One session at a time, kept in memory.
 *
 * Order (the usual one in CS2 tournaments): two bans, then the picks, then the remaining bans; the last
 * map left is the decider. After every pick the other team chooses its starting side; the decider's side
 * is chosen by the team that did not make the last ban/pick. Any side choice can be "knife" instead.
 * Selecting exactly as many maps as the series needs skips the bans: the picks only set the order.
 * Random mode draws the maps, the order and the sides at once.
 * "Selected" (format 'selected') plays every map of the pool whatever the results: the series never ends early.
 * With it, mode 'ordered' plays them in the order they were selected, each with a knife round for the sides.
 */
import { randomBytes, randomInt } from 'node:crypto';

export type VetoFormat = 'bo1' | 'bo3' | 'bo5' | 'bo7' | 'selected';
export type VetoMode = 'veto' | 'random' | 'ordered';
export type TeamIndex = 0 | 1;
export type Side = 'CT' | 'T' | 'knife';

export const MAPS_IN_SERIES: Record<Exclude<VetoFormat, 'selected'>, number> = { bo1: 1, bo3: 3, bo5: 5, bo7: 7 };
export const MAX_POOL = 12;
const FORMATS: VetoFormat[] = ['bo1', 'bo3', 'bo5', 'bo7', 'selected'];

/** Maps played in the series: fixed for a BO, every map of the pool for "selected". */
export function seriesLength(format: VetoFormat, poolSize: number): number {
  return format === 'selected' ? poolSize : MAPS_IN_SERIES[format];
}
const MAP_RE = /^[a-z0-9_]{2,40}$/;

export interface VetoStep {
  team: TeamIndex;
  action: 'ban' | 'pick' | 'side';
  /** Map of a 'side' step; the map taken by a done ban/pick. */
  map?: string;
  side?: Side;
  done: boolean;
}

export interface SeriesMap {
  map: string;
  /** Team that picked it; null for the decider (or a random draw). */
  pickedBy: TeamIndex | null;
  /** Team that starts on CT; null while undecided or when it goes to a knife round. */
  startsCt: TeamIndex | null;
  knife: boolean;
  /** Set when the map was played (from the server log at game over, or by the host). */
  result?: MapResult;
}

export interface MapResult {
  /** Null when the app could not tell (knife round decided the sides): the host picks it. */
  winner: TeamIndex | null;
  /** Rounds won by [team 0, team 1]; for an unconfirmed knife map, [CT, T] at the end. */
  score: [number, number];
  source: 'auto' | 'manual';
  at: number;
}

export interface SeriesProgress {
  wins: [number, number];
  /** Wins needed to take the series (2 in a BO3). */
  needed: number;
  winner: TeamIndex | null;
  /** Index of the next map to play; null when the series is decided or every map has a result. */
  next: number | null;
  /** No map left to play: decided early (BO), or every map played ("selected", where a tie leaves winner null). */
  complete: boolean;
}

export interface VetoState {
  id: string;
  version: number;
  createdAt: number;
  format: VetoFormat;
  mode: VetoMode;
  teams: [string, string];
  pool: string[];
  steps: VetoStep[];
  series: SeriesMap[];
  status: 'running' | 'done';
}

export interface VetoSetup {
  format: VetoFormat;
  mode: VetoMode;
  teams: [string, string];
  pool: string[];
}

/** Cleans what the page sent. Returns an error message when the setup cannot work. */
export function parseSetup(body: unknown): VetoSetup | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const format = typeof b.format === 'string' && FORMATS.includes(b.format as VetoFormat) ? (b.format as VetoFormat) : null;
  if (!format) return 'Choose BO1, BO3, BO5, BO7 or Selected.';
  const mode: VetoMode = b.mode === 'random' || b.mode === 'ordered' ? b.mode : 'veto';
  const rawTeams = Array.isArray(b.teams) ? b.teams : [];
  const teams = [0, 1].map((i) => cleanTeamName(rawTeams[i], i === 0 ? 'Team A' : 'Team B')) as [string, string];
  const pool = [...new Set((Array.isArray(b.pool) ? b.pool : []).filter((m): m is string => typeof m === 'string').map((m) => m.trim().toLowerCase()))]
    .filter((m) => MAP_RE.test(m));
  if (pool.length > MAX_POOL) return 'Pick at most 12 maps.';
  if (mode === 'ordered' && format !== 'selected') return 'In order works with Selected only.';
  if (format === 'selected') return pool.length ? { format, mode, teams, pool } : 'Choose the maps to play.';
  const need = MAPS_IN_SERIES[format];
  if (pool.length < need) return `${format.toUpperCase()} needs at least ${need} map${need > 1 ? 's' : ''}.`;
  return { format, mode, teams, pool };
}

/** Team names end up in the page and in mp_teamname: letters, digits, spaces and a few symbols. */
export function cleanTeamName(raw: unknown, fallback: string): string {
  const s = (typeof raw === 'string' ? raw : '').replace(/[^\p{L}\p{N} _.\-!]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24);
  return s || fallback;
}

/** Ban/pick order for `poolSize` maps and a series of `need` maps. Team 0 starts. */
export function planSteps(poolSize: number, need: number): VetoStep[] {
  const bans = poolSize - need;
  const picks = need - 1;
  const actions: ('ban' | 'pick')[] = [
    ...Array<'ban'>(Math.min(2, bans)).fill('ban'),
    ...Array<'pick'>(picks).fill('pick'),
    ...Array<'ban'>(Math.max(0, bans - 2)).fill('ban'),
  ];
  return actions.map((action, i) => ({ team: (i % 2) as TeamIndex, action, done: false }));
}

export function createVeto(setup: VetoSetup, now = Date.now(), rand: (max: number) => number = randomInt): VetoState {
  const state: VetoState = {
    id: randomBytes(6).toString('hex'), version: 1, createdAt: now, format: setup.format, mode: setup.mode,
    teams: setup.teams, pool: setup.pool, steps: [], series: [], status: 'running',
  };
  const need = seriesLength(setup.format, setup.pool.length);
  if (setup.mode === 'ordered') {
    // The order the maps were selected in; a knife round decides the sides on each one.
    state.series = setup.pool.map((map) => ({ map, pickedBy: null, startsCt: null, knife: true }));
    state.status = 'done';
    return state;
  }
  if (setup.mode === 'random') {
    const left = [...setup.pool];
    for (let i = 0; i < need; i++) {
      const map = left.splice(rand(left.length), 1)[0];
      state.series.push({ map, pickedBy: null, startsCt: rand(2) as TeamIndex, knife: false });
    }
    state.status = 'done';
    return state;
  }
  state.steps = planSteps(setup.pool.length, need);
  finishIfOnlyDecider(state);
  return state;
}

/** Maps nobody banned or picked yet. */
export function remainingMaps(state: VetoState): string[] {
  const used = new Set(state.steps.filter((s) => s.done && s.action !== 'side').map((s) => s.map));
  return state.pool.filter((m) => !used.has(m));
}

export function currentStep(state: VetoState): VetoStep | null {
  return state.steps.find((s) => !s.done) ?? null;
}

export type VetoAction = { action: 'ban' | 'pick'; map: string } | { action: 'side'; side: Side };

/** Applies the action of `team`. Returns an error message, or null when it was applied. */
export function applyVetoAction(state: VetoState, team: TeamIndex, act: VetoAction): string | null {
  const step = currentStep(state);
  if (!step || state.status === 'done') return 'The veto is over.';
  if (step.team !== team) return `It is ${state.teams[step.team]}'s turn.`;
  if (step.action !== act.action) return `Now ${state.teams[step.team]} must ${step.action === 'side' ? 'choose a side' : step.action + ' a map'}.`;
  if (act.action === 'side') {
    if (act.side !== 'CT' && act.side !== 'T' && act.side !== 'knife') return 'Choose CT, T or knife.';
    step.side = act.side;
    step.done = true;
    const entry = state.series.find((s) => s.map === step.map);
    if (entry) {
      entry.knife = act.side === 'knife';
      entry.startsCt = act.side === 'knife' ? null : act.side === 'CT' ? team : ((1 - team) as TeamIndex);
    }
  } else {
    if (!remainingMaps(state).includes(act.map)) return 'That map is not available.';
    step.map = act.map;
    step.done = true;
    if (act.action === 'pick') {
      state.series.push({ map: act.map, pickedBy: team, startsCt: null, knife: false });
      // The other team chooses where it starts on the map just picked.
      state.steps.splice(state.steps.indexOf(step) + 1, 0, { team: (1 - team) as TeamIndex, action: 'side', map: act.map, done: false });
    }
  }
  finishIfOnlyDecider(state);
  state.version++;
  return null;
}

/** When all bans and picks are done, the map left is the decider; then the veto ends after its side choice. */
function finishIfOnlyDecider(state: VetoState): void {
  if (state.steps.some((s) => !s.done)) return;
  const need = seriesLength(state.format, state.pool.length);
  if (state.series.length < need) {
    const left = remainingMaps(state);
    if (left.length) {
      const last = [...state.steps].reverse().find((s) => s.action !== 'side');
      const chooser: TeamIndex = last ? ((1 - last.team) as TeamIndex) : 1;
      state.series.push({ map: left[0], pickedBy: null, startsCt: null, knife: false });
      state.steps.push({ team: chooser, action: 'side', map: left[0], done: false });
      return;
    }
  }
  state.status = 'done';
}

// ---------- series results ----------

const other = (side: 'CT' | 'T'): 'CT' | 'T' => (side === 'CT' ? 'T' : 'CT');

export interface RoundLimits { maxRounds: number; otMaxRounds: number }
export const MR12: RoundLimits = { maxRounds: 24, otMaxRounds: 6 };

/**
 * Side of a team in a given round (1-based). Sides swap at half time (maxRounds / 2, MR12 by default); in overtime
 * (halves of otMaxRounds / 2) the teams only swap in the middle: each overtime starts on the side the last half ended on.
 * Checked on a CS2 server (1.42) with two overtimes in a row.
 */
export function sideAtRound(startsCt: TeamIndex, team: TeamIndex, round: number, limits: RoundLimits = MR12): 'CT' | 'T' {
  const start = team === startsCt ? 'CT' : 'T';
  const half = Math.max(1, Math.floor(limits.maxRounds / 2));
  const regulation = half * 2;
  if (round <= half) return start;
  if (round <= regulation) return other(start);
  const otHalf = Math.max(1, Math.floor(limits.otMaxRounds / 2));
  const otHalves: ('CT' | 'T')[] = [other(start), start, start, other(start)];
  return otHalves[Math.floor((round - regulation - 1) / otHalf) % 4];
}

export function seriesProgress(state: Pick<VetoState, 'format' | 'series'>): SeriesProgress {
  const wins: [number, number] = [0, 0];
  for (const m of state.series) if (m.result && m.result.winner !== null) wins[m.result.winner]++;
  const allPlayed = state.series.length > 0 && state.series.every((m) => m.result && m.result.winner !== null);
  // "Selected": every map is played; whoever won more maps takes it at the end (a tie has no winner).
  const needed = state.format === 'selected' ? state.series.length : Math.floor(MAPS_IN_SERIES[state.format] / 2) + 1;
  const winner: TeamIndex | null = state.format === 'selected'
    ? (allPlayed && wins[0] !== wins[1] ? (wins[0] > wins[1] ? 0 : 1) : null)
    : wins[0] >= needed ? 0 : wins[1] >= needed ? 1 : null;
  const decided = state.format !== 'selected' && winner !== null;
  const next = decided || state.series.some((m) => m.result?.winner === null) ? null : state.series.findIndex((m) => !m.result);
  return { wins, needed, winner, next: next === -1 || next === null ? null : next, complete: decided || allPlayed };
}

/**
 * A match on `map` reached game over with this final score (score.ct = the team on CT at the end).
 * Records it on the series map of that name that has no result yet. Returns true when recorded.
 */
export function recordMapResult(state: VetoState, map: string, score: { ct: number; t: number }, now = Date.now(), limits: RoundLimits = MR12): boolean {
  if (state.status !== 'done') return false;
  const entry = state.series.find((m) => m.map === map && !m.result);
  if (!entry) return false;
  const total = score.ct + score.t;
  if (total === 0) return false;
  if (entry.startsCt === null) {
    entry.result = { winner: null, score: [score.ct, score.t], source: 'auto', at: now };
  } else {
    const sideOf0 = sideAtRound(entry.startsCt, 0, total, limits);
    const s0 = sideOf0 === 'CT' ? score.ct : score.t;
    const s1 = total - s0;
    entry.result = { winner: s0 > s1 ? 0 : s1 > s0 ? 1 : null, score: [s0, s1], source: 'auto', at: now };
  }
  state.version++;
  return true;
}

/** A knife round decided who starts CT on `map` (a knife map of the series, not played yet). */
export function setKnifeSide(state: VetoState, map: string, startsCt: TeamIndex): boolean {
  const entry = state.series.find((m) => m.map === map && !m.result && m.startsCt === null);
  if (!entry) return false;
  entry.startsCt = startsCt;
  state.version++;
  return true;
}

/** The host sets (or clears, winner undefined) the result of a series map. */
export function setMapResult(state: VetoState, index: number, winner: TeamIndex | null | undefined, now = Date.now()): string | null {
  const entry = state.series[index];
  if (!entry) return 'Map not found in the series.';
  if (winner === undefined) {
    delete entry.result;
  } else {
    const prev = entry.result;
    let score: [number, number] = prev ? prev.score : [0, 0];
    // An unconfirmed knife map stored [CT, T]: put the winner's rounds on their side.
    if (prev && prev.winner === null && winner !== null) {
      const hi = Math.max(...prev.score);
      const lo = Math.min(...prev.score);
      score = winner === 0 ? [hi, lo] : [lo, hi];
    } else if (prev && winner !== null && prev.winner !== null && prev.winner !== winner) {
      score = [prev.score[1], prev.score[0]];
    }
    entry.result = { winner, score, source: 'manual', at: now };
  }
  state.version++;
  return null;
}
