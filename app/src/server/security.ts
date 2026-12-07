import os from 'node:os';
import type { Request } from 'express';

export function isOwnHostName(header: string | undefined): boolean {
  const raw = (header ?? '').toLowerCase();
  const host = raw.startsWith('[') ? raw.slice(1, raw.indexOf(']')) : raw.split(':').length === 2 ? raw.replace(/:\d+$/, '') : raw;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  const name = os.hostname().toLowerCase();
  return host === name || host === `${name}.local` || Object.values(os.networkInterfaces()).some((list) => (list ?? []).some((a) => a.address.toLowerCase() === host));
}

export function isTrustedHostRequest(req: Request): boolean {
  const remote = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '').replace(/%.*$/, '').toLowerCase();
  const local = (req.socket.localAddress ?? '').replace(/^::ffff:/, '').replace(/%.*$/, '').toLowerCase();
  const ownPeer = remote === '127.0.0.1' || remote === '::1' || (!!remote && (remote === local || Object.values(os.networkInterfaces()).some((list) => (list ?? []).some((a) => a.address.toLowerCase() === remote))));
  if (!ownPeer || !isOwnHostName(req.headers.host) || req.get('sec-fetch-site') === 'cross-site') return false;
  const origin = req.get('origin');
  if (!origin) return true; // Electron's own server-side requests and local CLI tools.
  try { const url = new URL(origin); return /^https?:$/.test(url.protocol) && url.host.toLowerCase() === req.headers.host?.toLowerCase(); }
  catch { return false; }
}

/**
 * Requests the friends' page let through to the control panel after the admin password (see live.ts).
 * Only the public server marks requests; the panel on 127.0.0.1:3000 never sees a marked one.
 */
const adminRequests = new WeakSet<object>();
export function markAdminRequest(req: Request): void {
  adminRequests.add(req);
}
/** The panel's gate: this PC, or a visitor that logged in with the admin password. */
export function isPanelRequest(req: Request): boolean {
  return adminRequests.has(req) || isTrustedHostRequest(req);
}
