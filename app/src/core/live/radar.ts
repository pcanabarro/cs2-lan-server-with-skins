/**
 * Live radar: player positions sent by the PixelLanRadar plugin (CounterStrikeSharp) a few times per second,
 * and the calibration that turns game coordinates into pixels on the map's radar image.
 *
 * The plugin only sends connection IDs (userId), never SteamIDs: the app joins them with the names it already
 * knows from the log. Nothing here is public until the host turns the radar on (Settings.publicShowRadar).
 */

export type RadarTeam = 'CT' | 'T';

/** What the plugin POSTs to /radar/<token> (version 1). Short keys keep the 4 Hz frames small. */
export interface RadarPayload {
  v: 1;
  map: string;
  players: { u: number; tm: number; a: boolean; x: number; y: number; z: number; yaw: number }[];
  /** C4: 'carried' (u = carrier), 'dropped' or 'planted'. Null when there is no C4 on the map. */
  bomb: { s: 'carried' | 'dropped' | 'planted'; u?: number; x: number; y: number; z: number } | null;
}

export interface RadarPlayer {
  /** Public player id (LivePlayer.id), so the page can match the dot with the scoreboard row. */
  id: number;
  name: string;
  team: RadarTeam;
  alive: boolean;
  x: number;
  y: number;
  z: number;
  /** Where the player looks, degrees (0 = +x, counter-clockwise, like the game). */
  yaw: number;
}

export interface RadarFrame {
  at: number;
  map: string;
  players: RadarPlayer[];
  bomb: { state: 'carried' | 'dropped' | 'planted'; x: number; y: number; z: number; carrier: number | null } | null;
}

const MAX_PLAYERS = 64;
const COORD = 65_536;
const MAP_NAME = /^[a-z0-9_]{1,64}$/;

const finite = (v: unknown, limit: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit;
const round1 = (v: number) => Math.round(v * 10) / 10;

/** Strict validation of the plugin's JSON (it comes from the local server, still treated as untrusted). */
export function parseRadarPayload(body: unknown): RadarPayload | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.v !== 1 || typeof b.map !== 'string' || !MAP_NAME.test(b.map.toLowerCase())) return null;
  if (!Array.isArray(b.players) || b.players.length > MAX_PLAYERS) return null;
  const players: RadarPayload['players'] = [];
  for (const raw of b.players) {
    const p = raw as Record<string, unknown>;
    if (!p || typeof p !== 'object') return null;
    if (!Number.isInteger(p.u) || (p.u as number) < 0 || (p.u as number) > 65_535) return null;
    if (p.tm !== 2 && p.tm !== 3) continue; // spectators / unassigned never show on the radar
    if (typeof p.a !== 'boolean' || !finite(p.x, COORD) || !finite(p.y, COORD) || !finite(p.z, COORD) || !finite(p.yaw, 720)) return null;
    players.push({ u: p.u as number, tm: p.tm, a: p.a, x: p.x, y: p.y, z: p.z, yaw: p.yaw });
  }
  let bomb: RadarPayload['bomb'] = null;
  if (b.bomb !== null && b.bomb !== undefined) {
    const c = b.bomb as Record<string, unknown>;
    if (typeof c !== 'object' || !['carried', 'dropped', 'planted'].includes(c.s as string)) return null;
    if (!finite(c.x, COORD) || !finite(c.y, COORD) || !finite(c.z, COORD)) return null;
    if (c.u !== undefined && (!Number.isInteger(c.u) || (c.u as number) < 0 || (c.u as number) > 65_535)) return null;
    bomb = { s: c.s as 'carried' | 'dropped' | 'planted', x: c.x, y: c.y, z: c.z, ...(c.u !== undefined ? { u: c.u as number } : {}) };
  }
  return { v: 1, map: b.map.toLowerCase(), players, bomb };
}

/** Public id, name and side for a connection ID (from the log). Null = not in the match: dropped from the frame. */
export type RadarResolver = (userId: number) => { id: number; name: string } | null;

/** Turns a validated payload into the public frame. Yaw is normalized to [0, 360). */
export function buildRadarFrame(p: RadarPayload, resolve: RadarResolver, at: number): RadarFrame {
  const players: RadarPlayer[] = [];
  const ids = new Map<number, number>();
  for (const raw of p.players) {
    const who = resolve(raw.u);
    if (!who) continue;
    ids.set(raw.u, who.id);
    players.push({
      id: who.id, name: who.name, team: raw.tm === 3 ? 'CT' : 'T', alive: raw.a,
      x: round1(raw.x), y: round1(raw.y), z: round1(raw.z), yaw: Math.round((((raw.yaw % 360) + 360) % 360) * 10) / 10,
    });
  }
  const bomb = p.bomb ? { state: p.bomb.s, x: round1(p.bomb.x), y: round1(p.bomb.y), z: round1(p.bomb.z), carrier: p.bomb.u !== undefined ? ids.get(p.bomb.u) ?? null : null } : null;
  return { at, map: p.map, players, bomb };
}

/**
 * Latest frame plus a bounded history for the event mode's spectator delay (same bounds as PublicMatchView:
 * 305 s, at most 4 frames per second kept).
 */
export class RadarFeed {
  private frames: RadarFrame[] = [];
  private readonly listeners = new Set<() => void>();
  constructor(private readonly now: () => number = Date.now, private readonly staleMs = 3000) {}

  push(frame: RadarFrame): void {
    const last = this.frames.at(-1);
    if (last && frame.at - last.at < 200) this.frames[this.frames.length - 1] = frame;
    else this.frames.push(frame);
    const cutoff = frame.at - 305_000;
    while (this.frames.length && (this.frames[0].at < cutoff || this.frames.length > 1600)) this.frames.shift();
    for (const fn of this.listeners) fn();
  }

  clear(): void {
    this.frames = [];
    for (const fn of this.listeners) fn();
  }

  /** The frame to show now, `delaySeconds` in the past. Null when the plugin went quiet (server off, map change). */
  read(delaySeconds = 0): RadarFrame | null {
    const target = this.now() - delaySeconds * 1000;
    const frame = this.frames.findLast((f) => f.at <= target);
    if (!frame || target - frame.at > this.staleMs) return null;
    return frame;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

// ---------- map calibration (resource/overviews/<map>.txt) ----------

export interface RadarLevel {
  /** "default" (main image) or the section name, e.g. "lower". */
  name: string;
  /** Players with altitudeMin <= z < altitudeMax are on this level. */
  altitudeMin: number;
  altitudeMax: number;
}

export interface RadarCalibration {
  posX: number;
  posY: number;
  scale: number;
  levels: RadarLevel[];
}

type KvValue = string | KvObject;
interface KvObject { [key: string]: KvValue }

/** Minimal Valve KeyValues reader: quoted or bare tokens, nested braces, // comments. Keys are lower-cased. */
export function parseKeyValues(text: string): KvObject {
  const tokens: string[] = [];
  const re = /\/\/[^\n]*|"((?:[^"\\]|\\.)*)"|([{}])|([^\s"{}]+)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[0].startsWith('//')) continue;
    tokens.push(m[1] !== undefined ? m[1] : m[0]);
  }
  let i = 0;
  const readObject = (): KvObject => {
    const out: KvObject = {};
    while (i < tokens.length) {
      const key = tokens[i++];
      if (key === '}') return out;
      const next = tokens[i++];
      if (next === undefined) break;
      out[key.toLowerCase()] = next === '{' ? readObject() : next;
    }
    return out;
  };
  return readObject();
}

/** Calibration from an overview file. Null when it has no usable pos_x / pos_y / scale. */
export function parseOverview(text: string): RadarCalibration | null {
  const root = parseKeyValues(text);
  const body = Object.values(root).find((v): v is KvObject => typeof v === 'object');
  if (!body) return null;
  const num = (v: KvValue | undefined) => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const posX = num(body.pos_x);
  const posY = num(body.pos_y);
  const scale = num(body.scale);
  if (posX === null || posY === null || scale === null || scale <= 0) return null;
  const levels: RadarLevel[] = [];
  const sections = body.verticalsections;
  if (sections && typeof sections === 'object') {
    for (const [name, value] of Object.entries(sections)) {
      if (typeof value !== 'object') continue;
      const min = num(value.altitudemin);
      const max = num(value.altitudemax);
      if (min === null || max === null || !/^[a-z0-9_]{1,32}$/.test(name)) continue;
      levels.push({ name, altitudeMin: min, altitudeMax: max });
    }
  }
  if (!levels.some((l) => l.name === 'default')) levels.unshift({ name: 'default', altitudeMin: -Infinity, altitudeMax: Infinity });
  return { posX, posY, scale, levels };
}

/** Radar images are 1024×1024: game units → image pixels (y grows downwards on the image). */
export const RADAR_IMAGE_SIZE = 1024;

export function worldToRadar(cal: Pick<RadarCalibration, 'posX' | 'posY' | 'scale'>, x: number, y: number): { px: number; py: number } {
  return { px: (x - cal.posX) / cal.scale, py: (cal.posY - y) / cal.scale };
}

/** The level a height belongs to: the first non-default section containing z, else "default". */
export function levelFor(cal: Pick<RadarCalibration, 'levels'>, z: number): string {
  const hit = cal.levels.find((l) => l.name !== 'default' && z >= l.altitudeMin && z < l.altitudeMax);
  return hit?.name ?? 'default';
}
