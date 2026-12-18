/**
 * Parser for the CS2 server log (what `logaddress_add_http` POSTs, one event per line).
 * CS2 HTTP lines look like:  11/30/2026 - 20:15:01.123 - "Name<2><[U:1:123]><CT>" [..] killed ...
 * Old file logs look like:  L 11/30/2026 - 20:15:01: "Name<2><...>" ...
 */

export type Team = 'CT' | 'T' | 'SPEC' | 'NONE';

export interface LogPlayer {
  name: string;
  userId: number;
  /** "[U:1:123]" for humans, "BOT" for bots. */
  steamId: string;
  team: Team;
}

export type LogEvent =
  | { type: 'kill'; attacker: LogPlayer; victim: LogPlayer; weapon: string; headshot: boolean; flags: string[] }
  | { type: 'suicide'; player: LogPlayer; weapon: string }
  | { type: 'assist'; attacker: LogPlayer; victim: LogPlayer; flash: boolean }
  | { type: 'damage'; attacker: LogPlayer; victim: LogPlayer; weapon: string; damage: number; health: number; hitgroup: string }
  | { type: 'team_switch'; player: LogPlayer; from: Team; to: Team }
  | { type: 'entered'; player: LogPlayer }
  | { type: 'disconnected'; player: LogPlayer }
  | { type: 'money'; player: LogPlayer; money: number; purchase?: string }
  | { type: 'bomb'; player: LogPlayer; action: 'planted' | 'defused' | 'dropped' | 'got'; site: string | null }
  /** "MatchStatus: Team playing": mp_teamname_1 / mp_teamname_2 on the side each team plays now. Null = unset. */
  | { type: 'team_name'; team: 'CT' | 'T'; name: string | null }
  | { type: 'round_start' }
  | { type: 'round_end' }
  | { type: 'match_start'; map: string | null }
  | { type: 'warmup_start' }
  | { type: 'warmup_end' }
  | { type: 'team_win'; team: Team; reason: string; ct: number; t: number }
  | { type: 'team_score'; team: Team; score: number }
  | { type: 'map'; map: string }
  | { type: 'game_over'; map: string; ct: number | null; t: number | null }
  | { type: 'round_limit'; cvar: 'mp_maxrounds' | 'mp_overtime_maxrounds'; value: number };

const PREFIX = /^(?:L\s+)?\d{2}\/\d{2}\/\d{4}\s+-\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?(?::\s*|\s+-\s+)/;
// The team part is missing on some lines (e.g. "Bot<6><BOT>" switched from team ...).
const P = '"(.+?)<(\\d+)><([^>]*)>(?:<([^>]*)>)?"';
const POS = '(?:\\s*\\[[^\\]]*\\])?';

const RE = {
  kill: new RegExp(`^${P}${POS} killed ${P}${POS} with "([^"]+)"(.*)$`),
  suicide: new RegExp(`^${P}${POS} committed suicide with "([^"]*)"`),
  assist: new RegExp(`^${P} (flash-)?assisted killing ${P}`),
  damage: new RegExp(`^${P}${POS} attacked ${P}${POS} with "([^"]*)" \\(damage "(\\d+)"\\).*?\\(health "(\\d+)"\\).*?(?:\\(hitgroup "([^"]*)"\\))?\\s*$`),
  teamSwitch: new RegExp(`^${P} switched from team <([^>]*)> to <([^>]*)>`),
  entered: new RegExp(`^${P} entered the game`),
  disconnected: new RegExp(`^${P} disconnected`),
  money: new RegExp(`^${P} money change \\d+[-+]\\d+ = \\$(\\d+)`),
  bomb: new RegExp(`^${P} triggered "(Planted_The_Bomb|Defused_The_Bomb|Dropped_The_Bomb|Got_The_Bomb)"(?: at bombsite (\\w+))?`),
  world: /^World triggered "(\w+)"(?: on "([^"]+)")?/,
  teamWin: /^Team "(CT|TERRORIST)" triggered "(\w+)" \(CT "(\d+)"\) \(T "(\d+)"\)/,
  teamScore: /^Team "(CT|TERRORIST)" scored "(\d+)"/,
  map: /^(?:Loading|Started) map "([^"]+)"/,
  gameOver: /^Game Over: \S+ \S+ (\S+) score (\d+):(\d+)/,
  teamName: /^MatchStatus: Team (?:playing "(CT|TERRORIST)": (.+)|"(CT|TERRORIST)" is unset)/,
  roundLimit: /^server_cvar: "(mp_maxrounds|mp_overtime_maxrounds)" "(\d+)"/,
};

export function toTeam(raw: string | undefined): Team {
  const t = (raw ?? '').trim().toUpperCase();
  if (t === 'CT') return 'CT';
  if (t === 'TERRORIST' || t === 'T') return 'T';
  if (t === 'SPECTATOR') return 'SPEC';
  return 'NONE';
}

function player(m: RegExpMatchArray, i: number): LogPlayer {
  return { name: m[i], userId: Number(m[i + 1]), steamId: m[i + 2], team: toTeam(m[i + 3]) };
}

/** Removes the timestamp prefix. Returns the bare message. */
export function stripPrefix(line: string): string {
  return line.replace(PREFIX, '').trim();
}

/** Use the log timestamp, not the arrival time of the HTTP batch, for trade windows. */
export function logTimestamp(line: string): number | null {
  const m = /^(?:L\s+)?(\d{2})\/(\d{2})\/(\d{4})\s+-\s+(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?/.exec(line);
  if (!m) return null;
  return Date.UTC(+m[3], +m[1] - 1, +m[2], +m[4], +m[5], +m[6], +(m[7] ?? '').padEnd(3, '0'));
}

export function parseLogLine(line: string): LogEvent | null {
  const msg = stripPrefix(line);
  let m: RegExpMatchArray | null;

  if ((m = msg.match(RE.kill))) {
    // CS2 puts every flag in one pair of brackets: (headshot penetrated).
    const flags = [...m[10].matchAll(/\(([\w\s]+)\)/g)].flatMap((f) => f[1].trim().split(/\s+/));
    return { type: 'kill', attacker: player(m, 1), victim: player(m, 5), weapon: m[9], headshot: flags.includes('headshot'), flags };
  }
  if ((m = msg.match(RE.damage))) {
    return { type: 'damage', attacker: player(m, 1), victim: player(m, 5), weapon: m[9], damage: Number(m[10]), health: Number(m[11]), hitgroup: m[12] ?? '' };
  }
  if ((m = msg.match(RE.assist))) return { type: 'assist', attacker: player(m, 1), victim: player(m, 6), flash: Boolean(m[5]) };
  if ((m = msg.match(RE.suicide))) return { type: 'suicide', player: player(m, 1), weapon: m[5] };
  if ((m = msg.match(RE.teamSwitch))) return { type: 'team_switch', player: player(m, 1), from: toTeam(m[5]), to: toTeam(m[6]) };
  if ((m = msg.match(RE.money))) {
    const purchase = /\(purchase:\s*"?([a-z0-9_]+)"?\)/i.exec(msg.slice(m[0].length))?.[1];
    return { type: 'money', player: player(m, 1), money: Number(m[5]), purchase };
  }
  if ((m = msg.match(RE.bomb))) {
    const action = ({ Planted_The_Bomb: 'planted', Defused_The_Bomb: 'defused', Dropped_The_Bomb: 'dropped', Got_The_Bomb: 'got' } as const)[m[5] as 'Planted_The_Bomb'];
    return { type: 'bomb', player: player(m, 1), action, site: m[6] ?? null };
  }
  if ((m = msg.match(RE.entered))) return { type: 'entered', player: player(m, 1) };
  if ((m = msg.match(RE.disconnected))) return { type: 'disconnected', player: player(m, 1) };
  if ((m = msg.match(RE.world))) {
    switch (m[1]) {
      case 'Round_Start': return { type: 'round_start' };
      case 'Round_End': return { type: 'round_end' };
      case 'Match_Start': return { type: 'match_start', map: m[2] ?? null };
      case 'Warmup_Start': return { type: 'warmup_start' };
      case 'Warmup_End': return { type: 'warmup_end' };
      default: return null;
    }
  }
  if ((m = msg.match(RE.teamWin))) return { type: 'team_win', team: toTeam(m[1]), reason: m[2], ct: Number(m[3]), t: Number(m[4]) };
  if ((m = msg.match(RE.teamName))) return { type: 'team_name', team: (m[1] ?? m[3]) === 'CT' ? 'CT' : 'T', name: m[2]?.trim() || null };
  if ((m = msg.match(RE.teamScore))) return { type: 'team_score', team: toTeam(m[1]), score: Number(m[2]) };
  if ((m = msg.match(RE.map))) return { type: 'map', map: m[1] };
  if ((m = msg.match(RE.gameOver))) return { type: 'game_over', map: m[1], ct: Number(m[2]), t: Number(m[3]) };
  if ((m = msg.match(RE.roundLimit))) return { type: 'round_limit', cvar: m[1] as 'mp_maxrounds' | 'mp_overtime_maxrounds', value: Number(m[2]) };
  return null;
}

/** Round end reasons from "Team X triggered <reason>" to short labels. */
export function roundReasonLabel(reason: string): string {
  const map: Record<string, string> = {
    SFUI_Notice_Target_Bombed: 'bomb exploded',
    SFUI_Notice_Bomb_Defused: 'bomb defused',
    SFUI_Notice_CTs_Win: 'elimination',
    SFUI_Notice_Terrorists_Win: 'elimination',
    SFUI_Notice_Target_Saved: 'time ran out',
    SFUI_Notice_Hostages_Rescued: 'hostages rescued',
    SFUI_Notice_Hostages_Not_Rescued: 'hostages not rescued',
  };
  return map[reason] ?? reason.replace(/^SFUI_Notice_/, '').replace(/_/g, ' ').toLowerCase();
}
