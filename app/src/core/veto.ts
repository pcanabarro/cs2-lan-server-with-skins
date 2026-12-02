/**
 * Map veto shared by everyone on the friends' page. One session at a time, kept in memory.
 *
 * Order (the usual one in CS2 tournaments): two bans, then the picks, then the remaining bans; the last
 * map left is the decider. After every pick the other team chooses its starting side; the decider's side
 * is chosen by the team that did not make the last ban/pick. Any side choice can be "knife" instead.
 * Selecting exactly as many maps as the series needs skips the bans: the picks only set the order.
 * Random mode draws the maps, the order and the sides at once.
 */
import { randomBytes, randomInt } from 'node:crypto';

export type VetoFormat = 'bo1' | 'bo3' | 'bo5';
export type VetoMode = 'veto' | 'random';
export type TeamIndex = 0 | 1;
export type Side = 'CT' | 'T' | 'knife';

export const MAPS_IN_SERIES: Record<VetoFormat, number> = { bo1: 1, bo3: 3, bo5: 5 };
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
  const format = b.format === 'bo3' || b.format === 'bo5' ? b.format : b.format === 'bo1' ? 'bo1' : null;
  if (!format) return 'Choose BO1, BO3 or BO5.';
  const mode: VetoMode = b.mode === 'random' ? 'random' : 'veto';
  const rawTeams = Array.isArray(b.teams) ? b.teams : [];
  const teams = [0, 1].map((i) => cleanTeamName(rawTeams[i], i === 0 ? 'Team A' : 'Team B')) as [string, string];
  const pool = [...new Set((Array.isArray(b.pool) ? b.pool : []).filter((m): m is string => typeof m === 'string').map((m) => m.trim().toLowerCase()))]
    .filter((m) => MAP_RE.test(m));
  if (pool.length > 12) return 'Pick at most 12 maps.';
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
  const need = MAPS_IN_SERIES[setup.format];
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
  const need = MAPS_IN_SERIES[state.format];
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
