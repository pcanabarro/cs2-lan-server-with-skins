import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { request as httpRequest } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createLiveApp } from '../src/server/live.js';
import { createApp } from '../src/server/app.js';
import { MatchState } from '../src/core/live/match.js';
import type { SettingsStore } from '../src/core/settings.js';

describe('event permissions and series responses', () => {
  it('requires host approval before a requested captain can act', async () => {
    const live = createLiveApp({ token: 'fixture', liveUiDir: path.resolve('ui/live'), publicPolicy: () => ({ eventMode: true, spectatorDelaySeconds: 30 }) });
    const server = live.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // Fetch/Undici can replace Host with the URL authority. Raw HTTP preserves the fixture's
    // untrusted hostname so a participant is not accidentally tested as the local organizer.
    const call = (route: string, method: string, body?: unknown, attendee = false, token?: string) => new Promise<{ status: number; json: () => Promise<Record<string, unknown>> }>((resolve, reject) => {
      const encoded = body === undefined ? '' : JSON.stringify(body);
      const req = httpRequest(base + route, { method, agent: false, headers: {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(encoded),
        ...(attendee ? { Host: 'attendee.example' } : {}), ...(token ? { 'X-Veto-Token': token } : {}),
      } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode ?? 0, json: async () => JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
      });
      req.on('error', reject); req.end(encoded);
    });
    const post = (route: string, body: unknown, attendee = false, token?: string) => call(route, 'POST', body, attendee, token);
    try {
      const setup = { format: 'bo1', pool: ['de_nuke', 'de_mirage'] };
      expect((await post('/api/veto', setup, true)).status).toBe(403);
      expect((await post('/api/veto', setup)).status).toBe(200);
      const request = await (await post('/api/veto/claim', { team: 0, name: 'Captain A' }, true)).json();
      expect(request.you).toMatchObject({ team: null, pendingTeam: 0, admin: false });
      if (typeof request.token !== 'string') throw new Error('Missing captain token');
      expect((await post('/api/veto/action', { action: 'ban', map: 'de_mirage' }, true, request.token)).status).toBe(403);
      expect((await post('/api/veto/captain', { team: 0, approve: true }, true)).status).toBe(403);
      expect((await post('/api/veto/captain', { team: 0, approve: true })).status).toBe(200);
      expect((await post('/api/veto/action', { action: 'ban', map: 'de_mirage' }, true, request.token)).status).toBe(200);
      await post('/api/veto/action', { action: 'side', side: 'CT' });
      expect((await call('/api/veto', 'DELETE', undefined, true)).status).toBe(403);
    } finally { server.close(); }
  });

  it('does not treat null from a successful result hook as an error', async () => {
    const panel = createApp({ settings: {} as SettingsStore, bundledManifestPath: '', cfgTemplatesDir: '', uiDir: path.resolve('ui'), liveWatchMs: 0,
      live: { port: 80, match: new MatchState(), setResult: () => null } });
    const server = panel.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const res = await fetch(base + '/api/live/series/result', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ index: 0, winner: 1 }) });
      expect(res.status).toBe(200); expect(await res.json()).toEqual({ success: true });
    } finally { server.close(); }
  });
});
