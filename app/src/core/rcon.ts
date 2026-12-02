import { Rcon, RconError } from 'rcon-client';

export interface RconTarget {
  password: string;
  port?: number;
  hosts?: string[];
  timeoutMs?: number;
}

export class RconCommandError extends Error {
  constructor(message: string, readonly authFailed: boolean) {
    super(message);
  }
}

/** Send one command, trying each host in order (the server listens on 0.0.0.0 by default). */
export async function sendRcon(command: string, target: RconTarget): Promise<string> {
  const { password, port = 27015, hosts = ['127.0.0.1'], timeoutMs = 4000 } = target;
  let lastError: unknown;
  for (const host of hosts) {
    const rcon = new Rcon({ host, port, password, timeout: timeoutMs, connectTimeout: timeoutMs, reconnect: false });
    try {
      return await rcon.send(command);
    } catch (err) {
      lastError = err;
      if (err instanceof RconError && err.code === 'AUTH_FAILED') {
        throw new RconCommandError('Wrong RCON password. Restart the server so it picks up the password from the app settings.', true);
      }
    } finally {
      await rcon.end().catch(() => undefined);
    }
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new RconCommandError(`RCON failed (${reason}). Is the server running and the map fully loaded?`, false);
}

export interface StatusPlayer {
  name: string;
  ping: string;
  time: string;
  bot: boolean;
}

/** Parse the players block of the CS2 `status` command. */
export function parseStatusPlayers(status: string): StatusPlayer[] {
  const players: StatusPlayer[] = [];
  let inPlayers = false;
  for (const line of status.split(/\r?\n/)) {
    if (line.includes('---------players--------')) {
      inPlayers = true;
      continue;
    }
    if (!inPlayers) continue;
    if (line.includes('#end') || line.includes('---------')) break;
    const m = line.match(/^\s*\d+\s+(\S+)\s+(\S+)\s+\S+\s+\S+\s+\S+\s+(?:\S+\s+)?'(.+)'\s*$/);
    // SourceTV / GOTV is the demo recorder, listed as a bot: not a player.
    if (m && !(m[1] === 'BOT' && /^(SourceTV|GOTV)$/i.test(m[3]))) players.push({ time: m[1], ping: m[2], name: m[3], bot: m[1] === 'BOT' });
  }
  return players;
}

/** Current map from `status` (CS2: "loaded spawngroup( 1) : SV: [1: de_dust2 | main lump | mapload]"). */
export function parseStatusMap(status: string): string | null {
  const m = status.match(/\[\d+:\s*([a-z0-9_]+)\s*\|\s*main lump/i) ?? status.match(/^\s*map\s*:\s*(\S+)/im);
  return m ? m[1] : null;
}
