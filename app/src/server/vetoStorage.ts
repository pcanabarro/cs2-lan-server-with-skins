import type { SavedVeto } from './live.js';
import { parseSetup, cleanTeamName, seriesLength } from '../core/veto.js';

export function validSavedVeto(v: SavedVeto): boolean {
  const s = v?.state;
  if (!s || !/^[a-f0-9]{12}$/.test(s.id) || typeof parseSetup(s) === 'string' || !Array.isArray(s.teams) || s.teams.length !== 2) return false;
  if (!Array.isArray(s.pool) || s.pool.length > 12 || s.pool.some((m) => typeof m !== 'string' || !/^[a-z0-9_]{2,40}$/.test(m)) || new Set(s.pool).size !== s.pool.length) return false;
  if (s.teams.some((name) => typeof name !== 'string' || cleanTeamName(name, '') !== name)) return false;
  if (!Array.isArray(s.series) || s.series.length > seriesLength(s.format, s.pool.length) || !Array.isArray(s.steps) || s.steps.length > 50 || !['running', 'done'].includes(s.status)) return false;
  if (!Number.isInteger(s.version) || s.version < 1 || !Number.isFinite(s.createdAt)) return false;
  return s.steps.every((step) => step && (step.team === 0 || step.team === 1) && ['ban', 'pick', 'side'].includes(step.action) && typeof step.done === 'boolean') &&
    s.series.every((m) => m && s.pool.includes(m.map) && (m.startsCt === null || m.startsCt === 0 || m.startsCt === 1) &&
      (!m.result || ((m.result.winner === null || m.result.winner === 0 || m.result.winner === 1) && Array.isArray(m.result.score) && m.result.score.length === 2 && m.result.score.every((n) => Number.isInteger(n) && n >= 0) && Number.isFinite(m.result.at))));
}
