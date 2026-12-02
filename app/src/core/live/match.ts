import { parseLogLine, roundReasonLabel, stripPrefix, type LogEvent, type LogPlayer, type Team } from './parser.js';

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
}

export interface KillFeedEntry {
  at: number;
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
}

interface PlayerState extends Omit<LivePlayer, 'adr' | 'hsPercent'> {
  key: string;
  /** Health this round, used to cap damage at what the victim actually had. */
  health: number;
}

const KILL_FEED_SIZE = 12;

/** Turns log events into a live scoreboard. Feed it raw log text with ingest(). */
export class MatchState {
  private map: string | null = null;
  private phase: MatchPhase = 'idle';
  private startedAt: number | null = null;
  private score = { ct: 0, t: 0 };
  private players = new Map<string, PlayerState>();
  private killFeed: KillFeedEntry[] = [];
  private rounds: RoundResult[] = [];
  private bomb = { planted: false, site: null as string | null };
  private nextId = 1;
  private version = 0;
  private updatedAt = Date.now();
  private jsonBuffer: string[] | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly now: () => number = Date.now) {}

  /** A new server launch: forget everything. */
  reset(map: string | null = null): void {
    this.map = map;
    this.phase = map ? 'warmup' : 'idle';
    this.startedAt = null;
    this.score = { ct: 0, t: 0 };
    this.players.clear();
    this.clearStats();
    this.touch();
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
      if (event && this.apply(event)) applied++;
    }
    if (applied) this.touch();
    return applied;
  }

  snapshot(): LiveSnapshot {
    const roundsPlayed = Math.max(this.score.ct + this.score.t, 0);
    const players = [...this.players.values()]
      .filter((p) => p.connected || p.kills || p.deaths)
      .map(({ key: _k, health: _h, ...p }) => ({
        ...p,
        adr: roundsPlayed ? Math.round(p.damage / roundsPlayed) : p.damage,
        hsPercent: p.kills ? Math.round((p.headshots / p.kills) * 100) : 0,
      }))
      .sort((a, b) => b.kills - a.kills || b.damage - a.damage || a.deaths - b.deaths);
    const top = players.find((p) => p.kills > 0);
    return {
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
    };
  }

  private touch(): void {
    this.version++;
    this.updatedAt = this.now();
    for (const l of this.listeners) l();
  }

  private clearStats(): void {
    for (const p of this.players.values()) {
      Object.assign(p, { kills: 0, deaths: 0, assists: 0, headshots: 0, damage: 0, alive: true, health: 100 });
    }
    this.killFeed = [];
    this.rounds = [];
    this.bomb = { planted: false, site: null };
  }

  private player(lp: LogPlayer): PlayerState {
    const bot = lp.steamId === 'BOT';
    // Bots have no SteamID; their name is stable while they stay in the server.
    const key = bot ? `bot:${lp.name}` : lp.steamId || `uid:${lp.userId}`;
    let p = this.players.get(key);
    if (!p) {
      p = {
        key, id: this.nextId++, name: lp.name, team: lp.team, bot, kills: 0, deaths: 0, assists: 0, headshots: 0,
        damage: 0, money: null, alive: true, connected: true, health: 100,
      };
      this.players.set(key, p);
    }
    p.name = lp.name;
    p.connected = true;
    if (lp.team !== 'NONE') p.team = lp.team;
    return p;
  }

  private apply(e: LogEvent): boolean {
    switch (e.type) {
      case 'kill': {
        const a = this.player(e.attacker);
        const v = this.player(e.victim);
        v.deaths++;
        v.alive = false;
        v.health = 0;
        // Team kills subtract like in-game.
        if (a.key !== v.key) a.kills += a.team === v.team && a.team !== 'NONE' ? -1 : 1;
        if (e.headshot && a.team !== v.team) a.headshots++;
        this.killFeed.unshift({
          at: this.now(), attacker: a.name, attackerTeam: a.team, victim: v.name, victimTeam: v.team,
          weapon: e.weapon, headshot: e.headshot, flags: e.flags,
        });
        this.killFeed.length = Math.min(this.killFeed.length, KILL_FEED_SIZE);
        return true;
      }
      case 'suicide': {
        const p = this.player(e.player);
        p.deaths++;
        p.alive = false;
        p.health = 0;
        return true;
      }
      case 'assist': {
        if (!e.flash) this.player(e.attacker).assists++;
        return true;
      }
      case 'damage': {
        const a = this.player(e.attacker);
        const v = this.player(e.victim);
        // Damage counts only up to the health the victim had (ADR rule).
        const dealt = Math.max(0, Math.min(e.damage, v.health));
        v.health = e.health;
        if (a.team !== v.team) a.damage += dealt;
        return true;
      }
      case 'team_switch': {
        const p = this.player(e.player);
        p.team = e.to;
        return true;
      }
      case 'entered':
        this.player(e.player);
        return true;
      case 'disconnected': {
        const p = this.player(e.player);
        p.connected = false;
        return true;
      }
      case 'money':
        this.player(e.player).money = e.money;
        return true;
      case 'bomb':
        if (e.action === 'planted') this.bomb = { planted: true, site: e.site };
        if (e.action === 'defused') this.bomb = { planted: false, site: null };
        return e.action === 'planted' || e.action === 'defused';
      case 'round_start':
        for (const p of this.players.values()) {
          p.alive = true;
          p.health = 100;
        }
        this.bomb = { planted: false, site: null };
        // The app started mid-match: count it from here.
        if (this.phase === 'idle') {
          this.phase = 'live';
          this.startedAt = this.now();
        }
        return true;
      case 'round_end':
        return false;
      case 'match_start':
        // Fires when warmup ends and on mp_restartgame: warmup frags do not count.
        if (e.map) this.map = e.map;
        this.score = { ct: 0, t: 0 };
        this.clearStats();
        this.phase = 'live';
        this.startedAt = this.now();
        return true;
      case 'warmup_start':
        this.phase = 'warmup';
        this.startedAt = null;
        return true;
      case 'warmup_end':
        return false;
      case 'team_win':
        this.score = { ct: e.ct, t: e.t };
        this.rounds.push({ round: e.ct + e.t, winner: e.team, reason: roundReasonLabel(e.reason) });
        this.bomb = { planted: false, site: null };
        return true;
      case 'team_score':
        if (e.team === 'CT') this.score.ct = e.score;
        if (e.team === 'T') this.score.t = e.score;
        return true;
      case 'map':
        if (e.map !== this.map) this.reset(e.map);
        return true;
      case 'game_over':
        this.phase = 'over';
        if (e.ct !== null && e.t !== null) this.score = { ct: e.ct, t: e.t };
        return true;
    }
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
        this.score = { ct, t };
        this.touch();
      }
      if (json.map && !this.map) this.map = json.map;
    } catch {
      // Unknown format: the per-event score still works.
    }
  }
}
