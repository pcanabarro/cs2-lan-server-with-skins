/**
 * Knife round: decides who starts on which side. The app saves the cvars it changes, runs one knife-only
 * round (no money, no pistols), reads the winner from the log, pauses the server, and waits for the host to
 * pick "stay" or "switch" in the control panel (never on the public page). Then it restores the cvars, swaps
 * the teams if needed and restarts the match from 0:0.
 */
import type { MatchState } from './live/match.js';

/** Cvars the knife round changes, with their knife value. Restored to what the server had before. */
export const KNIFE_CVARS: Record<string, string> = {
  mp_ct_default_primary: '',
  mp_t_default_primary: '',
  mp_ct_default_secondary: '',
  mp_t_default_secondary: '',
  mp_ct_default_grenades: '',
  mp_t_default_grenades: '',
  mp_free_armor: '1',
  mp_give_player_c4: '0',
  mp_maxmoney: '0',
  mp_startmoney: '0',
};

/** CS2 competitive defaults: used when the server did not answer the query before the knife round. */
export const KNIFE_FALLBACK: Record<string, string> = {
  mp_ct_default_primary: '',
  mp_t_default_primary: '',
  mp_ct_default_secondary: 'weapon_hkp2000',
  mp_t_default_secondary: 'weapon_glock',
  mp_ct_default_grenades: '',
  mp_t_default_grenades: '',
  mp_free_armor: '0',
  mp_give_player_c4: '1',
  mp_maxmoney: '16000',
  mp_startmoney: '800',
};

const SAFE_VALUE = /^[\w.\- ]{0,64}$/;

/** "mp_maxmoney = 16000" lines of an RCON answer → values of the knife cvars that were found (safe ones only). */
export function parseCvars(out: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*"?([a-z0-9_]+)"?\s*=\s*"?([^"]*?)"?\s*(?:\(|$)/i);
    if (!m || !(m[1] in KNIFE_CVARS)) continue;
    const value = m[2].trim();
    if (SAFE_VALUE.test(value)) found[m[1]] = value;
  }
  return found;
}

const setAll = (values: Record<string, string>) => Object.entries(values).map(([k, v]) => `${k} "${v}"`).join('; ');

/** Knife-only round from warmup (or mid-match): knife cvars, then a fresh start. */
export function knifeStartCommand(): string {
  return `${setAll(KNIFE_CVARS)}; mp_warmup_end; mp_restartgame 1`;
}

/** After the choice: unpause, swap if the winners switch, restore the cvars, name the teams, restart from 0:0. */
export function knifeEndCommand(saved: Record<string, string>, swap: boolean, names: { ct: string; t: string } | null): string {
  const restore = setAll({ ...KNIFE_FALLBACK, ...saved });
  // Team names were cleaned by the veto (no quotes or semicolons).
  const teamNames = names ? `mp_teamname_1 "${names.ct}"; mp_teamname_2 "${names.t}"; ` : '';
  return `mp_unpause_match; ${swap ? 'mp_swapteams; ' : ''}${restore}; ${teamNames}mp_restartgame 3`;
}

export type KnifeChoice = 'stay' | 'switch';
export type KnifePhase = 'starting' | 'running' | 'choose';

export interface KnifeState {
  phase: KnifePhase;
  map: string | null;
  /** Side that won the knife round (set in 'choose'). */
  winner: 'CT' | 'T' | null;
  requestedAt: number;
  /** startedAt of the match the knife round runs in (the app drops its records afterwards). */
  matchStartedAt: number | null;
}

/** The winners stay on their side or switch: true when the knife winners end up on CT. */
export function winnersOnCt(winner: 'CT' | 'T', choice: KnifeChoice): boolean {
  return (choice === 'stay') === (winner === 'CT');
}

export interface KnifeDeps {
  rcon: (command: string) => Promise<string>;
  match: MatchState;
  onState?: (state: KnifeState | null) => void;
  now?: () => number;
}

export class KnifeController {
  state: KnifeState | null = null;
  private saved: Record<string, string> = {};

  constructor(private readonly deps: KnifeDeps) {
    deps.match.onChange(() => this.onMatch());
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private set(state: KnifeState | null): void {
    this.state = state;
    this.deps.onState?.(state ? { ...state } : null);
  }

  /** Starts the knife round on the map being played. */
  async start(): Promise<void> {
    if (this.state) throw new Error('A knife round is already running.');
    const snap = this.deps.match.snapshot();
    if (snap.phase === 'idle' || !snap.map) throw new Error('The server has no map loaded yet.');
    // What the server has now, so the match goes back to exactly that (falls back to CS2 defaults).
    this.saved = parseCvars(await this.deps.rcon(Object.keys(KNIFE_CVARS).join('; ')).catch(() => ''));
    this.set({ phase: 'starting', map: snap.map, winner: null, requestedAt: this.now(), matchStartedAt: null });
    try {
      await this.deps.rcon(knifeStartCommand());
    } catch (err) {
      this.set(null);
      await this.deps.rcon(knifeEndCommand(this.saved, false, null)).catch(() => undefined);
      throw err;
    }
  }

  private onMatch(): void {
    const s = this.state;
    if (!s) return;
    const snap = this.deps.match.snapshot();
    if (snap.map !== s.map || snap.phase === 'idle') {
      // Map changed or server gone: the knife round is over without a choice.
      this.set(null);
      return;
    }
    if (s.phase === 'starting' || (s.phase === 'running' && snap.rounds.length === 0)) {
      // Each Match_Start (warmup end, restart) is the knife round's own start until a round is played.
      if (snap.phase === 'live' && snap.startedAt && snap.startedAt >= s.requestedAt - 2000 && (s.phase === 'starting' || snap.startedAt !== s.matchStartedAt)) {
        this.set({ ...s, phase: 'running', matchStartedAt: snap.startedAt });
      }
      return;
    }
    if (s.phase === 'running' && snap.startedAt === s.matchStartedAt && snap.rounds.length >= 1) {
      const winner = snap.rounds[0].winner;
      if (winner !== 'CT' && winner !== 'T') return;
      this.set({ ...s, phase: 'choose', winner });
      // Hold the next round at freeze time until the host enters the choice.
      void this.deps.rcon('mp_pause_match').catch(() => undefined);
    }
  }

  /**
   * The knife winners stay or switch. `names` = series team names on CT / T after the choice (or null).
   * Returns the side the winners start on and the window of the knife round (its records get dropped).
   */
  async choose(choice: KnifeChoice, names: { ct: string; t: string } | null): Promise<{ winnersOnCt: boolean; map: string | null; from: number; to: number; matchStartedAt: number | null }> {
    const s = this.state;
    if (!s || s.phase !== 'choose' || !s.winner) throw new Error('No knife round is waiting for a choice.');
    if (choice !== 'stay' && choice !== 'switch') throw new Error('Choose stay or switch.');
    await this.deps.rcon(knifeEndCommand(this.saved, choice === 'switch', names));
    this.set(null);
    return { winnersOnCt: winnersOnCt(s.winner, choice), map: s.map, from: s.requestedAt, to: this.now(), matchStartedAt: s.matchStartedAt };
  }

  /** Gives up: cvars back, server unpaused and back in warmup (nothing played in the knife round counts). */
  async cancel(): Promise<{ map: string | null; from: number; to: number; matchStartedAt: number | null } | null> {
    const s = this.state;
    if (!s) return null;
    this.set(null);
    await this.deps.rcon(`mp_unpause_match; ${setAll({ ...KNIFE_FALLBACK, ...this.saved })}; mp_warmup_start`);
    return { map: s.map, from: s.requestedAt, to: this.now(), matchStartedAt: s.matchStartedAt };
  }
}
