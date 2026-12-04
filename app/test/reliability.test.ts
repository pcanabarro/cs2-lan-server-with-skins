import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { belongsToServer } from '../src/core/processes.js';
import { buildLaunchArgs, isGameMode } from '../src/core/launcher.js';
import { MatchState } from '../src/core/live/match.js';
import { PublicMatchView } from '../src/core/live/publicView.js';
import { matchFinished } from '../src/core/stats.js';
import { isSafeZipPath } from '../src/core/download.js';
import { parseA2SInfo } from '../src/core/a2s.js';
import { isOwnHostName, isTrustedHostRequest } from '../src/server/security.js';
import { seriesProgress } from '../src/core/veto.js';
import { validateManifest } from '../src/core/manifest.js';

describe('instance ownership', () => {
  const gameBin = 'C:\\My server\\game\\bin\\win64\\cs2.exe';
  const process = { pid: 42, commandLine: `"${gameBin}" -dedicated -port 27015` };
  it('matches the exact executable and game port', () => expect(belongsToServer(process, { gameBin })).toBe(true));
  it('does not own another installation', () => expect(belongsToServer(process, { gameBin: 'D:\\other\\cs2.exe' })).toBe(false));
  it('does not own another port on the same binary', () => expect(belongsToServer({ ...process, commandLine: `"${gameBin}" -dedicated -port 27016` }, { gameBin })).toBe(false));
  it('never owns the game client', () => expect(belongsToServer({ ...process, commandLine: `"${gameBin}" -steam` }, { gameBin })).toBe(false));
  it('fails closed when the executable is unknown', () => expect(belongsToServer({ pid: 42, commandLine: 'cs2.exe -dedicated' }, { gameBin })).toBe(false));
  it('uses CIM executable identity and handles default port', () => expect(belongsToServer({ pid: 42, executablePath: gameBin.toUpperCase(), commandLine: 'cs2.exe -dedicated' }, { gameBin })).toBe(true));
});

describe('match consistency', () => {
  const win = 'Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")';
  it('closes duplicate round results only once', () => {
    const m = new MatchState(() => 1000);
    m.ingest('World triggered "Match_Start" on "de_nuke"\n"A<1><[U:1:1]><CT>" entered the game');
    m.ingest(win); m.ingest(win);
    expect(m.snapshot().rounds).toHaveLength(1);
    expect(m.statsSnapshot().players[0].rounds).toBe(1);
  });
  it('discards an incomplete JSON block on reset', () => {
    const m = new MatchState(() => 1000);
    m.ingest('JSON_BEGIN{'); m.reset('de_nuke');
    m.ingest('World triggered "Match_Start" on "de_nuke"');
    expect(m.snapshot().phase).toBe('live');
  });
  it('does not count warmup round results', () => {
    const m = new MatchState(); m.reset('de_nuke'); m.ingest(win);
    expect(m.snapshot().rounds).toHaveLength(0);
  });
  it('allows replay after an explicit rewind without counting future telemetry twice', () => {
    const m = new MatchState(() => 1000);
    const kill = '"A<1><[U:1:1]><CT>" killed "B<2><[U:1:2]><TERRORIST>" with "ak47"';
    m.ingest('World triggered "Match_Start" on "de_nuke"');
    m.ingest(kill + '\n' + win);
    const second = 'Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "2") (T "0")';
    m.ingest('World triggered "Round_Start"\n' + kill + '\n' + second);
    m.restoreTo(1);
    expect(m.statsSnapshot().players.find((p) => p.name === 'A')?.kills).toBe(1);
    m.ingest('World triggered "Round_Start"\n' + kill + '\n' + second);
    expect(m.snapshot().rounds).toHaveLength(2);
    expect(m.statsSnapshot().players.find((p) => p.name === 'A')?.kills).toBe(2);
  });
  it('marks unavailable old restore telemetry as incomplete', () => {
    const m = new MatchState(); m.reset('de_nuke'); m.restoreTo(5);
    expect(m.statsSnapshot().complete).toBe(false);
  });
  it('rejects inherited game modes', () => {
    for (const mode of ['toString', 'constructor', '__proto__']) expect(isGameMode(mode)).toBe(false);
    expect(() => buildLaunchArgs({ map: 'de_nuke', mode: 'toString' as never, network: 'lan', hostname: 'Test', rconPassword: 'synthetic', skinsEnabled: false })).toThrow(/game mode/);
  });
  it('persists the selected mode into stats snapshots', () => {
    const m = new MatchState(); m.reset('de_nuke', 'wingman');
    expect(m.statsSnapshot().mode).toBe('wingman');
  });
  it('respects explicit live lifecycle even at a winning score', () => expect(matchFinished([13, 7], false)).toBe(false));
  it('does not infer overtime results before the MR3 target', () => {
    for (const score of [[13, 12], [15, 13], [16, 15], [19, 18]]) expect(matchFinished(score)).toBe(false);
    for (const score of [[16, 14], [19, 17], [22, 20]]) expect(matchFinished(score)).toBe(true);
  });
  it('supports legacy wingman backups without assuming MR12', () => expect(matchFinished([9, 7], undefined, 'wingman')).toBe(true));
  it('does not infer deathmatch or casual completion from score', () => {
    expect(matchFinished([20, 1], undefined, 'deathmatch')).toBe(false);
    expect(matchFinished([13, 1], undefined, 'casual')).toBe(false);
  });
});

describe('package validation', () => {
  it('rejects traversal, drive paths and absolute paths before extraction', () => {
    for (const name of ['../escape', 'addons/../../escape', 'C:\\escape', '/escape', '\\escape', 'addons\\..\\escape']) expect(isSafeZipPath(name)).toBe(false);
    expect(isSafeZipPath('addons/counterstrikesharp/plugin.dll')).toBe(true);
  });
  it('rejects malformed hashes in the manifest', () => {
    expect(() => validateManifest({ metamod: '2.0.0-git1494', counterstrikesharp: '1.0.381', inventorySimulator: '3.8.3', verifiedAt: '2026-12-01', sha256: { metamod: 'not-a-hash' } })).toThrow(/SHA-256/);
  });
});

describe('spectator policy', () => {
  it('does not expose tactical data before it matures', () => {
    let now = 0; const m = new MatchState(() => now); const view = new PublicMatchView(() => now);
    view.capture(m.snapshot()); now = 1000;
    m.ingest('World triggered "Match_Start" on "de_nuke"\n"A<1><[U:1:1]><CT>" entered the game');
    view.capture(m.snapshot());
    expect(view.read(m.snapshot(), 30).players).toHaveLength(0);
    now = 31_000;
    expect(view.read(m.snapshot(), 30).players).toHaveLength(1);
  });
  it('keeps captured samples immutable', () => {
    let now = 1000; const m = new MatchState(); m.reset('de_nuke');
    const view = new PublicMatchView(() => now); const snap = m.snapshot(); view.capture(snap);
    snap.score.ct = 99; now = 31_000;
    expect(view.read(snap, 30).score.ct).toBe(0);
  });
  it('blocks series advancement while knife result is unconfirmed', () => {
    expect(seriesProgress({ format: 'bo3', series: [{ map: 'de_nuke', pickedBy: null, startsCt: null, knife: true, result: { winner: null, score: [13, 7], source: 'auto', at: 1 } }, { map: 'de_mirage', pickedBy: 0, startsCt: 0, knife: false }] }).next).toBeNull();
  });
});

describe('local authority', () => {
  const req = (host: string, origin?: string, remote = '127.0.0.1') => ({ headers: { host }, socket: { remoteAddress: remote, localAddress: '127.0.0.1' }, get: (name: string) => name === 'origin' ? origin : undefined }) as unknown as Request;
  it('allows a same-origin request to the host', () => expect(isTrustedHostRequest(req('localhost:3000', 'http://localhost:3000'))).toBe(true));
  it('rejects cross-origin admin requests', () => expect(isTrustedHostRequest(req('localhost:3000', 'https://untrusted.example'))).toBe(false));
  it('rejects rebinding hostnames even on loopback', () => expect(isTrustedHostRequest(req('untrusted.example'))).toBe(false));
  it('rejects LAN peers spoofing the localhost Host header', () => expect(isTrustedHostRequest(req('localhost:3000', undefined, '192.168.1.30'))).toBe(false));
  it('recognizes bare and bracketed IPv6 loopback', () => { expect(isOwnHostName('::1')).toBe(true); expect(isOwnHostName('[::1]:3000')).toBe(true); });
});

describe('A2S parsing', () => {
  it('reads a valid info response', () => {
    const packet = Buffer.concat([Buffer.from([255, 255, 255, 255, 0x49, 17]), Buffer.from('Fixture\0de_nuke\0csgo\0Counter-Strike 2\0'), Buffer.from([218, 2, 10, 12, 1, 100, 119, 0, 1])]);
    expect(parseA2SInfo(packet)).toEqual({ name: 'Fixture', map: 'de_nuke', players: 10, maxPlayers: 12, bots: 1 });
  });
  it('rejects truncated info packets', () => expect(() => parseA2SInfo(Buffer.from([255, 255, 255, 255, 0x49, 17, 65]))).toThrow(/Truncated/));
});
