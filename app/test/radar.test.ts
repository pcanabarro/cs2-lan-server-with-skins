import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildRadarFrame, levelFor, parseOverview, parseRadarPayload, RadarFeed, worldToRadar } from '../src/core/live/radar.js';
import { buildRadarCache, pickLevelImages } from '../src/core/radarAssets.js';
import { radarPluginConfigPath, syncRadarPlugin, writeRadarPluginConfig } from '../src/core/radarPlugin.js';
import { serverPaths } from '../src/core/paths.js';
import { createLiveApp } from '../src/server/live.js';

const liveUiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'live');
const ts = (msg: string) => `11/30/2026 - 20:15:01.123 - ${msg}`;

const NUKE = `// comment
"de_nuke"
{
	"material"	"overviews/de_nuke"
	"pos_x"		"-3453"
	"pos_y"		"2887"
	"scale"		"7"
	"verticalsections"
	{
		"default" // primary image
		{
			"AltitudeMax" "10000"
			"AltitudeMin" "-495"
		}
		"lower"
		{
			"AltitudeMax" "-495"
			"AltitudeMin" "-10000"
		}
	}
}`;

const payload = (over: Record<string, unknown> = {}) => ({
  v: 1, map: 'de_nuke',
  players: [{ u: 2, tm: 3, a: true, x: 100.123, y: -200, z: -600, yaw: -90 }, { u: 3, tm: 2, a: false, x: 0, y: 0, z: 0, yaw: 400 }],
  bomb: { s: 'carried', u: 3, x: 0, y: 0, z: 0 },
  ...over,
});

describe('radar payload', () => {
  it('accepts the plugin frame and drops spectators', () => {
    const p = parseRadarPayload(payload({ players: [{ u: 2, tm: 3, a: true, x: 1, y: 2, z: 3, yaw: 0 }, { u: 9, tm: 1, a: true, x: 0, y: 0, z: 0, yaw: 0 }] }));
    expect(p?.players).toHaveLength(1);
  });

  it('rejects malformed frames', () => {
    expect(parseRadarPayload(null)).toBeNull();
    expect(parseRadarPayload(payload({ v: 2 }))).toBeNull();
    expect(parseRadarPayload(payload({ map: '../etc' }))).toBeNull();
    expect(parseRadarPayload(payload({ players: [{ u: 2, tm: 3, a: true, x: Number.NaN, y: 0, z: 0, yaw: 0 }] }))).toBeNull();
    expect(parseRadarPayload(payload({ players: Array.from({ length: 65 }, (_, i) => ({ u: i, tm: 2, a: true, x: 0, y: 0, z: 0, yaw: 0 })) }))).toBeNull();
    expect(parseRadarPayload(payload({ bomb: { s: 'exploded', x: 0, y: 0, z: 0 } }))).toBeNull();
  });

  it('maps connection IDs to public ids and leaves out unknown players', () => {
    const p = parseRadarPayload(payload())!;
    const frame = buildRadarFrame(p, (u) => (u === 2 ? { id: 7, name: 'Alice' } : u === 3 ? { id: 8, name: 'Bot' } : null), 1000);
    expect(frame.players[0]).toEqual({ id: 7, name: 'Alice', team: 'CT', alive: true, x: 100.1, y: -200, z: -600, yaw: 270 });
    expect(frame.players[1]).toMatchObject({ id: 8, team: 'T', alive: false, yaw: 40 });
    expect(frame.bomb).toEqual({ state: 'carried', x: 0, y: 0, z: 0, carrier: 8 });
    expect(JSON.stringify(frame)).not.toContain('U:1');
    const partial = buildRadarFrame(p, (u) => (u === 2 ? { id: 7, name: 'Alice' } : null), 1000);
    expect(partial.players.map((x) => x.id)).toEqual([7]);
    expect(partial.bomb?.carrier).toBeNull();
  });
});

describe('radar grenades', () => {
  const smoke = { i: 300, k: 'smoke', s: 'on', tm: 3, x: 10, y: 20, z: 30, t: 4.26 };
  it('publishes smokes, fires, explosions and blinded players', () => {
    const p = parseRadarPayload(payload({
      players: [{ u: 2, tm: 3, a: true, x: 0, y: 0, z: 0, yaw: 0, b: 2.34 }],
      fx: [smoke, { i: 301, k: 'fire', s: 'on', tm: 0, x: 0, y: 0, z: 0, p: [[1, 2], [3, 4]] }, { i: 1, k: 'flash', s: 'pop', tm: 2, x: 0, y: 0, z: 0 }],
    }))!;
    const frame = buildRadarFrame(p, () => ({ id: 7, name: 'Alice' }), 1000);
    expect(frame.players[0].blind).toBe(2.3);
    expect(frame.effects).toEqual([
      { id: 300, kind: 'smoke', state: 'on', team: 'CT', x: 10, y: 20, z: 30, age: 4.3 },
      { id: 301, kind: 'fire', state: 'on', team: null, x: 0, y: 0, z: 0, flames: [[1, 2], [3, 4]] },
      { id: 1, kind: 'flash', state: 'pop', team: 'T', x: 0, y: 0, z: 0 },
    ]);
  });
  it('accepts frames without grenades (plugin 1.0) and skips malformed grenades, not the frame', () => {
    expect(parseRadarPayload(payload())?.fx).toEqual([]);
    expect(parseRadarPayload(payload({ fx: [{ ...smoke, k: 'nuke' }, smoke] }))?.fx).toHaveLength(1);
    expect(parseRadarPayload(payload({ fx: [{ ...smoke, p: [[1, 'x']] }] }))).toMatchObject({ fx: [], players: [{ u: 2 }, { u: 3 }] });
    expect(parseRadarPayload(payload({ fx: Array.from({ length: 65 }, () => smoke) }))?.fx).toHaveLength(64);
  });
});

describe('radar calibration', () => {
  it('reads overview files with vertical sections', () => {
    const cal = parseOverview(NUKE)!;
    expect(cal).toMatchObject({ posX: -3453, posY: 2887, scale: 7 });
    expect(cal.levels.map((l) => l.name)).toEqual(['default', 'lower']);
    expect(levelFor(cal, -600)).toBe('lower');
    expect(levelFor(cal, -495)).toBe('default');
    expect(levelFor(cal, 0)).toBe('default');
  });

  it('adds an open-ended default level to single-level maps', () => {
    const cal = parseOverview('"de_mirage" { "pos_x" "-3230" "pos_y" "1713" "scale" "5.00" }')!;
    expect(cal.levels).toEqual([{ name: 'default', altitudeMin: -Infinity, altitudeMax: Infinity }]);
    expect(worldToRadar(cal, -3230, 1713)).toEqual({ px: 0, py: 0 });
    expect(worldToRadar(cal, -3230 + 5 * 1024, 1713 - 5 * 1024)).toEqual({ px: 1024, py: 1024 });
    expect(parseOverview('"x" { "pos_x" "a" }')).toBeNull();
  });

  it('picks one image per level, preferring the psd export', () => {
    const files = ['de_nuke_radar_psd.png', 'de_nuke_radar.png', 'de_nuke_lower_radar_psd.png', 'de_nuke_radar_spectate_psd.png', 'de_nukem_radar.png'];
    expect(Object.fromEntries(pickLevelImages('de_nuke', files))).toEqual({ default: 'de_nuke_radar_psd.png', lower: 'de_nuke_lower_radar_psd.png' });
    expect(Object.fromEntries(pickLevelImages('de_dust2', ['de_dust2_radar.png']))).toEqual({ default: 'de_dust2_radar.png' });
  });

  it('builds the cache from the extracted files', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'radar-'));
    try {
      const ov = path.join(root, 'out', 'resource', 'overviews');
      const img = path.join(root, 'out', 'panorama', 'images', 'overheadmaps');
      await fs.mkdir(ov, { recursive: true });
      await fs.mkdir(img, { recursive: true });
      await fs.writeFile(path.join(ov, 'de_nuke.txt'), NUKE);
      await fs.writeFile(path.join(ov, 'ar_nothing.txt'), '"ar_nothing" { "pos_x" "0" "pos_y" "0" "scale" "1" }'); // no image
      await fs.writeFile(path.join(img, 'de_nuke_radar_psd.png'), 'a');
      await fs.writeFile(path.join(img, 'de_nuke_lower_radar_psd.png'), 'b');
      const maps = await buildRadarCache(path.join(root, 'out'), path.join(root, 'cache'));
      expect(maps).toEqual(['de_nuke']);
      const json = JSON.parse(await fs.readFile(path.join(root, 'cache', 'de_nuke.json'), 'utf8'));
      expect(json.levels).toEqual([
        { name: 'default', altitudeMin: -495, altitudeMax: 10000, image: 'de_nuke_default.png' },
        { name: 'lower', altitudeMin: -10000, altitudeMax: -495, image: 'de_nuke_lower.png' },
      ]);
      expect(await fs.readFile(path.join(root, 'cache', 'de_nuke_lower.png'), 'utf8')).toBe('b');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('radar feed', () => {
  it('serves the delayed frame and goes quiet when the plugin stops', () => {
    let now = 10_000;
    const feed = new RadarFeed(() => now);
    const frame = (at: number) => ({ at, map: 'de_nuke', players: [], bomb: null });
    feed.push(frame(10_000));
    now = 10_250; feed.push(frame(10_250));
    expect(feed.read()?.at).toBe(10_250);
    now = 40_000;
    expect(feed.read()).toBeNull(); // stale
    expect(feed.read(30)?.at).toBe(10_000);
  });
});

describe('radar plugin files', () => {
  it('copies the bundled build when its VERSION differs and writes the config', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'radar-plugin-'));
    try {
      const paths = serverPaths(root, 'linux');
      const bundled = path.join(root, 'bundle');
      expect(await syncRadarPlugin(paths, bundled)).toBe(false);
      await fs.mkdir(bundled, { recursive: true });
      await fs.writeFile(path.join(bundled, 'PixelLanRadar.dll'), 'dll');
      await fs.writeFile(path.join(bundled, 'VERSION'), '1.0.0\n');
      expect(await syncRadarPlugin(paths, bundled)).toBe(true);
      expect(await fs.readFile(path.join(paths.cssPluginsDir, 'PixelLanRadar', 'PixelLanRadar.dll'), 'utf8')).toBe('dll');
      await writeRadarPluginConfig(paths, 'http://127.0.0.1:80/radar/tok');
      const config = JSON.parse(await fs.readFile(radarPluginConfigPath(paths), 'utf8'));
      expect(config).toEqual({ ConfigVersion: 1, Url: 'http://127.0.0.1:80/radar/tok', IntervalMs: 250 });
      expect(radarPluginConfigPath(paths)).toContain(path.join('counterstrikesharp', 'configs', 'plugins', 'PixelLanRadar'));
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('radar endpoints', () => {
  it('needs the token, and publishes nothing while the host has the radar off', async () => {
    let show = false;
    const live = createLiveApp({
      token: 'tok', liveUiDir,
      publicPolicy: () => ({ eventMode: false, spectatorDelaySeconds: 30, showRadar: show }),
      radarMap: async (map) => (map === 'de_nuke' ? { posX: 1, posY: 2, scale: 3, levels: [] } : null),
    });
    live.match.reset('de_nuke');
    live.match.ingest([ts('World triggered "Match_Start" on "de_nuke"'), ts('"Alice<2><[U:1:1]><CT>" entered the game')].join('\n'));
    const server = live.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (token: string, body: unknown) => fetch(`${base}/radar/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    try {
      expect((await post('wrong', payload())).status).toBe(403);
      const alice = payload({ players: [{ u: 2, tm: 3, a: true, x: 5, y: 6, z: 7, yaw: 90 }], bomb: null });
      const off = await post('tok', alice);
      expect(off.status).toBe(204);
      expect(off.headers.get('x-radar')).toBe('off'); // the plugin pauses

      expect((await fetch(`${base}/api/radar`)).status).toBe(404);
      expect((await fetch(`${base}/api/radar/maps/de_nuke`)).status).toBe(404);
      expect((await (await fetch(`${base}/api/live`)).json()).showRadar).toBe(false);

      const stream = await fetch(`${base}/api/live/stream`);
      const reader = stream.body!.getReader();
      await post('tok', alice);
      const text = new TextDecoder().decode((await reader.read()).value);
      expect(text).toContain('"showRadar":false');
      expect(text).not.toContain('event: radar');
      await reader.cancel();

      show = true;
      expect((await (await fetch(`${base}/api/radar`)).json()).frame).toBeNull(); // nothing kept from while it was off
      expect((await post('tok', { v: 1 })).status).toBe(400);
      const sent = await post('tok', alice);
      expect(sent.status).toBe(204);
      expect(sent.headers.get('x-radar')).toBeNull();
      const on = await (await fetch(`${base}/api/radar`)).json();
      expect(on.frame.players).toEqual([{ id: 1, name: 'Alice', team: 'CT', alive: true, x: 5, y: 6, z: 7, yaw: 90 }]);
      expect(await (await fetch(`${base}/api/radar/maps/de_nuke`)).json()).toMatchObject({ available: true, posX: 1 });
      expect(await (await fetch(`${base}/api/radar/maps/de_dust2`)).json()).toEqual({ available: false, map: 'de_dust2' });
      expect((await fetch(`${base}/api/radar/images/..%2Fsecret.png`)).status).toBe(404);

      show = false;
      await post('tok', alice);
      show = true;
      expect((await (await fetch(`${base}/api/radar`)).json()).frame).toBeNull();
    } finally {
      server.close();
    }
  });
});
