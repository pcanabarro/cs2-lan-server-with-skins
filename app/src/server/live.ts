import crypto from 'node:crypto';
import os from 'node:os';
import { createServer, type Server } from 'node:http';
import express, { type Express, type Request, type Response } from 'express';
import { BoundedCache } from '../core/boundedCache.js';
import { MatchState } from '../core/live/match.js';
import { isMatchId, type PublicDemo } from '../core/matches.js';
import { isPrivateIpv4 } from '../core/publicIp.js';
import {
  applyVetoAction, cleanTeamName, createVeto, currentStep, parseSetup, recordMapResult, remainingMaps, seriesProgress, setKnifeSide, setMapResult, sideAtRound,
  type Side, type TeamIndex, type VetoAction, type VetoState,
} from '../core/veto.js';
import { PublicMatchView } from '../core/live/publicView.js';
import { buildRadarFrame, parseRadarPayload, RadarFeed, type RadarFrame } from '../core/live/radar.js';
import { parseStatsFilter, type StatsFilter } from '../core/stats.js';
import { isTrustedHostRequest, markAdminRequest } from './security.js';
import { validSavedVeto } from './vetoStorage.js';

/** What is kept on disk so a veto (and its series results) survives an app restart. Older files carry
 *  captain tokens too (vetoes used to run on the friends' page): ignored. */
export interface SavedVeto {
  state: VetoState;
}
import type { PublicServerInfo } from './serverInfo.js';

/** Port 80 so friends just type http://<pc>.local; FALLBACK_LIVE_PORT when 80 is taken (IIS, Skype, ...). */
export const DEFAULT_LIVE_PORT = 80;
export const FALLBACK_LIVE_PORT = 3001;
const SKINS_SITE_URL = 'https://skin.pcanabarro.com/';

export interface LiveServerOptions {
  publicPolicy?: () => { eventMode: boolean; spectatorDelaySeconds: number; showHealthMoney?: boolean; showRadar?: boolean; language?: string };
  /** Calibration + image names of a map's radar (extracted from the CS2 server files). Null = not available. */
  radarMap?: (map: string) => Promise<unknown | null>;
  /** Absolute path of a radar image written by the extraction, or null. */
  radarImage?: (file: string) => Promise<string | null>;
  /** Secret path segment for the log endpoint, so nobody on the LAN can inject fake kills. */
  token: string;
  /** Folder with the scoreboard page only (ui/live), never the control panel. */
  liveUiDir: string;
  match?: MatchState;
  /** Status of the CS2 server for the join card (online, map, players). */
  serverInfo?: () => Promise<PublicServerInfo>;
  /** Public IPv4 of this PC (internet mode). Null when it cannot be found. */
  publicIp?: () => Promise<string | null>;
  /** Password that opens the control panel (/config) from other PCs on the LAN. Empty = host PC only. */
  adminPassword?: () => string;
}

/** Admin sessions last a LAN party (12 h); the cookie is HttpOnly + SameSite=Strict. */
export const ADMIN_COOKIE = 'cs2lan_admin';
const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
/** Open scoreboards: in total, and per visitor address so one of them cannot take every place. */
const MAX_STREAMS = 256;
const MAX_STREAMS_PER_IP = 24;

function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

const sameSecret = (a: string, b: string) =>
  crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());

/** No cross-site requests with the admin cookie: Origin (when sent) must be this same host. */
function sameOriginRequest(req: Request): boolean {
  if (req.get('sec-fetch-site') === 'cross-site') return false;
  const origin = req.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host.toLowerCase() === (req.headers.host ?? '').toLowerCase(); }
  catch { return false; }
}

/** What the control panel lends the public page (it owns the paths and the RCON password). */
export interface PublicHooks {
  /** Reads the matches for the Stats tab; the function returned builds the report for a filter (names only, no SteamIDs). */
  stats?: (before?: number) => Promise<(filter: StatsFilter) => unknown>;
  /** Demos of the public matches, by match id. */
  publicDemos?: (before?: number) => Promise<Map<string, PublicDemo[]>>;
  /** Path of a demo in the server's folders. */
  demoFile?: (name: string) => Promise<string | null>;
  /** Persist the veto (null = none). */
  saveVeto?: (veto: SavedVeto | null) => Promise<void>;
  /** The veto saved before the app restarted. */
  loadVeto?: () => Promise<SavedVeto | null>;
}

const isLoopback = (addr: string | undefined) => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

const normalizeIp = (addr: string | undefined) => (addr ?? '').replace(/^::ffff:/, '').replace(/%.*$/, '').toLowerCase();

/**
 * The request comes from this PC. Opening http://<pc>/ or http://192.168.x.x/ on the host itself connects
 * from the LAN address, not 127.0.0.1: then both ends of the socket have the same IP, or the source is
 * one of this PC's own interface addresses.
 */
export function isFromThisPc(remote: string | undefined, local: string | undefined): boolean {
  if (isLoopback(remote)) return true;
  const r = normalizeIp(remote);
  if (!r) return false;
  if (r === normalizeIp(local)) return true;
  return Object.values(os.networkInterfaces()).some((addrs) => (addrs ?? []).some((a) => normalizeIp(a.address) === r));
}

/**
 * Public, read-only scoreboard served to the whole LAN (phones, TV).
 * Exposes nothing but match data: no RCON, no settings, no SteamIDs.
 * The CS2 server (same PC) POSTs its log to /log/<token>.
 */
export function createLiveApp(opts: LiveServerOptions) {
  const match = opts.match ?? new MatchState();
  const app = express();
  app.disable('x-powered-by');
  // Short address of the skins site on the LAN. Redirected, not proxied: the Steam sign-in needs its HTTPS address.
  app.use((req, res, next) => {
    if (isSkinsHost(req.headers.host)) res.set('Cache-Control', 'no-store').redirect(SKINS_SITE_URL);
    else next();
  });
  const policy = () => opts.publicPolicy?.() ?? { eventMode: false, spectatorDelaySeconds: 30 };
  const delay = () => policy().eventMode ? Math.max(15, Math.min(300, policy().spectatorDelaySeconds || 30)) : 0;
  const view = new PublicMatchView();
  view.capture(match.snapshot());
  match.onChange(() => view.capture(match.snapshot()));
  /** Health and money are hidden unless the host turns them on (the page is often on a TV in the room). */
  const publicSnapshot = () => {
    const snap = view.read(match.snapshot(), delay());
    const showHealthMoney = policy().showHealthMoney === true;
    const players = showHealthMoney ? snap.players : snap.players.map((p) => ({ ...p, health: null, money: null }));
    const showRadar = policy().showRadar === true;
    return { ...snap, players, showHealthMoney, showRadar, teamNames: teamNamesFor(snap), knife: knifeView, spectatorDelaySeconds: delay() };
  };
  /**
   * Live radar (PixelLanRadar plugin, ~4 frames/s). Nothing leaves this PC unless the host turned it on:
   * with the option off frames are not even stored, the stream sends `null` and /api/radar answers 404.
   */
  const radar = new RadarFeed();
  const publicRadar = (): RadarFrame | null => (policy().showRadar === true ? radar.read(delay()) : null);
  let radarCache: { frame: RadarFrame | null; data: string } | null = null;
  const radarEvent = () => {
    const frame = publicRadar();
    if (!radarCache || radarCache.frame !== frame) radarCache = { frame, data: `event: radar\ndata: ${JSON.stringify(frame)}\n\n` };
    return radarCache;
  };
  const clients = new Set<Response>();
  const streamsByIp = new Map<string, number>();
  /**
   * The SSE frame for the current public snapshot, built once and shared by every viewer (it used to be built and
   * serialized per viewer, on every change and every second). Rebuilt at most every 100 ms.
   */
  let frameCache: { at: number; key: string; data: string } | null = null;
  const streamFrame = () => {
    if (frameCache && Date.now() - frameCache.at < 100) return frameCache;
    const snapshot = publicSnapshot();
    const key = `${snapshot.version}:${snapshot.spectatorDelaySeconds}:${snapshot.showHealthMoney}:${snapshot.showRadar}:${JSON.stringify(snapshot.teamNames)}:${JSON.stringify(snapshot.knife)}`;
    frameCache = frameCache && frameCache.key === key ? { ...frameCache, at: Date.now() } : { at: Date.now(), key, data: `data: ${JSON.stringify(snapshot)}\n\n` };
    return frameCache;
  };

  app.post('/log/:token', (req, res, next) => {
    if (req.params.token !== opts.token || !isLoopback(req.socket.remoteAddress)) {
      res.status(403).end();
      return;
    }
    next();
  }, express.text({ type: () => true, limit: '2mb' }), (req: Request, res: Response) => {
    match.ingest(typeof req.body === 'string' ? req.body : '');
    res.status(200).end();
  });

  app.post('/radar/:token', (req, res, next) => {
    if (req.params.token !== opts.token || !isLoopback(req.socket.remoteAddress)) {
      res.status(403).end();
      return;
    }
    next();
  }, (_req, res, next) => {
    if (policy().showRadar === true) return next();
    // Off: positions are dropped unread (nothing kept for later either) and the plugin is told to pause.
    radar.clear();
    res.set('X-Radar', 'off').status(204).end();
  }, express.json({ limit: '64kb' }), (req: Request, res: Response) => {
    const payload = parseRadarPayload(req.body);
    if (!payload) return res.status(400).end();
    match.syncAlive(payload.map, payload.players.map((p) => ({ userId: p.u, alive: p.a })));
    radar.push(buildRadarFrame(payload, (userId) => match.radarIdentity(userId), Date.now()));
    res.status(204).end();
  });

  app.get('/api/radar', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    if (policy().showRadar !== true) return res.status(404).json({ available: false });
    res.json({ available: true, frame: publicRadar() });
  });

  /** Map calibration and level images (only while the radar is on). */
  app.get('/api/radar/maps/:map', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const map = String(req.params.map).toLowerCase();
    if (policy().showRadar !== true || !/^[a-z0-9_]{1,64}$/.test(map)) return res.status(404).json({ available: false });
    const assets = opts.radarMap ? await opts.radarMap(map).catch(() => null) : null;
    res.json(assets ? { available: true, ...(assets as object) } : { available: false, map });
  });
  app.get('/api/radar/images/:file', async (req, res) => {
    if (policy().showRadar !== true) return res.status(404).end();
    const file = opts.radarImage ? await opts.radarImage(String(req.params.file)).catch(() => null) : null;
    if (!file) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=300').sendFile(file, (err) => { if (err && !res.headersSent) res.status(404).end(); });
  });

  app.get('/api/live', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(publicSnapshot());
  });

  // Server-Sent Events: pushes a snapshot on every change (throttled).
  app.get('/api/live/stream', (req, res) => {
    // This PC has no limit of its own: the panel's preview, and a tunnel or proxy that brings every visitor from here.
    const ip = normalizeIp(req.socket.remoteAddress);
    const open = streamsByIp.get(ip) ?? 0;
    if (clients.size >= MAX_STREAMS || (open >= MAX_STREAMS_PER_IP && !ip.startsWith('127.') && ip !== '::1')) return res.status(503).end();
    streamsByIp.set(ip, open + 1);
    clients.add(res);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    let lastVersion = '';
    const send = () => {
      if (res.writableLength > 256 * 1024) return res.end();
      const frame = streamFrame();
      if (frame.key === lastVersion) return;
      lastVersion = frame.key;
      res.write(frame.data);
    };
    send();
    let lastRadar: string | null = null;
    const sendRadar = () => {
      if (res.writableLength > 256 * 1024) return;
      const event = radarEvent();
      if (event.data === lastRadar) return;
      // Off and never sent: stay silent (pages from before the radar ignore unknown events anyway).
      if (lastRadar === null && event.frame === null) return;
      lastRadar = event.data;
      res.write(event.data);
    };
    sendRadar();
    const offRadar = radar.onChange(sendRadar);
    let timer: NodeJS.Timeout | null = null;
    const off = match.onChange(() => {
      timer ??= setTimeout(() => {
        timer = null;
        send();
      }, 250);
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    const matured = setInterval(() => { send(); sendRadar(); }, 1000);
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clients.delete(res);
      const left = (streamsByIp.get(ip) ?? 1) - 1;
      if (left > 0) streamsByIp.set(ip, left); else streamsByIp.delete(ip);
      off();
      offRadar();
      clearInterval(ping);
      clearInterval(matured);
      if (timer) clearTimeout(timer);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  /**
   * Join card. LAN mode: the address this friend reached us on, so it is always the right network.
   * Internet mode: the public IP (friends outside the house). Visitors on the host's own network also
   * get the LAN address, because many routers cannot loop back to their own public IP (no NAT hairpin).
   */
  app.get('/api/server', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const info = opts.serverInfo ? await opts.serverInfo().catch(() => null) : null;
    if (!info) return res.json({ available: false });
    const local = (req.socket.localAddress ?? '').replace(/^::ffff:/, '');
    const lan = local && !isLoopback(local) && /^\d+\.\d+\.\d+\.\d+$/.test(local) ? local : lanAddresses()[0] ?? '127.0.0.1';
    const lanTarget = `${lan}:${info.port}`;
    let target = lanTarget;
    // Opened as http://lan/ (or lan.local): that name resolves on this friend's PC, so CS2 takes it too
    // ("connect lan", no port when it is the default 27015). Steam's link keeps the IP.
    const name = hostNameOf(req.headers.host);
    const lanName = name ? (info.port === 27015 ? name : `${name}:${info.port}`) : null;
    const extra: { lanAddress?: string; publicUnavailable?: boolean } = {};
    if (info.network === 'internet') {
      const pub = opts.publicIp ? await opts.publicIp().catch(() => null) : null;
      if (pub) {
        target = `${pub}:${info.port}`;
        if (isPrivateIpv4(req.socket.remoteAddress ?? '')) extra.lanAddress = lanTarget;
      } else {
        extra.publicUnavailable = true;
      }
    }
    const typed = info.network === 'lan' && lanName ? lanName : target;
    res.json({ available: true, ...info, address: typed, steamUrl: `steam://connect/${target}`, console: `connect ${typed}`, ...extra });
  });

  // ---------- stats ----------
  const hooks: PublicHooks = {};
  let statsCache: { at: number; delay: number; build: Promise<(filter: StatsFilter) => unknown>; reports: BoundedCache<string, unknown>; demos?: Promise<Map<string, PublicDemo[]>> } | null = null;
  /** Answers with the report for `filter` (cached for a few seconds), or the part of it `pick` takes. */
  const sendStats = async (res: Response, filter: StatsFilter, pick: (report: object) => object | Promise<object> = (report) => report) => {
    res.set('Cache-Control', 'no-store');
    if (!hooks.stats) return res.json({ available: false });
    const seconds = delay();
    if (!statsCache || statsCache.delay !== seconds || Date.now() - statsCache.at > 15_000) {
      statsCache = { at: Date.now(), delay: seconds, build: hooks.stats(seconds ? Date.now() - seconds * 1000 : undefined), reports: new BoundedCache(32) };
    }
    const cache = statsCache;
    try {
      const key = JSON.stringify(filter);
      const build = await cache.build;
      const report = cache.reports.get(key) ?? build(filter);
      cache.reports.set(key, report);
      res.json({ available: true, ...await pick(report as object) });
    } catch (err) {
      statsCache = null;
      res.status(500).json({ available: false, error: (err as Error).message });
    }
  };
  app.get('/api/stats', (req, res) => sendStats(res, parseStatsFilter(req.query)));
  /** Matches tab. Not /api/matches: that one is the panel's (admins only, with demos and restore points). */
  app.get('/api/public-matches', (_req, res) => sendStats(res, { listAll: true }, async (report) => {
    const matches = (report as { matches?: { id: string }[] }).matches ?? [];
    const demos = await (statsCache ? (statsCache.demos ??= publicDemos()) : publicDemos());
    return { matches: matches.map((m) => ({ ...m, demos: demos.get(m.id) ?? [] })) };
  }));
  const publicDemos = async () => {
    const seconds = delay();
    return (await hooks.publicDemos?.(seconds ? Date.now() - seconds * 1000 : undefined)) ?? new Map<string, PublicDemo[]>();
  };
  /** Demo of a public match. Checked again on every download: the host may have made the match private. */
  app.get('/api/public-matches/:id/demo/:name', async (req, res) => {
    const { id, name } = req.params;
    const listed = isMatchId(id) && (await publicDemos()).get(id)?.some((d) => d.name === name);
    const file = listed ? await hooks.demoFile?.(name) : null;
    if (!file) return res.status(404).type('text/plain').send('Demo not found');
    res.set('Cache-Control', 'no-store').download(file, name, { cacheControl: false });
  });

  // ---------- map veto: run by the host in the app; the friends' page only watches ----------
  let veto: SavedVeto | null = null;
  let generation = 0;
  let saving: Promise<unknown> = Promise.resolve();
  const persist = () => {
    generation++;
    const saved = veto ? { state: structuredClone(veto.state) } : null;
    saving = saving.then(() => hooks.saveVeto?.(saved)).catch((err: Error) => console.error(`Veto save: ${err.message}`));
  };
  const fullView = (state: VetoState) => ({ ...state, remaining: remainingMaps(state), current: currentStep(state), progress: seriesProgress(state) });
  /** Public view: in event mode a fresh result shows only after the spectator delay. */
  const publicVetoView = () => {
    const state = veto ? { ...veto.state, series: veto.state.series.map((m) => {
      if (m.result && m.result.at > Date.now() - delay() * 1000) { const { result: _result, ...rest } = m; return rest; }
      return m;
    }) } : null;
    return { eventMode: policy().eventMode, veto: state ? fullView(state) : null };
  };

  /** The host's interface language: the friends' page default (each browser can still pick its own). */
  app.get('/api/lang', (_req, res) => res.set('Cache-Control', 'no-store').json({ language: policy().language === 'pt-BR' ? 'pt-BR' : 'en' }));

  app.get('/api/veto', (_req, res) => res.set('Cache-Control', 'no-store').json(publicVetoView()));

  /** Host side (control panel only): create, act for either team, clear. */
  const vetoHost = {
    view: () => (veto ? fullView(veto.state) : null),
    /** Starts a new veto (replaces any current one). Returns an error message or null. */
    create: (body: unknown): string | null => {
      const setup = parseSetup(body);
      if (typeof setup === 'string') return setup;
      veto = { state: createVeto(setup) };
      persist();
      return null;
    },
    act: (body: unknown): string | null => {
      if (!veto) return 'No veto in progress.';
      const step = currentStep(veto.state);
      if (!step || veto.state.status === 'done') return 'The veto is over.';
      const b = (body ?? {}) as Record<string, unknown>;
      const act: VetoAction = b.action === 'side' ? { action: 'side', side: b.side as Side } : { action: b.action as 'ban' | 'pick', map: String(b.map ?? '') };
      const error = applyVetoAction(veto.state, step.team, act);
      if (!error) persist();
      return error;
    },
    clear: () => {
      veto = null;
      persist();
    },
  };

  // One page for friends: join card + live scoreboard. /live kept for old links and QR codes.
  app.get('/', (_req, res) => res.sendFile('index.html', { root: opts.liveUiDir }));
  app.get('/live', (_req, res) => res.redirect('/'));
  app.use('/live-assets', express.static(opts.liveUiDir, { index: false }));

  // ---------- remote admin: the panel at /config for other PCs, behind a password ----------
  // Each session keeps the password it logged in with: changing it on the host ends them all.
  const sessions = new Map<string, { until: number; password: string }>();
  const failures = new Map<string, number[]>();
  const sessionOf = (req: Request): boolean => {
    const token = readCookie(req.headers.cookie, ADMIN_COOKIE);
    const session = token ? sessions.get(token) : undefined;
    if (!token || !session) return false;
    if (session.until < Date.now() || session.password !== opts.adminPassword?.()) { sessions.delete(token); return false; }
    return true;
  };
  app.post('/api/admin/login', express.json({ limit: '4kb' }), (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!sameOriginRequest(req)) return res.status(403).json({ success: false, error: 'Forbidden' });
    const ip = normalizeIp(req.socket.remoteAddress);
    const now = Date.now();
    const recent = (failures.get(ip) ?? []).filter((t) => t > now - LOGIN_WINDOW_MS);
    if (recent.length >= LOGIN_MAX_FAILURES) return res.status(429).json({ success: false, error: 'Too many attempts. Wait a few minutes.' });
    const expected = opts.adminPassword?.() ?? '';
    const given = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!expected || !given || !sameSecret(given, expected)) {
      recent.push(now);
      failures.set(ip, recent);
      return res.status(401).json({ success: false, error: expected ? 'Wrong password.' : 'Remote admin is off. Set a password on the host PC: Settings, Remote admin password.' });
    }
    failures.delete(ip);
    for (const [t, s] of sessions) if (s.until < now) sessions.delete(t);
    const token = crypto.randomBytes(24).toString('base64url');
    sessions.set(token, { until: now + ADMIN_SESSION_MS, password: expected });
    res.set('Set-Cookie', `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ADMIN_SESSION_MS / 1000}`);
    res.json({ success: true });
  });
  app.post('/api/admin/logout', (req, res) => {
    const token = readCookie(req.headers.cookie, ADMIN_COOKIE);
    if (token) sessions.delete(token);
    res.set('Set-Cookie', `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`).json({ success: true });
  });
  /** Whether this visitor reaches the panel: the host PC always, others after logging in. */
  app.get('/api/admin/session', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ admin: isTrustedHostRequest(req) || sessionOf(req), host: isTrustedHostRequest(req) });
  });

  /**
   * Control panel at http://<pc>/config (same address as the scoreboard). The host PC opens it directly;
   * other PCs log in with the admin password first (the panel holds the RCON password and the GSLT).
   * Everything the live page does not handle (panel assets and /api/*) goes to the panel, for admins only.
   */
  let panel: Express | null = null;
  const adminOnly = (req: Request, res: Response, next: () => void) => {
    if (panel && isTrustedHostRequest(req)) return next();
    if (panel && sessionOf(req) && sameOriginRequest(req)) {
      markAdminRequest(req);
      return next();
    }
    if (req.path === '/config' && req.method === 'GET') return res.set('Cache-Control', 'no-store').sendFile('login.html', { root: opts.liveUiDir });
    res.status(404).type('text/plain').send('Not found');
  };
  app.get('/config', adminOnly, (_req, res) => res.set('Cache-Control', 'no-store').sendFile('index.html', { root: panelUiDir! }));
  app.use(adminOnly, (req, res, next) => panel!(req, res, next));
  let panelUiDir: string | null = null;
  // Express's own error page shows the stack trace, with the host's folders.
  app.use((err: Error & { status?: number }, _req: Request, res: Response, next: (err?: unknown) => void) => {
    if (res.headersSent) return next(err);
    const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(`Public page: ${err.message}`);
    res.status(status).type('text/plain').send(status === 500 ? 'Server error' : 'Bad request');
  });

  /** Set after creation: the provider needs the MatchState this app owns. */
  const setServerInfo = (fn: () => Promise<PublicServerInfo>) => {
    opts.serverInfo = fn;
  };
  /** Set after creation: the panel app is built after this one. */
  const setPanel = (panelApp: Express, uiDir: string) => {
    panel = panelApp;
    panelUiDir = uiDir;
  };
  /** Set by the control panel: stats report, host actions and veto storage. */
  const setHooks = (h: PublicHooks) => {
    Object.assign(hooks, h);
    statsCache = null;
    if (h.loadVeto && !veto) {
      const before = generation;
      h.loadVeto().then((saved) => {
        if (!saved || veto || generation !== before || !validSavedVeto(saved)) return;
        veto = { state: saved.state };
      }, () => undefined);
    }
  };
  /** The host made a match public or private, or deleted one: the next visitor sees it right away. */
  const refreshStats = () => { statsCache = null; };
  /** Game over on `map`: record the result on the series (if a finished veto has that map pending). */
  const recordResult = (map: string, score: { ct: number; t: number }): boolean => {
    const { maxRounds, otMaxRounds } = match.snapshot();
    if (!veto || !recordMapResult(veto.state, map, score, Date.now(), { maxRounds, otMaxRounds })) return false;
    persist();
    return true;
  };
  /** Host: set or clear (winner undefined) a series map's result. */
  const setResult = (index: number, winner: TeamIndex | null | undefined): string | null => {
    if (!veto) return 'No veto.';
    const error = setMapResult(veto.state, index, winner);
    if (!error) persist();
    return error;
  };
  /**
   * Which series team is on CT / T right now, for the scoreboards: the map being played is a map of the finished
   * veto with a known starting side; sides swap at half time (and in overtime) per the server's round limits.
   * Without a series map: the names set in the game (mp_teamname_1 / 2). Null when there are none, or while the
   * knife round of a series map has not decided the sides.
   */
  function teamNamesFor(snap: { map: string | null; phase: string; round: number; score: { ct: number; t: number }; maxRounds: number; otMaxRounds: number; gameTeamNames: { ct: string | null; t: string | null } }): { ct: string; t: string } | null {
    if (!snap.map || snap.phase === 'idle') return null;
    const inGame = () => {
      const ct = cleanTeamName(snap.gameTeamNames.ct, ''), t = cleanTeamName(snap.gameTeamNames.t, '');
      return ct || t ? { ct: ct || 'Counter-Terrorists', t: t || 'Terrorists' } : null;
    };
    if (!veto || veto.state.status !== 'done') return inGame();
    const s = veto.state;
    const entry = s.series.find((m) => m.map === snap.map && !m.result) ?? (snap.phase === 'over' ? s.series.find((m) => m.map === snap.map) : undefined);
    if (!entry) return inGame();
    if (entry.startsCt === null) return null;
    const round = Math.max(1, snap.phase === 'over' ? snap.score.ct + snap.score.t : snap.round);
    const side0 = sideAtRound(entry.startsCt, 0, round, { maxRounds: snap.maxRounds, otMaxRounds: snap.otMaxRounds });
    return side0 === 'CT' ? { ct: s.teams[0], t: s.teams[1] } : { ct: s.teams[1], t: s.teams[0] };
  }
  const teamNames = () => teamNamesFor(match.snapshot());

  /** The current veto (read-only), for the control panel's live match page. */
  const getVeto = (): VetoState | null => veto?.state ?? null;
  /** Knife round status for the public page (read-only: the choice is made in the control panel). */
  let knifeView: { phase: string; winner: 'CT' | 'T' | null } | null = null;
  const setKnife = (k: { phase: string; winner: 'CT' | 'T' | null } | null) => {
    knifeView = k ? { phase: k.phase, winner: k.winner } : null;
  };
  /** A knife round decided the starting side of a series map. */
  const setKnifeStart = (map: string, startsCt: TeamIndex): boolean => {
    if (!veto || !setKnifeSide(veto.state, map, startsCt)) return false;
    persist();
    return true;
  };
  return { app, match, setServerInfo, setPanel, setHooks, refreshStats, getVeto, recordResult, setResult, vetoHost, teamNames, setKnife, setKnifeStart };
}

/** http://skin/ and http://skin.local (mDNS), or http://skin.lan (needs a DNS entry on the router). */
export function isSkinsHost(header: string | undefined): boolean {
  return /^skins?(\.(lan|local))?$/.test(hostNameOf(header) ?? '');
}

/** The name in a Host header ("lan", "lan.local"), or null for IPs, localhost and odd values. */
export function hostNameOf(header: string | undefined): string | null {
  const host = (header ?? '').toLowerCase().replace(/:\d+$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host) || /^[\d.]+$/.test(host) || host === 'localhost') return null;
  return host;
}

/** Non-virtual LAN IPv4 addresses of this PC. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|Tailscale|ZeroTier|Radmin|Hamachi/i.test(name)) continue;
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
    }
  }
  return out;
}

/** Addresses friends can open: <pc>.local (mDNS) first, then the LAN IPv4s. No port when it is 80. */
export function liveUrls(port: number): string[] {
  const suffix = port === 80 ? '' : `:${port}`;
  return [`http://${os.hostname().toLowerCase()}.local${suffix}/`, ...lanAddresses().map((a) => `http://${a}${suffix}/`)];
}

/** Listens on the first free port of the list (0.0.0.0, LAN-visible). Null when none is free. */
export async function listenOnFirstFreePort(app: Express, ports: number[]): Promise<{ server: Server; port: number } | null> {
  for (const port of ports) {
    // Not app.listen(): Express 5 calls its callback on errors too, so a refused port (EACCES on 80 without
    // root on Linux, EADDRINUSE anywhere) looked "listening" and the fallback port was never tried.
    const server = await new Promise<Server | null>((resolve) => {
      const s = createServer(app);
      s.once('listening', () => resolve(s));
      s.once('error', (err: NodeJS.ErrnoException) => {
        console.error(`Join page: port ${port} unavailable (${err.code ?? err.message})`);
        resolve(null);
      });
      s.listen(port, '0.0.0.0');
    });
    if (server) return { server, port };
  }
  return null;
}

/** Ports to try: the env override alone, or 80 then 3001. */
export function livePortCandidates(envValue: string | undefined): number[] {
  const forced = Number(envValue);
  return Number.isInteger(forced) && forced > 0 ? [forced] : [DEFAULT_LIVE_PORT, FALLBACK_LIVE_PORT];
}
