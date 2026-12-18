import { logTimestamp, parseLogLine, roundReasonLabel, stripPrefix, type LogEvent, type LogPlayer, type Team } from './parser.js';
import { addRating, emptyRating, lanRating, playingSide, RatingRound, type RatingTotals } from './rating.js';
import type { GameMode } from '../launcher.js';

export interface LivePlayer {
  id: number;
  name: string;
  team: Team;
  bot: boolean;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  damage: number;
  adr: number;
  hsPercent: number;
  money: number | null;
  alive: boolean;
  connected: boolean;
  /** Health this round (from damage events; 100 at round start). */
  health: number;
  /** Rounds this player finished on CT or T. */
  rounds: number;
  /** Historical HLTV 1.0 metric, also kept for existing API consumers. */
  rating: number | null;
  /** Estimated LAN rating from completed rounds and the active round. */
  lanRating?: number | null;
}

/** Everything the stats page needs about one player in one match (not sent on the public stream). */
export interface PlayerMatchStats {
  /** SteamID ("[U:1:123]") or "bot:<connection ID>": never sent by the public API. */
  key: string;
  name: string;
  bot: boolean;
  team: Team;
  kills: number;
  deaths: number;
  assists: number;
  flashAssists: number;
  headshots: number;
  damage: number;
  utilityDamage: number;
  rounds: number;
  firstKills: number;
  firstDeaths: number;
  /** Rounds with exactly 1, 2, 3, 4 and 5 kills. */
  multiKills: [number, number, number, number, number];
  clutchesWon: number;
  clutchesLost: number;
  /** Biggest clutch won: 1vN. */
  bestClutch: number;
  plants: number;
  defuses: number;
  weapons: Record<string, { kills: number; headshots: number }>;
  /** Kills with log flags: noscope, penetrated (wallbang), throughsmoke, attackerblind, attackerinair. */
  special: Record<string, number>;
  /** Rating 3.0 totals of the finished rounds. Missing in files saved before the app kept them. */
  lanTotals?: RatingTotals;
}

export interface MatchStatsSnapshot {
  complete?: boolean;
  /** Match length from the server (mp_maxrounds / mp_overtime_maxrounds). */
  maxRounds?: number;
  otMaxRounds?: number;
  mode?: GameMode;
  map: string | null;
  phase: MatchPhase;
  startedAt: number | null;
  score: { ct: number; t: number };
  rounds: RoundResult[];
  players: PlayerMatchStats[];
}

export interface KillFeedEntry {
  at: number;
  /** Null outside the numbered rounds (e.g. warmup). */
  round: number | null;
  attacker: string;
  attackerTeam: Team;
  victim: string;
  victimTeam: Team;
  weapon: string;
  headshot: boolean;
  flags: string[];
}

export interface RoundResult {
  round: number;
  winner: Team;
  reason: string;
}

export type MatchPhase = 'idle' | 'warmup' | 'live' | 'over';

export interface LiveSnapshot {
  mode?: GameMode;
  map: string | null;
  phase: MatchPhase;
  round: number;
  /** When the current match went live (warmup ended / mp_restartgame). Null in warmup or idle. */
  startedAt: number | null;
  score: { ct: number; t: number };
  players: LivePlayer[];
  killFeed: KillFeedEntry[];
  rounds: RoundResult[];
  bomb: { planted: boolean; site: string | null };
  topFragger: string | null;
  updatedAt: number;
  /** Increases on every change: lets clients skip identical frames. */
  version: number;
  /** Increases on every map load and warmup start seen in the log (the app sets its warmup then). */
  mapLoads: number;
  /** mp_maxrounds (24 = MR12) and mp_overtime_maxrounds (6 = MR3), as read from the server. */
  maxRounds: number;
  otMaxRounds: number;
  /** Team names set in the game itself, by the side each one plays now. Null = none. */
  gameTeamNames: { ct: string | null; t: string | null };
}

interface PlayerState extends Omit<LivePlayer, 'adr' | 'hsPercent' | 'rating' | 'lanRating'>, Omit<PlayerMatchStats, keyof LivePlayer | 'key'> {
  key: string;
  userId: number;
  /** Kills this round (for multi-kills). */
  roundKills: number;
  lanTotals: RatingTotals;
}

const GRENADE_DAMAGE = /^(hegrenade|inferno|molotov|incgrenade|flashbang|smokegrenade|decoy)$/;
const SPECIAL_FLAGS = ['noscope', 'penetrated', 'throughsmoke', 'attackerblind', 'attackerinair'];

/** HLTV 1.0 rating: kills, survival and multi-kill rounds per round against the pro averages. */
export function hltvRating(rounds: number, kills: number, deaths: number, multi: readonly number[]): number | null {
  if (rounds <= 0) return null;
  const killRating = kills / rounds / 0.679;
  const survivalRating = (rounds - deaths) / rounds / 0.317;
  const rmk = ((multi[0] ?? 0) + 4 * (multi[1] ?? 0) + 9 * (multi[2] ?? 0) + 16 * (multi[3] ?? 0) + 25 * (multi[4] ?? 0)) / rounds / 1.277;
  return Math.round(((killRating + 0.7 * survivalRating + rmk) / 2.7) * 100) / 100;
}

const KILL_FEED_SIZE = 12;
/** How long the radar must disagree with the log before it wins: log lines can arrive a moment after the frame. */
const ALIVE_SYNC_MS = 1500;
/** A flash assist and its kill are logged together, in either order. */
const FLASH_ASSIST_MS = 2000;

/** What the stats file keeps of a match, enough to carry on with it. */
export type ResumableMatch = Pick<MatchStatsSnapshot, 'complete' | 'score' | 'rounds' | 'players'> & { map: string; startedAt: number };

/** Turns log events into a live scoreboard. Feed it raw log text with ingest(). */
export class MatchState {
  private mode: GameMode = 'competitive';
  private statsComplete = true;
  private checkpoints = new Map<number, { players: Map<string, PlayerState>; score: { ct: number; t: number } }>();
  private map: string | null = null;
  private phase: MatchPhase = 'idle';
  private startedAt: number | null = null;
  private score = { ct: 0, t: 0 };
  private players = new Map<string, PlayerState>();
  private killFeed: KillFeedEntry[] = [];
  private lastClosedFeedRound: number | null = null;
  private feedRoundFloor = 1;
  private rounds: RoundResult[] = [];
  private ratingRound: RatingRound | null = null;
  private bomb = { planted: false, site: null as string | null };
  private nextId = 1;
  /** Match that was being played when the app closed: joined back at the next round result (see offerResume). */
  private resumable: ResumableMatch | null = null;
  /** The app started mid-match: the next round result tells how much of it was missed. */
  private joinedMidMatch = false;
  private mapLoads = 0;
  private maxRounds = 24;
  private otMaxRounds = 6;
  private gameTeamNames: { ct: string | null; t: string | null } = { ct: null, t: null };
  /** Between Round_Start and the round result: whoever joins a side now waits for the next round. */
  private roundRunning = false;
  /** Since when the radar disagrees with the log about a player being alive. */
  private aliveMismatch = new Map<string, number>();
  private pendingFlash: { victim: string; at: number } | null = null;
  /** Opening kill already happened this round. */
  private roundHadKill = false;
  /** First 1vN of the round, per side: decided at team_win. */
  private clutch: Partial<Record<'CT' | 'T', { key: string; vs: number }>> = {};
  private version = 0;
  private updatedAt = Date.now();
  private jsonBuffer: string[] | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly now: () => number = Date.now) {}

  /** A new server launch: forget everything. */
  reset(map: string | null = null, mode?: GameMode): void {
    if (mode) this.mode = mode;
    this.jsonBuffer = null;
    this.map = map;
    this.resumable = null;
    this.phase = map ? 'warmup' : 'idle';
    this.startedAt = null;
    this.score = { ct: 0, t: 0 };
    this.gameTeamNames = { ct: null, t: null };
    this.roundRunning = false;
    this.players.clear();
    this.clearStats();
    this.touch();
  }

  /**
   * The app restarted during this match. Nothing is trusted yet: the next round result says whether the server is
   * still playing it (higher score). A new match, map or warmup drops it.
   */
  offerResume(saved: ResumableMatch): void {
    if (this.rounds.length > 0 || (this.phase !== 'idle' && !this.joinedMidMatch)) return;
    this.resumable = saved;
  }

  /** First round result after joining mid-match: add what the stats file had, or mark the stats as partial. */
  private joinMatch(ct: number, t: number): void {
    const saved = this.resumable;
    this.resumable = null;
    this.joinedMidMatch = false;
    const before = saved ? saved.score.ct + saved.score.t : 0;
    const follows = saved && ct + t > before && (!this.map || this.map === saved.map) &&
      ((ct >= saved.score.ct && t >= saved.score.t) || (ct >= saved.score.t && t >= saved.score.ct)); // sides may have swapped
    if (!follows) {
      this.statsComplete = ct + t === 1;
      return;
    }
    this.map = saved.map;
    this.startedAt = saved.startedAt;
    this.rounds = [...saved.rounds];
    this.statsComplete = saved.complete !== false && ct + t === before + 1;
    for (const old of saved.players) {
      let p = this.players.get(old.key);
      if (!p) {
        p = this.newPlayer(old.key, { name: old.name, userId: old.bot ? Number(old.key.slice(4)) : -1, team: old.team }, old.bot);
        p.connected = false; // until the log or the server's player list shows them
      }
      for (const k of ['kills', 'deaths', 'assists', 'flashAssists', 'headshots', 'damage', 'utilityDamage', 'rounds', 'firstKills',
        'firstDeaths', 'clutchesWon', 'clutchesLost', 'plants', 'defuses'] as const) p[k] += old[k];
      p.bestClutch = Math.max(p.bestClutch, old.bestClutch);
      old.multiKills.forEach((n, i) => { p.multiKills[i] += n; });
      for (const [name, w] of Object.entries(old.weapons)) {
        const mine = (p.weapons[name] ??= { kills: 0, headshots: 0 });
        mine.kills += w.kills;
        mine.headshots += w.headshots;
      }
      for (const [flag, n] of Object.entries(old.special)) p.special[flag] = (p.special[flag] ?? 0) + n;
      if (old.lanTotals) addRating(p.lanTotals, old.lanTotals);
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Accepts a raw POST body (many lines). Returns how many events were applied. */
  ingest(text: string): number {
    let applied = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      if (this.collectJson(line)) continue;
      const event = parseLogLine(line);
      if (event && this.apply(event, event.type === 'kill' ? logTimestamp(line) ?? this.now() : 0)) applied++;
    }
    if (applied) this.touch();
    return applied;
  }

  snapshot(): LiveSnapshot {
    const roundsPlayed = Math.max(this.score.ct + this.score.t, 0);
    const provisional = this.phase === 'live' ? this.ratingRound?.totals() : undefined;
    const players = [...this.players.values()]
      .filter((p) => p.connected || p.kills || p.deaths)
      .map((p): LivePlayer => {
        const rounds = p.rounds || roundsPlayed;
        return {
          id: p.id, name: p.name, team: p.team, bot: p.bot, kills: p.kills, deaths: p.deaths, assists: p.assists,
          headshots: p.headshots, damage: p.damage, money: p.money, alive: p.alive, connected: p.connected,
          health: p.health, rounds: p.rounds,
          adr: rounds ? Math.round(p.damage / rounds) : p.damage,
          hsPercent: p.kills ? Math.round((p.headshots / p.kills) * 100) : 0,
          rating: this.legacyLiveRating(p),
          lanRating: this.phase === 'live' || this.phase === 'over' ? lanRating(p.lanTotals, provisional?.get(p.key)) : null,
        };
      })
      .sort((a, b) => b.kills - a.kills || b.damage - a.damage || a.deaths - b.deaths);
    const top = players.find((p) => p.kills > 0);
    return {
      mode: this.mode,
      map: this.map,
      phase: this.phase,
      round: this.phase === 'live' ? roundsPlayed + 1 : roundsPlayed,
      startedAt: this.startedAt,
      score: { ...this.score },
      players,
      killFeed: [...this.killFeed],
      rounds: [...this.rounds],
      bomb: { ...this.bomb },
      topFragger: top?.name ?? null,
      updatedAt: this.updatedAt,
      version: this.version,
      mapLoads: this.mapLoads,
      maxRounds: this.maxRounds,
      otMaxRounds: this.otMaxRounds,
      gameTeamNames: { ...this.gameTeamNames },
    };
  }

  /**
   * The current map and the public id + name of a connected player by connection ID, for the live radar.
   * Null for players the log has not shown yet (they join the radar with their first log line).
   */
  radarIdentity(userId: number): { id: number; name: string } | null {
    for (const p of this.players.values()) if (p.connected && p.userId === userId) return { id: p.id, name: p.name };
    return null;
  }

  /**
   * Who is really alive, from the radar plugin (the log never says that someone joined dead). A connected player of
   * a side who is not in the frame has no body yet: dead. Only a lasting difference counts, see ALIVE_SYNC_MS.
   */
  syncAlive(map: string, frame: readonly { userId: number; alive: boolean }[]): void {
    if (this.phase !== 'live' || this.mode === 'deathmatch' || map !== this.map || !frame.length) {
      this.aliveMismatch.clear();
      return;
    }
    const alive = new Map(frame.map((p) => [p.userId, p.alive]));
    const now = this.now();
    let changed = false;
    for (const p of this.players.values()) {
      const real = alive.get(p.userId) ?? false;
      if (!p.connected || !playingSide(p.team) || p.alive === real) {
        this.aliveMismatch.delete(p.key);
        continue;
      }
      const since = this.aliveMismatch.get(p.key);
      if (since === undefined) this.aliveMismatch.set(p.key, now);
      else if (now - since >= ALIVE_SYNC_MS) {
        p.alive = real;
        p.health = real ? 100 : 0;
        this.aliveMismatch.delete(p.key);
        changed = true;
      }
    }
    if (changed) this.touch();
  }

  /** Joined a side with the round already running: no respawn until the next one. */
  private joinedLate(p: PlayerState): void {
    if (!this.roundRunning || this.phase !== 'live' || this.mode === 'deathmatch' || !playingSide(p.team)) return;
    p.alive = false;
    p.health = 0;
  }

  /** Marks the kill as helped by a teammate's flashbang (a new entry: older snapshots share the old one). */
  private markFlashAssist(victim: string): boolean {
    const i = this.killFeed.findIndex((k) => k.victim === victim);
    const k = this.killFeed[i];
    if (!k || this.now() - k.at > FLASH_ASSIST_MS) return false;
    if (!k.flags.includes('flashassist')) this.killFeed[i] = { ...k, flags: [...k.flags, 'flashassist'] };
    return true;
  }

  get currentMap(): string | null {
    return this.map;
  }

  /** Round limits read from the server (RCON or the log). Returns true when something changed. */
  setRoundLimits(limits: { maxRounds?: number; otMaxRounds?: number }): boolean {
    const ok = (n: number | undefined) => Number.isInteger(n) && n! >= 1 && n! <= 99;
    let changed = false;
    if (ok(limits.maxRounds) && limits.maxRounds !== this.maxRounds) { this.maxRounds = limits.maxRounds!; changed = true; }
    if (ok(limits.otMaxRounds) && limits.otMaxRounds !== this.otMaxRounds) { this.otMaxRounds = limits.otMaxRounds!; changed = true; }
    if (changed) this.touch();
    return changed;
  }

  private legacyLiveRating(p: PlayerState): number | null {
    if (this.phase !== 'live') return hltvRating(p.rounds, p.kills, p.deaths, p.multiKills);
    const multi = [...p.multiKills];
    if (p.roundKills > 0) multi[Math.min(p.roundKills, 5) - 1]++;
    return hltvRating(p.rounds + 1, p.kills, p.deaths, multi);
  }

  /** Deathmatch players are back seconds after dying, with no round start in the log to say so. */
  private respawn(p: PlayerState): void {
    if (this.mode !== 'deathmatch') return;
    p.alive = true;
    p.health = 100;
  }

  private startRatingRound(): void {
    if (this.mode === 'deathmatch') return;
    this.ratingRound = new RatingRound(this.mode === 'competitive' ? 5 : 2);
    for (const p of this.players.values()) this.ratingRound.join(p);
  }

  private finishRatingRound(winner: Team): void {
    if (!this.ratingRound) return;
    for (const [key, total] of this.ratingRound.totals(winner)) {
      const p = this.players.get(key);
      if (p) addRating(p.lanTotals, total);
    }
    this.ratingRound = null;
  }

  /**
   * Reconciles with the server's real player list (RCON `status`). CS2 does not always log a bot
   * leaving (bot_quota, bot_kick, a human taking its slot), so those would stay on the scoreboard.
   * Connection IDs distinguish duplicate/renamed players. Names-only legacy callers fail closed on
   * ambiguous names instead of choosing a player arbitrarily.
   */
  syncPresent(roster: readonly (string | { userId: number; name: string })[]): void {
    const ids = new Map(roster.filter((p): p is { userId: number; name: string } => typeof p !== 'string').map((p) => [p.userId, p.name]));
    const names = new Set(roster.filter((p): p is string => typeof p === 'string'));
    const counts = new Map<string, number>();
    for (const p of this.players.values()) if (p.connected) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
    let changed = false;
    for (const p of this.players.values()) {
      const present = ids.has(p.userId) || (names.has(p.name) && counts.get(p.name) === 1);
      if (p.connected && !present) {
        p.connected = false;
        changed = true;
      }
      if (p.connected && ids.has(p.userId)) {
        const name = ids.get(p.userId)!;
        if (p.name !== name) { p.name = name; changed = true; }
      }
    }
    // Marked as gone by mistake (e.g. `status` read while the map was loading): back with the same ID and name,
    // unless someone else took that connection ID meanwhile.
    for (const [userId, name] of ids) {
      const all = [...this.players.values()];
      if (all.some((p) => p.connected && p.userId === userId)) continue;
      const back = all.findLast((p) => p.userId === userId && p.name === name);
      if (back) { back.connected = true; changed = true; }
    }
    if (changed) this.touch();
  }

  /** Explicit restore, never a delayed event. Unknown old telemetry is marked incomplete, not invented. */
  restoreTo(roundsPlayed: number): void {
    if (!Number.isInteger(roundsPlayed) || roundsPlayed < 0) throw new Error('Invalid restore score.');
    const checkpoint = this.checkpoints.get(roundsPlayed);
    if (checkpoint) {
      this.players = structuredClone(checkpoint.players);
      this.score = { ...checkpoint.score };
      this.rounds = this.rounds.filter((r) => r.round <= roundsPlayed);
    } else {
      this.clearStats();
      this.statsComplete = roundsPlayed === 0;
      this.score = { ct: 0, t: 0 }; // authoritative round_stats will restore the actual sides/score
    }
    for (const key of this.checkpoints.keys()) if (key > roundsPlayed) this.checkpoints.delete(key);
    this.jsonBuffer = null; this.killFeed = []; this.clutch = {}; this.roundHadKill = false;
    this.lastClosedFeedRound = null;
    this.feedRoundFloor = roundsPlayed + 1;
    this.bomb = { planted: false, site: null }; this.phase = 'live'; this.startedAt ??= this.now();
    this.startRatingRound();
    this.touch();
  }

  /** Detailed per-player stats for the match archive (stays on the host PC). */
  statsSnapshot(): MatchStatsSnapshot {
    const players = [...this.players.values()]
      .filter((p) => (p.team === 'CT' || p.team === 'T') && (p.rounds > 0 || p.kills || p.deaths))
      .map((p): PlayerMatchStats => ({
        key: p.key, name: p.name, bot: p.bot, team: p.team, kills: p.kills, deaths: p.deaths, assists: p.assists,
        flashAssists: p.flashAssists, headshots: p.headshots, damage: p.damage, utilityDamage: p.utilityDamage,
        rounds: p.rounds, firstKills: p.firstKills, firstDeaths: p.firstDeaths, multiKills: [...p.multiKills],
        clutchesWon: p.clutchesWon, clutchesLost: p.clutchesLost, bestClutch: p.bestClutch, plants: p.plants,
        defuses: p.defuses, weapons: structuredClone(p.weapons), special: { ...p.special }, lanTotals: { ...p.lanTotals },
      }));
    return { complete: this.statsComplete, maxRounds: this.maxRounds, otMaxRounds: this.otMaxRounds, mode: this.mode, map: this.map, phase: this.phase, startedAt: this.startedAt, score: { ...this.score }, rounds: [...this.rounds], players };
  }

  private touch(): void {
    this.version++;
    this.updatedAt = this.now();
    for (const l of this.listeners) l();
  }

  private clearStats(): void {
    this.jsonBuffer = null;
    this.checkpoints.clear(); this.statsComplete = true;
    for (const p of this.players.values()) {
      Object.assign(p, {
        kills: 0, deaths: 0, assists: 0, headshots: 0, damage: 0, alive: true, health: 100, rounds: 0, roundKills: 0,
        flashAssists: 0, utilityDamage: 0, firstKills: 0, firstDeaths: 0, multiKills: [0, 0, 0, 0, 0], clutchesWon: 0,
        clutchesLost: 0, bestClutch: 0, plants: 0, defuses: 0, weapons: {}, special: {}, lanTotals: emptyRating(),
      });
    }
    this.roundHadKill = false;
    this.clutch = {};
    this.killFeed = [];
    this.ratingRound = null;
    this.lastClosedFeedRound = null;
    this.feedRoundFloor = 1;
    this.rounds = [];
    this.bomb = { planted: false, site: null };
  }

  private newPlayer(key: string, lp: Pick<LogPlayer, 'name' | 'userId' | 'team'>, bot: boolean): PlayerState {
    const p: PlayerState = {
      key, userId: lp.userId, id: this.nextId++, name: lp.name, team: lp.team, bot, kills: 0, deaths: 0, assists: 0, headshots: 0,
      damage: 0, money: null, alive: true, connected: true, health: 100, rounds: 0, roundKills: 0,
      flashAssists: 0, utilityDamage: 0, firstKills: 0, firstDeaths: 0, multiKills: [0, 0, 0, 0, 0], clutchesWon: 0,
      clutchesLost: 0, bestClutch: 0, plants: 0, defuses: 0, weapons: {}, special: {}, lanTotals: emptyRating(),
    };
    this.players.set(key, p);
    return p;
  }

  private player(lp: LogPlayer): PlayerState {
    const bot = lp.steamId === 'BOT';
    const key = bot ? `bot:${lp.userId}` : lp.steamId || `uid:${lp.userId}`;
    let p = this.players.get(key);
    if (!p) {
      p = this.newPlayer(key, lp, bot);
    }
    p.name = lp.name;
    p.userId = lp.userId;
    for (const other of this.players.values()) if (other.key !== key && other.userId === lp.userId) other.connected = false;
    p.connected = true;
    if (lp.team !== 'NONE') p.team = lp.team;
    this.ratingRound?.join(p);
    return p;
  }

  /**
   * The player of a "money change" line. CS2 writes another connection ID there (one higher than in every other
   * line, in `status` and in the radar plugin), so it must never be stored nor used to identify anyone.
   */
  private moneyPlayer(lp: LogPlayer): PlayerState | null {
    if (lp.steamId !== 'BOT') return this.players.get(lp.steamId) ?? null;
    const bots = [...this.players.values()].filter((p) => p.bot && p.connected && p.name === lp.name);
    return bots.length === 1 ? bots[0] : bots.find((p) => p.userId === lp.userId - 1) ?? null;
  }

  private apply(e: LogEvent, at: number): boolean {
    switch (e.type) {
      case 'kill': {
        const a = this.player(e.attacker);
        const v = this.player(e.victim);
        if (this.ratingRound) {
          if (playingSide(a.team) && playingSide(v.team) && a.team !== v.team) {
            const alive = { ct: 0, t: 0 };
            for (const p of this.players.values()) {
              if (p.connected && p.alive && playingSide(p.team)) alive[p.team === 'CT' ? 'ct' : 't']++;
            }
            this.ratingRound.observeGear(a.key, e.weapon);
            this.ratingRound.kill(a.key, v.key, a.team, at, alive, this.bomb.planted, this.players.values());
          } else {
            this.ratingRound.died(v.key);
          }
        }
        v.deaths++;
        v.alive = false;
        v.health = 0;
        // Team kills subtract like in-game.
        const enemy = a.key !== v.key && !(a.team === v.team && a.team !== 'NONE');
        if (a.key !== v.key) a.kills += enemy ? 1 : -1;
        if (e.headshot && a.team !== v.team) a.headshots++;
        if (enemy) {
          a.roundKills++;
          const w = (a.weapons[e.weapon] ??= { kills: 0, headshots: 0 });
          w.kills++;
          if (e.headshot) w.headshots++;
          for (const f of e.flags) if (SPECIAL_FLAGS.includes(f)) a.special[f] = (a.special[f] ?? 0) + 1;
          if (!this.roundHadKill && this.phase === 'live') {
            a.firstKills++;
            v.firstDeaths++;
          }
        }
        this.roundHadKill = true;
        this.respawn(v);
        this.noteClutch();
        this.killFeed.unshift({
          at: this.now(), attacker: a.name, attackerTeam: a.team, victim: v.name, victimTeam: v.team,
          round: this.phase === 'live' || this.phase === 'over'
            ? this.lastClosedFeedRound ?? Math.max(this.feedRoundFloor, this.score.ct + this.score.t + (this.phase === 'live' ? 1 : 0))
            : null,
          weapon: e.weapon, headshot: e.headshot, flags: e.flags,
        });
        this.killFeed.length = Math.min(this.killFeed.length, KILL_FEED_SIZE);
        if (this.pendingFlash?.victim === v.name && this.now() - this.pendingFlash.at <= FLASH_ASSIST_MS) this.markFlashAssist(v.name);
        this.pendingFlash = null;
        return true;
      }
      case 'suicide': {
        const p = this.player(e.player);
        this.ratingRound?.died(p.key);
        p.deaths++;
        p.alive = false;
        p.health = 0;
        this.respawn(p);
        this.noteClutch();
        return true;
      }
      case 'assist': {
        const a = this.player(e.attacker);
        if (e.flash) {
          a.flashAssists++;
          if (!this.markFlashAssist(e.victim.name)) this.pendingFlash = { victim: e.victim.name, at: this.now() };
          if (this.ratingRound) {
            const v = this.player(e.victim);
            if (playingSide(a.team) && playingSide(v.team) && a.team !== v.team) this.ratingRound.flash(a.key, v.key);
          }
        } else a.assists++;
        return true;
      }
      case 'damage': {
        const a = this.player(e.attacker);
        const v = this.player(e.victim);
        // Damage counts only up to the health the victim had (ADR rule).
        const dealt = Math.max(0, Math.min(e.damage, v.health));
        v.health = e.health;
        if (a.team !== v.team) {
          a.damage += dealt;
          if (GRENADE_DAMAGE.test(e.weapon)) a.utilityDamage += dealt;
          if (this.ratingRound && playingSide(a.team) && playingSide(v.team)) {
            this.ratingRound.observeGear(a.key, e.weapon);
            this.ratingRound.hit(a.key, v.key, dealt);
          }
        }
        return true;
      }
      case 'team_switch': {
        const p = this.player(e.player);
        p.team = e.to;
        this.ratingRound?.join(p);
        if (e.from !== e.to) this.joinedLate(p);
        return true;
      }
      case 'entered':
        this.joinedLate(this.player(e.player));
        return true;
      case 'team_name': {
        const side = e.team === 'CT' ? 'ct' : 't';
        if (this.gameTeamNames[side] === e.name) return false;
        this.gameTeamNames[side] = e.name;
        return true;
      }
      case 'disconnected': {
        const p = this.player(e.player);
        p.connected = false;
        return true;
      }
      case 'money': {
        const p = this.moneyPlayer(e.player);
        if (!p) return false;
        p.money = e.money;
        if (e.purchase) this.ratingRound?.observeGear(p.key, e.purchase);
        return true;
      }
      case 'bomb':
        if (e.action === 'planted') {
          this.bomb = { planted: true, site: e.site };
          this.player(e.player).plants++;
        }
        if (e.action === 'defused') {
          this.bomb = { planted: false, site: null };
          this.player(e.player).defuses++;
        }
        return e.action === 'planted' || e.action === 'defused';
      case 'round_start':
        this.roundRunning = true;
        this.lastClosedFeedRound = null;
        for (const p of this.players.values()) {
          p.alive = true;
          p.health = 100;
          p.roundKills = 0;
        }
        this.bomb = { planted: false, site: null };
        this.roundHadKill = false;
        this.clutch = {};
        // The app started mid-match: count it from here.
        if (this.phase === 'idle') {
          this.phase = 'live';
          this.startedAt = this.now();
          this.joinedMidMatch = true;
        }
        if (this.phase === 'live') this.startRatingRound();
        return true;
      case 'round_end':
        return false;
      case 'match_start':
        this.roundRunning = false;
        // Fires when warmup ends and on mp_restartgame: warmup frags do not count.
        if (e.map) this.map = e.map;
        this.resumable = null;
        this.joinedMidMatch = false;
        this.score = { ct: 0, t: 0 };
        this.clearStats();
        this.phase = 'live';
        this.startedAt = this.now();
        this.startRatingRound();
        return true;
      case 'warmup_start':
        this.mapLoads++;
        this.resumable = null;
        this.joinedMidMatch = false;
        this.phase = 'warmup';
        this.ratingRound = null;
        this.startedAt = null;
        return true;
      case 'warmup_end':
        return false;
      case 'team_win':
        this.roundRunning = false;
        // Repeated HTTP batches must not close a round twice. Older results are ignored until a
        // restore explicitly rewinds the score; never infer a restore from a delayed event.
        // App restarted in the middle of a round: its result is the first thing known about this match.
        if (this.phase === 'idle' && this.resumable && e.ct + e.t > 0) {
          this.phase = 'live';
          this.startedAt = this.now();
          this.joinedMidMatch = true;
        }
        if (this.phase !== 'live' || !Number.isInteger(e.ct) || !Number.isInteger(e.t) || e.ct < 0 || e.t < 0) return false;
        if (e.ct + e.t <= (this.rounds.at(-1)?.round ?? 0)) return false;
        this.score = { ct: e.ct, t: e.t };
        this.lastClosedFeedRound = e.ct + e.t;
        this.finishRatingRound(e.team);
        if (this.joinedMidMatch) this.joinMatch(e.ct, e.t);
        this.rounds.push({ round: e.ct + e.t, winner: e.team, reason: roundReasonLabel(e.reason) });
        this.bomb = { planted: false, site: null };
        if (this.phase === 'live') this.closeRound(e.team);
        this.checkpoints.set(e.ct + e.t, { players: structuredClone(this.players), score: { ...this.score } });
        if (this.checkpoints.size > 120) this.checkpoints.delete(this.checkpoints.keys().next().value!);
        return true;
      case 'team_score':
        if (e.team === 'CT') this.score.ct = e.score;
        if (e.team === 'T') this.score.t = e.score;
        return true;
      case 'map':
        this.mapLoads++;
        if (e.map !== this.map) this.reset(e.map);
        return true;
      case 'round_limit': {
        const ok = Number.isInteger(e.value) && e.value >= 1 && e.value <= 99;
        if (!ok) return false;
        if (e.cvar === 'mp_maxrounds') { if (this.maxRounds === e.value) return false; this.maxRounds = e.value; }
        else { if (this.otMaxRounds === e.value) return false; this.otMaxRounds = e.value; }
        return true;
      }
      case 'game_over':
        if (this.phase === 'over') return false;
        this.phase = 'over';
        this.ratingRound = null;
        if (e.ct !== null && e.t !== null) this.score = { ct: e.ct, t: e.t };
        return true;
    }
  }

  /** After a death: the first time a side is down to one player against at least one enemy, that is a clutch. */
  private noteClutch(): void {
    // Right after an app restart not everyone is known yet: one player seen is not one player alive.
    if (this.phase !== 'live' || this.joinedMidMatch) return;
    const alive = (team: Team) => [...this.players.values()].filter((p) => p.team === team && p.connected && p.alive);
    for (const [side, other] of [['CT', 'T'], ['T', 'CT']] as const) {
      if (this.clutch[side]) continue;
      const mine = alive(side);
      const enemies = alive(other).length;
      if (mine.length === 1 && enemies >= 1) this.clutch[side] = { key: mine[0].key, vs: enemies };
    }
  }

  /** Round won by `winner`: rounds played, multi-kills, clutches. */
  private closeRound(winner: Team): void {
    for (const p of this.players.values()) {
      if ((p.team === 'CT' || p.team === 'T') && p.connected) p.rounds++;
      if (p.roundKills > 0) p.multiKills[Math.min(p.roundKills, 5) - 1]++;
      p.roundKills = 0;
    }
    for (const side of ['CT', 'T'] as const) {
      const c = this.clutch[side];
      const p = c && this.players.get(c.key);
      if (!c || !p) continue;
      if (side === winner) {
        p.clutchesWon++;
        p.bestClutch = Math.max(p.bestClutch, c.vs);
      } else {
        p.clutchesLost++;
      }
    }
    this.clutch = {};
  }

  /**
   * CS2 prints a "round_stats" JSON block at each round end (JSON_BEGIN ... JSON_END,
   * one log line per row). It is the authoritative score; collect and apply it.
   */
  private collectJson(line: string): boolean {
    const msg = stripPrefix(line);
    if (this.jsonBuffer === null) {
      if (!msg.startsWith('JSON_BEGIN')) return false;
      this.jsonBuffer = [msg.replace(/^JSON_BEGIN/, '')];
    } else {
      this.jsonBuffer.push(msg);
    }
    if (msg.includes('JSON_END')) {
      const text = this.jsonBuffer.join('\n').replace(/JSON_END.*$/s, '');
      this.jsonBuffer = null;
      this.applyRoundStats(text);
    } else if (this.jsonBuffer.length > 200) {
      this.jsonBuffer = null; // malformed block, give up
    }
    return true;
  }

  private applyRoundStats(text: string): void {
    try {
      const json = JSON.parse(text) as { name?: string; score_ct?: string; score_t?: string; map?: string };
      if (json.name !== 'round_stats') return;
      const ct = Number(json.score_ct);
      const t = Number(json.score_t);
      if (Number.isFinite(ct) && Number.isFinite(t)) {
        // Some logs deliver the scoreboard JSON instead of a Team win notice.
        if (this.phase === 'live' && ct + t === this.score.ct + this.score.t + 1) {
          if (ct === this.score.ct + 1 && t === this.score.t) this.finishRatingRound('CT');
          if (t === this.score.t + 1 && ct === this.score.ct) this.finishRatingRound('T');
        }
        if (this.phase === 'live' && ct + t > this.score.ct + this.score.t) this.lastClosedFeedRound = ct + t;
        this.score = { ct, t };
        this.touch();
      }
      if (json.map && !this.map) this.map = json.map;
    } catch {
      // Unknown format: the per-event score still works.
    }
  }
}
