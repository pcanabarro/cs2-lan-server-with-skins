import { GAME_MODES, type GameMode } from '../core/launcher.js';
import type { MatchState } from '../core/live/match.js';
import { findDedicatedServers } from '../core/processes.js';
import { parseStatusMap, parseStatusPlayers, sendRcon } from '../core/rcon.js';
import type { SettingsStore } from '../core/settings.js';

export const GAME_PORT = 27015;

/** What the public join page may show. No SteamIDs, no IPs of players, no passwords. */
export interface PublicServerInfo {
  online: boolean;
  hostname: string;
  map: string | null;
  mode: string;
  network: 'lan' | 'internet';
  port: number;
  players: number;
  bots: number;
  /** Player names currently connected (humans only). */
  names: string[];
}

/**
 * Server status for the join page. Cached for a few seconds: every phone on the LAN polls it,
 * and each fresh read costs an RCON round-trip.
 */
export function createServerInfoProvider(settings: SettingsStore, match?: MatchState, ttlMs = 4000) {
  let cache: { at: number; value: Promise<PublicServerInfo> } | null = null;

  const read = async (): Promise<PublicServerInfo> => {
    const s = await settings.load();
    const base: PublicServerInfo = {
      online: false,
      hostname: s.hostname,
      map: null,
      mode: GAME_MODES[s.mode as GameMode]?.label ?? s.mode,
      network: s.network,
      port: GAME_PORT,
      players: 0,
      bots: 0,
      names: [],
    };
    const running = (await findDedicatedServers().catch(() => [])).length > 0;
    if (!running) return base;
    base.online = true;
    base.map = match?.snapshot().map ?? s.map;
    try {
      const status = await sendRcon('status', { password: s.rconPassword, timeoutMs: 2000 });
      const players = parseStatusPlayers(status);
      match?.syncPresent(players.map((p) => p.name));
      base.map = parseStatusMap(status) ?? base.map;
      base.bots = players.filter((p) => p.bot).length;
      base.names = players.filter((p) => !p.bot).map((p) => p.name).slice(0, 32);
      base.players = base.names.length;
    } catch {
      // Map still loading (RCON not up yet): report online with what we know.
    }
    return base;
  };

  return (): Promise<PublicServerInfo> => {
    if (!cache || Date.now() - cache.at > ttlMs) cache = { at: Date.now(), value: read() };
    return cache.value;
  };
}
