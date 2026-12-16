/**
 * Match rules the host may change while the server runs (console: mp_maxrounds, overtime...). CS2 resets every
 * cvar on changelevel and re-runs server.cfg + the game mode cfg, so the app carries these to the next map.
 * Only match rules: practice cvars (sv_cheats, sv_infinite_ammo...) must not leak into the next match.
 */
export const MATCH_RULE_CVARS = [
  'mp_maxrounds', 'mp_halftime', 'mp_match_can_clinch',
  'mp_overtime_enable', 'mp_overtime_maxrounds', 'mp_overtime_startmoney', 'mp_overtime_limit',
  'mp_freezetime', 'mp_roundtime', 'mp_roundtime_defuse', 'mp_buytime',
  'mp_friendlyfire', 'mp_autoteambalance', 'mp_limitteams',
] as const;

/** "mp_overtime_enable = true" lines of an RCON answer → the match rules found (numbers and booleans only). */
export function parseMatchRules(out: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*"?([a-z0-9_]+)"?\s*=\s*"?(true|false|-?\d+(?:\.\d+)?)"?\s*(?:\(|$)/i);
    if (m && (MATCH_RULE_CVARS as readonly string[]).includes(m[1])) found[m[1]] = m[2];
  }
  return found;
}

/** Commands that set the rules again ('' when there are none), ready to prefix another command. */
export function matchRulesCommand(rules: Record<string, string>): string {
  return Object.entries(rules).map(([k, v]) => `${k} ${v}; `).join('');
}
