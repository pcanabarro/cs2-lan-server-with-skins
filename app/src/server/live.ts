import os from 'node:os';
import express, { type Request, type Response } from 'express';
import { MatchState } from '../core/live/match.js';

export const DEFAULT_LIVE_PORT = 3001;

export interface LiveServerOptions {
  /** Secret path segment for the log endpoint, so nobody on the LAN can inject fake kills. */
  token: string;
  /** Folder with the scoreboard page only (ui/live), never the control panel. */
  liveUiDir: string;
  match?: MatchState;
}

const isLoopback = (addr: string | undefined) => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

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

  app.get('/', (_req, res) => res.redirect('/live'));
  app.get('/live', (_req, res) => res.sendFile('index.html', { root: opts.liveUiDir }));
  app.use('/live-assets', express.static(opts.liveUiDir, { index: false }));

  return { app, match };
}

/** Addresses friends can open: <pc>.local (mDNS) first, then the LAN IPv4s. */
export function liveUrls(port: number): string[] {
  const urls = [`http://${os.hostname().toLowerCase()}.local:${port}/live`];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback/i.test(name)) continue;
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) urls.push(`http://${a.address}:${port}/live`);
    }
  }
  return urls;
}
