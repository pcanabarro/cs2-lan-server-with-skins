import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { request as httpRequest } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createLiveApp } from '../src/server/live.js';
import { createApp } from '../src/server/app.js';
import { MatchState } from '../src/core/live/match.js';
import type { SettingsStore } from '../src/core/settings.js';

describe('event permissions and series responses', () => {
  it('lets attendees only watch the veto, with results behind the spectator delay', async () => {
    const live = createLiveApp({ token: 'fixture', liveUiDir: path.resolve('ui/live'), publicPolicy: () => ({ eventMode: true, spectatorDelaySeconds: 30 }) });
    const server = live.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // Fetch/Undici can replace Host with the URL authority. Raw HTTP preserves the fixture's
    // untrusted hostname so a participant is not accidentally tested as the local organizer.
    const call = (route: string, method: string, body?: unknown) => new Promise<{ status: number; text: string }>((resolve, reject) => {
      const encoded = body === undefined ? '' : JSON.stringify(body);
      const req = httpRequest(base + route, { method, agent: false, headers: {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(encoded), Host: 'attendee.example',
      } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject); req.end(encoded);
    });
    try {
      expect((await call('/api/veto', 'POST', { format: 'bo1', pool: ['de_nuke', 'de_mirage'] })).status).toBe(404);
      expect(live.vetoHost.create({ format: 'bo1', pool: ['de_nuke', 'de_mirage'], teams: ['A', 'B'] })).toBeNull();
      expect((await call('/api/veto/action', 'POST', { action: 'ban', map: 'de_mirage' })).status).toBe(404);
      expect((await call('/api/veto', 'DELETE')).status).toBe(404);
      live.vetoHost.act({ action: 'ban', map: 'de_mirage' });
      live.vetoHost.act({ action: 'side', side: 'CT' });
      expect(live.recordResult('de_nuke', { ct: 13, t: 5 })).toBe(true);
      const view = JSON.parse((await call('/api/veto', 'GET')).text);
      expect(view).toMatchObject({ eventMode: true, veto: { status: 'done', series: [{ map: 'de_nuke' }] } });
      expect(view.veto.series[0]).not.toHaveProperty('result');
      expect(live.vetoHost.view()).toMatchObject({ series: [{ result: { winner: 0 } }] }); // B started CT; after the half A is CT
    } finally { server.close(); }
  });

  it('runs the veto from the panel API', async () => {
    const live = createLiveApp({ token: 'fixture', liveUiDir: path.resolve('ui/live') });
    const panel = createApp({ settings: {} as SettingsStore, bundledManifestPath: '', cfgTemplatesDir: '', uiDir: path.resolve('ui'), liveWatchMs: 0,
      live: { port: 80, match: live.match, getVeto: live.getVeto, setResult: live.setResult, vetoHost: live.vetoHost } });
    const server = panel.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const send = async (method: string, route: string, body?: unknown) => {
      const res = await fetch(base + route, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json() };
    };
    try {
      expect(await send('GET', '/api/host/veto')).toMatchObject({ status: 200, body: { success: true, veto: null, running: false } });
      expect(await send('POST', '/api/host/veto', { format: 'bo5', pool: ['de_nuke'] })).toMatchObject({ status: 400, body: { success: false } });
      expect(await send('POST', '/api/host/veto/action', { action: 'ban', map: 'de_nuke' })).toMatchObject({ status: 400, body: { error: 'No veto in progress.' } });
      const created = await send('POST', '/api/host/veto', { format: 'bo1', pool: ['de_nuke', 'de_mirage'], teams: ['Alpha', 'Bravo'] });
      expect(created).toMatchObject({ status: 200, body: { veto: { teams: ['Alpha', 'Bravo'], current: { team: 0, action: 'ban' } } } });
      expect(await send('POST', '/api/host/veto/action', { action: 'ban', map: 'de_dust2' })).toMatchObject({ status: 400 });
      expect(await send('POST', '/api/host/veto/action', { action: 'ban', map: 'de_mirage' })).toMatchObject({ status: 200, body: { veto: { current: { team: 1, action: 'side' } } } });
      expect(await send('POST', '/api/host/veto/action', { action: 'side', side: 'knife' })).toMatchObject({ status: 200, body: { veto: { status: 'done' } } });
      expect(await send('DELETE', '/api/host/veto')).toMatchObject({ status: 200, body: { veto: null } });
      expect(live.getVeto()).toBeNull();
    } finally { server.close(); }
  });

  it('reports the veto as unavailable when the friends page is off', async () => {
    const panel = createApp({ settings: {} as SettingsStore, bundledManifestPath: '', cfgTemplatesDir: '', uiDir: path.resolve('ui'), liveWatchMs: 0 });
    const server = panel.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(base + '/api/host/veto')).status).toBe(503);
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
