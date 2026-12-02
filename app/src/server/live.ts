import os from 'node:os';
import type { Server } from 'node:http';
import express, { type Express, type Request, type Response } from 'express';
import { MatchState } from '../core/live/match.js';
import { isPrivateIpv4 } from '../core/publicIp.js';
import type { PublicServerInfo } from './serverInfo.js';

/** Port 80 so friends just type http://<pc>.local; FALLBACK_LIVE_PORT when 80 is taken (IIS, Skype, ...). */
export const DEFAULT_LIVE_PORT = 80;
export const FALLBACK_LIVE_PORT = 3001;

export interface LiveServerOptions {
  /** Secret path segment for the log endpoint, so nobody on the LAN can inject fake kills. */
  token: string;
  /** Folder with the scoreboard page only (ui/live), never the control panel. */
  liveUiDir: string;
  match?: MatchState;
  /** Status of the CS2 server for the join card (online, map, players). */
  serverInfo?: () => Promise<PublicServerInfo>;
  /** Public IPv4 of this PC (internet mode). Null when it cannot be found. */
  publicIp?: () => Promise<string | null>;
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

  app.post('/log/:token', express.text({ type: () => true, limit: '2mb' }), (req: Request, res: Response) => {
    if (req.params.token !== opts.token || !isLoopback(req.socket.remoteAddress)) {
      res.status(403).end();
      return;
    }
    match.ingest(typeof req.body === 'string' ? req.body : '');
    res.status(200).end();
  });

  app.get('/api/live', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(match.snapshot());
  });

  // Server-Sent Events: pushes a snapshot on every change (throttled).
  app.get('/api/live/stream', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const send = () => res.write(`data: ${JSON.stringify(match.snapshot())}\n\n`);
    send();
    let timer: NodeJS.Timeout | null = null;
    const off = match.onChange(() => {
      timer ??= setTimeout(() => {
        timer = null;
        send();
      }, 250);
    });
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    req.on('close', () => {
      off();
      clearInterval(ping);
      if (timer) clearTimeout(timer);
    });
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
    res.json({ available: true, ...info, address: target, steamUrl: `steam://connect/${target}`, console: `connect ${target}`, ...extra });
  });

  // One page for friends: join card + live scoreboard. /live kept for old links and QR codes.
  app.get('/', (_req, res) => res.sendFile('index.html', { root: opts.liveUiDir }));
  app.get('/live', (_req, res) => res.redirect('/'));
  app.use('/live-assets', express.static(opts.liveUiDir, { index: false }));

  /**
   * Control panel at http://localhost/config (same address as the scoreboard), for this PC only:
   * the panel holds the RCON password and the GSLT, so friends on the LAN get a 403.
   * Everything the live page does not handle (panel assets and /api/*) goes to the panel, for this PC only.
   */
  let panel: Express | null = null;
  const hostOnly = (req: Request, res: Response, next: () => void) => {
    if (!panel || !isFromThisPc(req.socket.remoteAddress, req.socket.localAddress)) {
      res.status(req.path === '/config' ? 403 : 404).type('text/plain')
        .send(req.path === '/config' ? 'Settings open only on the host PC.' : 'Not found');
      return;
    }
    next();
  };
  app.get('/config', hostOnly, (_req, res) => res.sendFile('index.html', { root: panelUiDir! }));
  app.use(hostOnly, (req, res, next) => panel!(req, res, next));
  let panelUiDir: string | null = null;

  /** Set after creation: the provider needs the MatchState this app owns. */
  const setServerInfo = (fn: () => Promise<PublicServerInfo>) => {
    opts.serverInfo = fn;
  };
  /** Set after creation: the panel app is built after this one. */
  const setPanel = (panelApp: Express, uiDir: string) => {
    panel = panelApp;
    panelUiDir = uiDir;
  };
  return { app, match, setServerInfo, setPanel };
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
    const server = await new Promise<Server | null>((resolve) => {
      const s = app.listen(port, '0.0.0.0', () => resolve(s));
      s.once('error', (err: NodeJS.ErrnoException) => {
        console.error(`Join page: port ${port} unavailable (${err.code ?? err.message})`);
        resolve(null);
      });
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
