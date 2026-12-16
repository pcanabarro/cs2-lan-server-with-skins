import { GAME_MODES, type GameMode } from '../core/launcher.js';
import type { MatchState } from '../core/live/match.js';
import { findDedicatedServers } from '../core/processes.js';
import { parseStatusMap, parseStatusRoster, sendRcon } from '../core/rcon.js';
import { activeServerPassword, type SettingsStore } from '../core/settings.js';
import { serverPaths } from '../core/paths.js';
import { queryA2S } from '../core/a2s.js';

export const GAME_PORT = 27015;

/** What the public join page may show. No SteamIDs, no IPs of players, no passwords. */
export interface PublicServerInfo {
  state?: 'offline' | 'starting' | 'loading' | 'ready' | 'warmup' | 'live' | 'over';
  ready?: boolean;
  a2sAvailable?: boolean;
  rconAvailable?: boolean;
  online: boolean;
  hostname: string;
  map: string | null;
  mode: string;
  network: 'lan' | 'internet';
  port: number;
  players: number;
  bots: number;
  /** Internet mode with a server password: the page tells visitors to ask the host for it. */
  passwordRequired?: boolean;
  /** Player names currently connected (humans only). */
  names: string[];
}

/**
 * Server status for the join page. Cached for a few seconds: every phone on the LAN polls it,
 * and each fresh read costs an RCON round-trip.
 */
export function createServerInfoProvider(settings: SettingsStore, match?: MatchState, ttlMs = 4000) {
  let cache: { at: number; value: Promise<PublicServerInfo>; pending: boolean; key: string } | null = null;
  let firstSeenAt = 0;

  const read = async (): Promise<PublicServerInfo> => {
    const s = await settings.load();
    const base: PublicServerInfo = {
      online: false,
      state: 'offline', ready: false, a2sAvailable: false, rconAvailable: false,
      hostname: s.hostname,
      map: null,
      mode: GAME_MODES[(match?.snapshot().mode ?? s.mode) as GameMode]?.label ?? s.mode,
      network: s.network,
      port: GAME_PORT,
      players: 0,
      bots: 0,
      names: [],
      passwordRequired: activeServerPassword(s) !== '',
    };
    const running = (await findDedicatedServers(serverPaths(s.serverDir))).length > 0;
    if (!running) { firstSeenAt = 0; return base; }
    firstSeenAt ||= Date.now();
    base.online = true;
    base.state = Date.now() - firstSeenAt < 5000 ? 'starting' : 'loading';
    const a2s = await queryA2S().catch(() => null);
    if (a2s) {
      base.a2sAvailable = true; base.map = a2s.map;
      base.players = Math.max(0, a2s.players - a2s.bots); base.bots = a2s.bots;
    }
    try {
      const status = await sendRcon('status', { password: s.rconPassword, timeoutMs: 2000 });
      base.rconAvailable = true;
      const players = parseStatusRoster(status);
      match?.syncPresent(players);
      base.map = parseStatusMap(status) ?? base.map;
      base.bots = players.filter((p) => p.bot).length;
      base.names = players.filter((p) => !p.bot).map((p) => p.name).slice(0, 32);
      base.players = base.names.length;
    } catch {
      // Map still loading (RCON not up yet): report online with what we know.
    }
    base.ready = !!base.map && !!(base.a2sAvailable || base.rconAvailable);
    if (base.ready) {
      const phase = match?.snapshot().phase;
      base.state = phase && phase !== 'idle' ? phase : 'ready';
    }
    return base;
  };

  return async (): Promise<PublicServerInfo> => {
    const key = (await settings.load()).serverDir;
    if (!cache || cache.key !== key || (!cache.pending && Date.now() - cache.at > ttlMs)) {
      const value = read();
      cache = { at: Date.now(), value, pending: true, key };
      value.then(() => { if (cache?.value === value) { cache.pending = false; cache.at = Date.now(); } }, () => { if (cache?.value === value) cache = null; });
    }
    return cache.value;
  };
}
