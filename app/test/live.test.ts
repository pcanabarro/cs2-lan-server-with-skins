import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildLaunchArgs, toCommandLine } from '../src/core/launcher.js';
import { MatchState } from '../src/core/live/match.js';
import { parseLogLine } from '../src/core/live/parser.js';
import { createLiveApp } from '../src/server/live.js';

const ts = (msg: string) => `11/30/2026 - 20:15:01.123 - ${msg}`;
const A = '"Nitron<2><[U:1:1001]><CT>"';
const B = '"Bot Kelvin<3><BOT><TERRORIST>"';
const C = '"Friend<4><[U:1:1002]><TERRORIST>"';
const POS = '[100 200 -50]';

describe('log parser', () => {
  it('parses CS2 HTTP and legacy file prefixes', () => {
    expect(parseLogLine(ts('World triggered "Round_Start"'))).toEqual({ type: 'round_start' });
    expect(parseLogLine('L 11/30/2026 - 20:15:01: World triggered "Round_Start"')).toEqual({ type: 'round_start' });
  });

  it('parses a headshot kill with positions and flags', () => {
    const e = parseLogLine(ts(`${A} ${POS} killed ${B} ${POS} with "ak47" (headshot) (penetrated)`));
    expect(e).toMatchObject({ type: 'kill', weapon: 'ak47', headshot: true, flags: ['headshot', 'penetrated'] });
    if (e?.type !== 'kill') throw new Error();
    expect(e.attacker).toEqual({ name: 'Nitron', userId: 2, steamId: '[U:1:1001]', team: 'CT' });
    expect(e.victim).toMatchObject({ name: 'Bot Kelvin', steamId: 'BOT', team: 'T' });
  });

  it('parses damage, assists, team switches, money and round results', () => {
    expect(parseLogLine(ts(`${A} ${POS} attacked ${C} ${POS} with "m4a1" (damage "27") (damage_armor "3") (health "73") (armor "97") (hitgroup "chest")`)))
      .toMatchObject({ type: 'damage', damage: 27, health: 73, hitgroup: 'chest' });
    expect(parseLogLine(ts(`${A} flash-assisted killing ${C}`))).toMatchObject({ type: 'assist', flash: true });
    expect(parseLogLine(ts('"Friend<4><[U:1:1002]><Unassigned>" switched from team <Unassigned> to <TERRORIST>')))
      .toMatchObject({ type: 'team_switch', to: 'T' });
    expect(parseLogLine(ts(`${A} money change 800-200 = $600 (tracked) (purchase: weapon_flashbang)`))).toMatchObject({ type: 'money', money: 600 });
    expect(parseLogLine(ts('Team "CT" triggered "SFUI_Notice_Bomb_Defused" (CT "3") (T "1")'))).toEqual({ type: 'team_win', team: 'CT', reason: 'SFUI_Notice_Bomb_Defused', ct: 3, t: 1 });
    expect(parseLogLine(ts(`${C} triggered "Planted_The_Bomb" at bombsite B`))).toMatchObject({ type: 'bomb', action: 'planted', site: 'B' });
    expect(parseLogLine(ts('World triggered "Match_Start" on "de_mirage"'))).toEqual({ type: 'match_start', map: 'de_mirage' });
    expect(parseLogLine(ts('Game Over: competitive mg_active de_mirage score 13:7 after 41 min'))).toMatchObject({ type: 'game_over', ct: 13, t: 7 });
  });

  it('parses the real CS2 team-switch line, which has no team field', () => {
    // Captured from a CS2 1.42 dedicated server.
    expect(parseLogLine('12/01/2026 - 19:48:33.003 - "Trapper<6><BOT>" switched from team <Unassigned> to <CT>'))
      .toEqual({ type: 'team_switch', player: { name: 'Trapper', userId: 6, steamId: 'BOT', team: 'NONE' }, from: 'NONE', to: 'CT' });
    expect(parseLogLine('12/01/2026 - 19:48:33.003 - "Trapper<6><BOT><>" entered the game')).toMatchObject({ type: 'entered' });
    expect(parseLogLine('12/01/2026 - 19:51:29.369 - Team "TERRORIST" scored "0" with "5" players')).toEqual({ type: 'team_score', team: 'T', score: 0 });
  });

  it('ignores unknown lines', () => {
    expect(parseLogLine(ts('server cvars start'))).toBeNull();
    expect(parseLogLine('garbage')).toBeNull();
  });
});

describe('match state', () => {
  const lines = (...msgs: string[]) => msgs.map(ts).join('\n');

  it('drops warmup frags at Match_Start and builds the scoreboard', () => {
    const m = new MatchState(() => 1000);
    m.reset('de_mirage');
    m.ingest(lines(`${A} ${POS} killed ${B} ${POS} with "ak47"`)); // warmup
    m.ingest(lines(
      'World triggered "Match_Start" on "de_mirage"',
      'World triggered "Round_Start"',
      `${A} ${POS} attacked ${C} ${POS} with "ak47" (damage "110") (damage_armor "0") (health "0") (armor "0") (hitgroup "head")`,
      `${A} ${POS} killed ${C} ${POS} with "ak47" (headshot)`,
      `${A} ${POS} attacked ${B} ${POS} with "ak47" (damage "40") (damage_armor "0") (health "60") (armor "0") (hitgroup "chest")`,
      `${A} ${POS} attacked ${B} ${POS} with "ak47" (damage "80") (damage_armor "0") (health "0") (armor "0") (hitgroup "chest")`,
      `${C} assisted killing ${B}`,
      `${A} ${POS} killed ${B} ${POS} with "ak47"`,
      'Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")',
      'World triggered "Round_End"',
    ));
    const s = m.snapshot();
    expect(s.phase).toBe('live');
    expect(s.score).toEqual({ ct: 1, t: 0 });
    expect(s.rounds).toEqual([{ round: 1, winner: 'CT', reason: 'elimination' }]);
    const nitron = s.players.find((p) => p.name === 'Nitron')!;
    // 100 (capped from 110) + 40 + 60 (capped from 80) over 1 round
    expect(nitron).toMatchObject({ kills: 2, deaths: 0, headshots: 1, hsPercent: 50, damage: 200, adr: 200 });
    expect(s.players.find((p) => p.name === 'Friend')).toMatchObject({ deaths: 1, assists: 1, alive: false });
    expect(s.players.find((p) => p.name === 'Bot Kelvin')).toMatchObject({ bot: true, kills: 0, deaths: 1 });
    expect(s.killFeed[0]).toMatchObject({ attacker: 'Nitron', victim: 'Bot Kelvin', weapon: 'ak47' });
    expect(s.topFragger).toBe('Nitron');
    expect(JSON.stringify(s)).not.toContain('U:1:'); // no SteamIDs on the public page
  });

  it('revives everyone on round start and tracks the bomb', () => {
    const m = new MatchState();
    m.ingest(lines(`${A} ${POS} killed ${C} ${POS} with "awp"`, `${C} triggered "Planted_The_Bomb" at bombsite A`));
    expect(m.snapshot().bomb).toEqual({ planted: true, site: 'A' });
    m.ingest(lines('World triggered "Round_Start"'));
    const s = m.snapshot();
    expect(s.bomb.planted).toBe(false);
    expect(s.players.every((p) => p.alive)).toBe(true);
  });

  it('counts team kills as -1', () => {
    const m = new MatchState();
    m.ingest(lines(`"Friend<4><[U:1:1002]><TERRORIST>" ${POS} killed "Mate<5><[U:1:1003]><TERRORIST>" ${POS} with "glock"`));
    expect(m.snapshot().players.find((p) => p.name === 'Friend')!.kills).toBe(-1);
  });

  it('takes the score from the round_stats JSON block', () => {
    const m = new MatchState();
    m.ingest(lines(
      'JSON_BEGIN{',
      '"name": "round_stats",',
      '"round_number" : "8",',
      '"score_t" : "3",',
      '"score_ct" : "5",',
      '"map" : "de_inferno",',
      '"players" : {',
      '}}JSON_END',
    ));
    expect(m.snapshot()).toMatchObject({ score: { ct: 5, t: 3 }, map: 'de_inferno' });
  });

  it('notifies listeners and bumps the version', () => {
    const m = new MatchState();
    let calls = 0;
    m.onChange(() => calls++);
    const v = m.snapshot().version;
    m.ingest(lines('World triggered "Round_Start"', 'nothing useful'));
    expect(calls).toBe(1);
    expect(m.snapshot().version).toBe(v + 1);
  });
});

describe('launcher log args', () => {
  const base = { map: 'de_mirage', mode: 'competitive' as const, network: 'lan' as const, hostname: 'LAN', rconPassword: 'pw', skinsEnabled: true };

  it('enables HTTP logging after everything else and quotes the URL', () => {
    const args = buildLaunchArgs({ ...base, logUrl: 'http://127.0.0.1:3001/log/abc123' });
    expect(args.slice(-9)).toEqual(['+sv_lan', '1', '+log', 'on', '+mp_logdetail', '3', '+logaddress_delall_http', '+logaddress_add_http', 'http://127.0.0.1:3001/log/abc123']);
    expect(toCommandLine(args)).toContain('+logaddress_add_http "http://127.0.0.1:3001/log/abc123"');
  });

  it('rejects log URLs that are not the local endpoint', () => {
    expect(() => buildLaunchArgs({ ...base, logUrl: 'http://evil.example/log/x' })).toThrow(/log URL/);
  });
});

describe('live server', () => {
  const liveUiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'live');

  async function withServer(fn: (base: string, match: MatchState) => Promise<void>) {
    const { app, match } = createLiveApp({ token: 'secret123', liveUiDir });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      await fn(base, match);
    } finally {
      server.close();
    }
  }

  it('accepts logs only with the right token', async () => {
    await withServer(async (base, match) => {
      const body = ts('World triggered "Match_Start" on "de_nuke"');
      expect((await fetch(`${base}/log/wrong`, { method: 'POST', body })).status).toBe(403);
      expect(match.snapshot().map).toBeNull();
      expect((await fetch(`${base}/log/secret123`, { method: 'POST', body })).status).toBe(200);
      const snap = await (await fetch(`${base}/api/live`)).json();
      expect(snap).toMatchObject({ map: 'de_nuke', phase: 'live' });
    });
  });

  it('serves the scoreboard page but not the control panel', async () => {
    await withServer(async (base) => {
      const page = await fetch(`${base}/live`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('Live Scoreboard');
      expect((await fetch(`${base}/live-assets/live.js`)).status).toBe(200);
      expect((await fetch(`${base}/live-assets/../app.js`)).status).toBe(404);
      expect((await fetch(`${base}/api/status`)).status).toBe(404);
      expect((await fetch(`${base}/api/rcon`, { method: 'POST' })).status).toBe(404);
    });
  });
});
