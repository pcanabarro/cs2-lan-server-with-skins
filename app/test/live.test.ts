import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildLaunchArgs, toCommandLine } from '../src/core/launcher.js';
import { MatchState } from '../src/core/live/match.js';
import { parseLogLine } from '../src/core/live/parser.js';
import { createLiveApp, type SavedVeto } from '../src/server/live.js';
import { isOwnHostName, parseRoundLimits } from '../src/server/app.js';
import os from 'node:os';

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

  it('reads several flags from one pair of brackets, as CS2 writes them', () => {
    const line = '12/18/2026 - 14:28:34.123 - "nitron<2><[U:1:1001]><CT>" [-1045 -693 129] killed "Solman<0><BOT><TERRORIST>" [-533 -754 114] with "usp_silencer"';
    expect(parseLogLine(`${line} (headshot penetrated)`)).toMatchObject({ type: 'kill', headshot: true, flags: ['headshot', 'penetrated'] });
    expect(parseLogLine(`${line} (headshot) (throughsmoke)`)).toMatchObject({ headshot: true, flags: ['headshot', 'throughsmoke'] });
    expect(parseLogLine(line)).toMatchObject({ headshot: false, flags: [] });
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

  it('parses round limits from server_cvar lines and RCON answers', () => {
    expect(parseLogLine(ts('server_cvar: "mp_maxrounds" "4"'))).toEqual({ type: 'round_limit', cvar: 'mp_maxrounds', value: 4 });
    expect(parseRoundLimits('mp_maxrounds = 4\nmp_overtime_maxrounds = 6\n')).toEqual({ maxRounds: 4, otMaxRounds: 6 });
    expect(parseRoundLimits('Unknown command')).toEqual({ maxRounds: undefined, otMaxRounds: undefined });
    const m = new MatchState();
    expect(m.snapshot()).toMatchObject({ maxRounds: 24, otMaxRounds: 6 });
    const v = m.snapshot().version;
    expect(m.setRoundLimits({ maxRounds: 4 })).toBe(true);
    expect(m.setRoundLimits({ maxRounds: 4, otMaxRounds: 6 })).toBe(false);
    expect(m.setRoundLimits({ maxRounds: 0 })).toBe(false);
    expect(m.snapshot()).toMatchObject({ maxRounds: 4, version: v + 1 });
    m.ingest(ts('server_cvar: "mp_overtime_maxrounds" "8"'));
    expect(m.snapshot().otMaxRounds).toBe(8);
    expect(m.statsSnapshot()).toMatchObject({ maxRounds: 4, otMaxRounds: 8 });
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

  it('drops players that left without a log line, using the real player list', () => {
    const m = new MatchState();
    m.ingest(lines(`${A} entered the game`, `${B} entered the game`, '"Sox<7><BOT><CT>" entered the game'));
    m.syncPresent(['Nitron', 'Bot Kelvin']);
    expect(m.snapshot().players.map((p) => p.name).sort()).toEqual(['Bot Kelvin', 'Nitron']);
    // A later event about a hidden player brings them back.
    m.ingest(lines('"Sox<7><BOT><CT>" entered the game'));
    expect(m.snapshot().players.some((p) => p.name === 'Sox')).toBe(true);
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
    const args = buildLaunchArgs({ ...base, logUrl: 'http://127.0.0.1:3001/log/abc123' }, 'win32');
    expect(args.slice(-11)).toEqual(['+sv_lan', '1', '+log', 'on', '+mp_logdetail', '3', '+mp_logmoney', '1', '+logaddress_delall_http', '+logaddress_add_http', 'http://127.0.0.1:3001/log/abc123']);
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

  it('hides health and money on the public page unless the host turns them on', async () => {
    let show = false;
    const live = createLiveApp({ token: 't', liveUiDir, publicPolicy: () => ({ eventMode: false, spectatorDelaySeconds: 30, showHealthMoney: show }) });
    live.match.reset('de_mirage');
    live.match.ingest([
      ts('World triggered "Match_Start" on "de_mirage"'),
      ts('"Alice<2><[U:1:1]><CT>" entered the game'),
      ts('"Alice<2><[U:1:1]><CT>" money change 800+300 = $1100 (tracked)'),
    ].join('\n'));
    const server = live.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const hidden = await (await fetch(`${base}/api/live`)).json();
      expect(hidden.showHealthMoney).toBe(false);
      expect(hidden.players[0]).toMatchObject({ name: 'Alice', health: null, money: null });
      expect(live.match.snapshot().players[0].money).toBe(1100); // the host's own view keeps it
      show = true;
      const shown = await (await fetch(`${base}/api/live`)).json();
      expect(shown.showHealthMoney).toBe(true);
      expect(shown.players[0]).toMatchObject({ health: 100, money: 1100 });
    } finally {
      server.close();
    }
  });

  it('names the series team on each side, swapping at half time', async () => {
    const live = createLiveApp({ token: 't', liveUiDir });
    live.vetoHost.create({ format: 'bo1', pool: ['de_nuke', 'de_mirage'], teams: ['Pedro', 'Rafa'] });
    live.vetoHost.act({ action: 'ban', map: 'de_mirage' });
    live.vetoHost.act({ action: 'side', side: 'T' }); // Rafa chose T: Pedro starts CT on Nuke
    expect(live.teamNames()).toBeNull(); // no map yet
    live.match.reset('de_nuke');
    expect(live.teamNames()).toEqual({ ct: 'Pedro', t: 'Rafa' });
    live.match.setRoundLimits({ maxRounds: 4 });
    const lines = [ts('World triggered "Match_Start" on "de_nuke"')];
    for (let i = 1; i <= 2; i++) lines.push(ts('World triggered "Round_Start"'), ts(`Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "${i}") (T "0")`), ts('World triggered "Round_End"'));
    live.match.ingest(lines.join('\n'));
    expect(live.match.snapshot().round).toBe(3);
    expect(live.teamNames()).toEqual({ ct: 'Rafa', t: 'Pedro' }); // MR2: swapped after round 2
    live.match.reset('de_mirage');
    expect(live.teamNames()).toBeNull(); // not a series map
  });

  it('serves the veto read-only on the friends page; the host runs it through vetoHost', async () => {
    const live = createLiveApp({ token: 'secret123', liveUiDir });
    const server = live.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (url: string, body: unknown) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      expect(await (await fetch(`${base}/api/stats`)).json()).toEqual({ available: false });
      expect(await (await fetch(`${base}/api/veto`)).json()).toEqual({ eventMode: false, veto: null });
      // No way to create, claim, act or clear from the public page (not even from this PC: no panel attached).
      for (const url of ['/api/veto', '/api/veto/claim', '/api/veto/action', '/api/veto/captain', '/api/veto/load']) {
        expect((await post(url, { format: 'bo1', pool: ['de_mirage', 'de_nuke'], team: 0, action: 'ban', map: 'de_nuke' })).status).toBe(404);
      }
      expect((await fetch(`${base}/api/veto`, { method: 'DELETE' })).status).toBe(404);
      expect(live.getVeto()).toBeNull();

      expect(live.vetoHost.create({ format: 'bo3', pool: ['de_mirage'] })).toMatch(/at least 3/);
      expect(live.vetoHost.create({ format: 'bo1', pool: ['de_mirage', 'de_nuke'], teams: ['A', 'B'] })).toBeNull();
      expect(live.vetoHost.view()).toMatchObject({ status: 'running', current: { team: 0, action: 'ban' } });
      expect(live.vetoHost.act({ action: 'pick', map: 'de_nuke' })).toMatch(/must ban/);
      expect(live.vetoHost.act({ action: 'ban', map: 'de_nuke' })).toBeNull();
      expect(live.vetoHost.view()).toMatchObject({ remaining: ['de_mirage'], current: { team: 1, action: 'side', map: 'de_mirage' } });
      expect(live.vetoHost.act({ action: 'side', side: 'T' })).toBeNull();
      expect(live.vetoHost.act({ action: 'side', side: 'T' })).toMatch(/over/);
      const view = await (await fetch(`${base}/api/veto`)).json();
      expect(view.veto).toMatchObject({ status: 'done', series: [{ map: 'de_mirage', startsCt: 0 }] });
      expect(view).not.toHaveProperty('you');
      live.vetoHost.clear();
      expect((await (await fetch(`${base}/api/veto`)).json()).veto).toBeNull();
    } finally {
      server.close();
    }
  });

  it('records the series result at game over and saves the veto', async () => {
    const saved: (SavedVeto | null)[] = [];
    const live = createLiveApp({ token: 't', liveUiDir });
    live.setHooks({ saveVeto: async (v) => void saved.push(v ? structuredClone(v) : null) });
    const server = live.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      live.vetoHost.create({ format: 'bo3', pool: ['de_dust2', 'de_nuke', 'de_mirage'], teams: ['A', 'B'] });
      live.vetoHost.act({ action: 'pick', map: 'de_dust2' });
      live.vetoHost.act({ action: 'side', side: 'CT' }); // B starts CT on Dust2
      live.vetoHost.act({ action: 'pick', map: 'de_nuke' });
      live.vetoHost.act({ action: 'side', side: 'T' });
      live.vetoHost.act({ action: 'side', side: 'knife' });
      expect(live.vetoHost.view()).toMatchObject({ status: 'done', progress: { next: 0 } });
      // Dust2 ends 7:13 after 20 rounds: B is on T at the end, so B won 13-7.
      expect(live.recordResult('de_dust2', { ct: 7, t: 13 })).toBe(true);
      const view = await (await fetch(`${base}/api/veto`)).json();
      expect(view.veto.series[0].result).toMatchObject({ winner: 1, score: [7, 13] });
      expect(view.veto.progress).toMatchObject({ wins: [0, 1], next: 1 });
      await new Promise((r) => setTimeout(r, 20));
      expect(saved.at(-1)).toEqual({ state: expect.objectContaining({ id: live.getVeto()?.id }) });
      expect(saved.at(-1)?.state.series[0].result?.winner).toBe(1);
      expect(live.setResult(0, 0)).toBeNull();
      expect(live.getVeto()?.series[0].result).toMatchObject({ winner: 0, source: 'manual' });
    } finally {
      server.close();
    }
  });

  it('loads a veto saved by an older version (with captain tokens)', async () => {
    const live = createLiveApp({ token: 't', liveUiDir });
    live.vetoHost.create({ format: 'bo1', pool: ['de_mirage', 'de_nuke'], teams: ['A', 'B'] });
    const state = structuredClone(live.getVeto()!);
    const other = createLiveApp({ token: 't', liveUiDir });
    other.setHooks({ loadVeto: async () => ({ state, admin: 'a'.repeat(32), captains: [null, 'b'.repeat(32)] } as SavedVeto) });
    await new Promise((r) => setTimeout(r, 20));
    expect(other.getVeto()?.id).toBe(state.id);
    expect(other.vetoHost.act({ action: 'ban', map: 'de_nuke' })).toBeNull();
  });

  it('accepts only this PC\'s own names as the panel host', () => {
    expect(isOwnHostName('localhost:3000')).toBe(true);
    expect(isOwnHostName('127.0.0.1')).toBe(true);
    expect(isOwnHostName(os.hostname().toLowerCase())).toBe(true);
    expect(isOwnHostName(`${os.hostname()}.local`)).toBe(true);
    expect(isOwnHostName('evil.example.com')).toBe(false);
    expect(isOwnHostName(undefined)).toBe(false);
  });

  it('counts map loads and warmup starts (the app sets its warmup then)', () => {
    const m = new MatchState();
    const before = m.snapshot().mapLoads;
    m.ingest([ts('Started map "de_nuke" (CRC "1")'), ts('World triggered "Warmup_Start"')].join('\n'));
    expect(m.snapshot().mapLoads).toBe(before + 2);
  });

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
      const page = await fetch(`${base}/`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('Join server');
      expect((await fetch(`${base}/live`, { redirect: 'manual' })).headers.get('location')).toBe('/');
      expect((await fetch(`${base}/live-assets/live.js`)).status).toBe(200);
      expect((await fetch(`${base}/live-assets/../app.js`)).status).toBe(404);
      expect((await fetch(`${base}/api/status`)).status).toBe(404);
      expect((await fetch(`${base}/api/rcon`, { method: 'POST' })).status).toBe(404);
    });
  });
});

describe('join page API', () => {
  it('reports the server and a steam://connect link, without the provider it says unavailable', async () => {
    const liveUiDir = path.resolve(__dirname, '..', 'ui', 'live');
    const { app, setServerInfo } = createLiveApp({ token: 't0ken', liveUiDir });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect(await (await fetch(`${base}/api/server`)).json()).toEqual({ available: false });
      setServerInfo(async () => ({
        online: true, hostname: 'Nitron LAN', map: 'de_mirage', mode: 'Competitive', network: 'lan', port: 27015, players: 2, bots: 0, names: ['a', 'b'],
      }));
      const info = await (await fetch(`${base}/api/server`)).json();
      expect(info).toMatchObject({ available: true, online: true, hostname: 'Nitron LAN', players: 2 });
      // Opened from this PC (loopback): falls back to a LAN address so friends can use the same link.
      expect(info.address).toMatch(/^\d+\.\d+\.\d+\.\d+:27015$/);
      expect(info.steamUrl).toBe(`steam://connect/${info.address}`);
      expect(info.console).toBe(`connect ${info.address}`);
    } finally {
      server.close();
    }
  });

  it('internet mode: Join uses the public IP, LAN visitors also get the LAN address', async () => {
    const liveUiDir = path.resolve(__dirname, '..', 'ui', 'live');
    let pub: string | null = '203.0.113.7';
    const { app, setServerInfo } = createLiveApp({ token: 't0ken', liveUiDir, publicIp: async () => pub });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const info = { online: true, hostname: 'H', map: 'de_dust2', mode: 'Competitive', port: 27015, players: 0, bots: 0, names: [] };
    try {
      setServerInfo(async () => ({ ...info, network: 'internet' as const }));
      let res = await (await fetch(`${base}/api/server`)).json();
      expect(res.address).toBe('203.0.113.7:27015');
      expect(res.steamUrl).toBe('steam://connect/203.0.113.7:27015');
      expect(res.console).toBe('connect 203.0.113.7:27015');
      // Loopback counts as the host's own network: the LAN address is offered too (no NAT hairpin needed).
      expect(res.lanAddress).toMatch(/^\d+\.\d+\.\d+\.\d+:27015$/);

      pub = null;
      res = await (await fetch(`${base}/api/server`)).json();
      expect(res.address).not.toContain('203.0.113.7');
      expect(res.publicUnavailable).toBe(true);

      pub = '203.0.113.7';
      setServerInfo(async () => ({ ...info, network: 'lan' as const }));
      res = await (await fetch(`${base}/api/server`)).json();
      expect(res.address).not.toContain('203.0.113.7');
      expect(res.lanAddress).toBeUndefined();
    } finally {
      server.close();
    }
  });

  it('serves the panel at /config for this PC only', async () => {
    const liveUiDir = path.resolve(__dirname, '..', 'ui', 'live');
    const panelUiDir = path.resolve(__dirname, '..', 'ui');
    const { app, setPanel } = createLiveApp({ token: 't0ken', liveUiDir });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      // No panel yet (or a visitor without the password): the login page, never the panel.
      const login = await fetch(`${base}/config`);
      expect(login.status).toBe(200);
      expect(await login.text()).toContain('loginForm');
      const panel = (await import('express')).default();
      panel.get('/api/status', (_req, res) => res.json({ ok: true }));
      setPanel(panel, panelUiDir);
      const page = await fetch(`${base}/config`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('tab-settings');
      expect(await (await fetch(`${base}/api/status`)).json()).toEqual({ ok: true });
      // The friends page keeps its own routes.
      expect((await fetch(`${base}/api/live`)).status).toBe(200);
    } finally {
      server.close();
    }
  });

  it('recognizes requests from this PC, also through its LAN address', async () => {
    const { isFromThisPc, lanAddresses } = await import('../src/server/live.js');
    expect(isFromThisPc('127.0.0.1', '127.0.0.1')).toBe(true);
    expect(isFromThisPc('::ffff:192.168.0.20', '::ffff:192.168.0.20')).toBe(true);
    const own = lanAddresses()[0];
    if (own) expect(isFromThisPc(`::ffff:${own}`, `::ffff:${own}`)).toBe(true);
    expect(isFromThisPc('203.0.113.9', '192.168.0.20')).toBe(false);
    expect(isFromThisPc(undefined, undefined)).toBe(false);
  });

  it('builds friend URLs without a port on 80', async () => {
    const { liveUrls, livePortCandidates } = await import('../src/server/live.js');
    expect(liveUrls(80)[0]).toMatch(/^http:\/\/[^/:]+\.local\/$/);
    expect(liveUrls(3001)[0]).toMatch(/\.local:3001\/$/);
    expect(livePortCandidates(undefined)).toEqual([80, 3001]);
    expect(livePortCandidates('3101')).toEqual([3101]);
  });
});

/** fetch() drops a custom Host header: plain http.request sends it (a friend's browser asks for "lan"). */
async function rawRequest(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const http = await import('node:http');
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((resolve, reject) => {
    const req = http.request(url, { method: init.method ?? 'GET', headers: init.headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(init.body);
  });
}

describe('remote admin', () => {
  it('opens the panel to other PCs only after the admin password', async () => {
    const { createLiveApp: create, ADMIN_COOKIE } = await import('../src/server/live.js');
    const { isPanelRequest } = await import('../src/server/security.js');
    const liveUiDir = path.resolve(__dirname, '..', 'ui', 'live');
    let adminPassword = 'correct horse';
    const { app, setPanel } = create({ token: 't0ken', liveUiDir, adminPassword: () => adminPassword });
    const panel = (await import('express')).default();
    panel.use((req, res, next) => (isPanelRequest(req) ? next() : res.status(403).json({ error: 'Forbidden host' })));
    panel.get('/api/status', (_req, res) => res.json({ ok: true }));
    setPanel(panel, path.resolve(__dirname, '..', 'ui'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // A Host header that is not this PC: what a friend's browser sends (the socket is loopback in tests).
    const remote = { Host: 'friend-box.example' };
    const fetch = rawRequest;
    const login = (password: string, headers: Record<string, string> = {}) => rawRequest(`${base}/api/admin/login`, {
      method: 'POST', headers: { ...remote, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ password }),
    });
    try {
      expect((await fetch(`${base}/config`, { headers: remote })).text).toContain('loginForm');
      expect((await fetch(`${base}/api/status`, { headers: remote })).status).toBe(404);
      expect((await login('wrong')).status).toBe(401);
      expect((await login('correct horse', { Origin: 'http://evil.example' })).status).toBe(403);
      const ok = await login('correct horse');
      expect(ok.status).toBe(200);
      const setCookie = String(ok.headers['set-cookie'] ?? '');
      const cookie = setCookie.split(';')[0];
      expect(cookie.startsWith(`${ADMIN_COOKIE}=`)).toBe(true);
      expect(setCookie).toMatch(/HttpOnly/);
      const authed = { ...remote, Cookie: cookie };
      expect((await fetch(`${base}/config`, { headers: authed })).text).toContain('tab-settings');
      expect(JSON.parse((await fetch(`${base}/api/status`, { headers: authed })).text)).toEqual({ ok: true });
      expect((await fetch(`${base}/api/status`, { headers: { ...authed, Origin: 'http://evil.example' } })).status).toBe(404);
      expect(JSON.parse((await fetch(`${base}/api/admin/session`, { headers: authed })).text)).toEqual({ admin: true, host: false });
      // Changing the password on the host ends the open sessions; without one, remote admin is off.
      adminPassword = 'another one';
      expect((await fetch(`${base}/api/status`, { headers: authed })).status).toBe(404);
      adminPassword = '';
      expect((await fetch(`${base}/api/status`, { headers: authed })).status).toBe(404);
      const off = await login('correct horse');
      expect(off.status).toBe(401);
      expect(off.text).toContain('Remote admin is off');
      adminPassword = 'correct horse';
      authed.Cookie = String((await login('correct horse')).headers['set-cookie']).split(';')[0];
      expect((await fetch(`${base}/api/status`, { headers: authed })).status).toBe(200);
      await fetch(`${base}/api/admin/logout`, { method: 'POST', headers: authed });
      expect((await fetch(`${base}/api/status`, { headers: authed })).status).toBe(404);
      // Brute force: locked out after 10 failures from the same address.
      for (let i = 0; i < 10; i++) await login('nope');
      expect((await login('correct horse')).status).toBe(429);
    } finally {
      server.close();
    }
  });

  it('shows "connect lan" when the page was opened by name', async () => {
    const { hostNameOf } = await import('../src/server/live.js');
    expect(hostNameOf('lan')).toBe('lan');
    expect(hostNameOf('LAN.local:80')).toBe('lan.local');
    expect(hostNameOf('192.168.0.105')).toBeNull();
    expect(hostNameOf('localhost:3000')).toBeNull();
    expect(hostNameOf('[::1]:80')).toBeNull();
    expect(hostNameOf(undefined)).toBeNull();
  });

  it('knows the short names of the skins site', async () => {
    const { isSkinsHost } = await import('../src/server/live.js');
    for (const host of ['skin', 'skin.lan', 'skin.local', 'SKINS.local:80']) expect(isSkinsHost(host)).toBe(true);
    for (const host of ['lan', 'lan.local', '192.168.0.105', 'skin.lan.evil.com', undefined]) expect(isSkinsHost(host)).toBe(false);
  });
});

describe('late joiners, team names and flash assists', () => {
  const lines = (...msgs: string[]) => msgs.map(ts).join('\n');
  const started = (clock: { t: number }) => {
    const m = new MatchState(() => clock.t);
    m.reset('de_dust2', 'competitive');
    m.ingest(lines('World triggered "Match_Start" on "de_dust2"', `${A} entered the game`, `${B} entered the game`, 'World triggered "Round_Start"'));
    return m;
  };
  const alive = (m: MatchState, name: string) => m.snapshot().players.find((p) => p.name === name)?.alive;

  it('shows who joins a running round as dead until the next one', () => {
    const m = started({ t: 1000 });
    expect(alive(m, 'Nitron')).toBe(true);
    m.ingest(lines('"Late<9><[U:1:1009]><>" entered the game'));
    m.ingest(lines('"Late<9><[U:1:1009]>" switched from team <Unassigned> to <CT>'));
    expect(alive(m, 'Late')).toBe(false);
    m.ingest(lines('World triggered "Round_Start"'));
    expect(alive(m, 'Late')).toBe(true);
  });

  it('keeps players alive when they join between rounds', () => {
    const m = started({ t: 1000 });
    m.ingest(lines('Team "CT" triggered "SFUI_Notice_CTs_Win" (CT "1") (T "0")', '"Late<9><[U:1:1009]>" switched from team <Unassigned> to <CT>'));
    expect(alive(m, 'Late')).toBe(true);
  });

  it('follows the radar only when it disagrees for a while', () => {
    const clock = { t: 1000 };
    const m = started(clock);
    const frame = [{ userId: 2, alive: true }, { userId: 3, alive: false }];
    m.syncAlive('de_dust2', frame);
    clock.t += 500;
    m.syncAlive('de_dust2', frame);
    expect(alive(m, 'Bot Kelvin')).toBe(true);
    clock.t += 1200;
    m.syncAlive('de_dust2', frame);
    expect(alive(m, 'Bot Kelvin')).toBe(false);
    expect(alive(m, 'Nitron')).toBe(true);
    // Missing from the frame = no body. Another map or an empty frame says nothing.
    for (const [map, f] of [['de_nuke', [{ userId: 3, alive: true }]], ['de_dust2', []]] as const) {
      m.syncAlive(map, f); clock.t += 5000; m.syncAlive(map, f);
    }
    expect(alive(m, 'Nitron')).toBe(true);
    m.syncAlive('de_dust2', [{ userId: 3, alive: true }]); clock.t += 1600; m.syncAlive('de_dust2', [{ userId: 3, alive: true }]);
    expect(alive(m, 'Nitron')).toBe(false);
    expect(alive(m, 'Bot Kelvin')).toBe(true);
  });

  it('marks the kill of a flash assist, logged before or after it', () => {
    const clock = { t: 1000 };
    const m = started(clock);
    const kill = `${A} ${POS} killed ${B} ${POS} with "ak47" (throughsmoke)`;
    const flash = `${C} flash-assisted killing ${B}`;
    m.ingest(lines(kill, flash));
    expect(m.snapshot().killFeed[0].flags).toEqual(['throughsmoke', 'flashassist']);
    clock.t += 60_000;
    m.ingest(lines(flash, kill));
    expect(m.snapshot().killFeed[0].flags).toEqual(['throughsmoke', 'flashassist']);
    clock.t += 60_000;
    m.ingest(lines(kill));
    expect(m.snapshot().killFeed[0].flags).toEqual(['throughsmoke']);
  });

  it('shows the team names set in the game when there is no series', () => {
    const live = createLiveApp({ port: 0, token: 't', liveUiDir: '.' } as Parameters<typeof createLiveApp>[0]);
    live.match.reset('de_dust2');
    expect(live.teamNames()).toBeNull();
    live.match.ingest(lines('MatchStatus: Team playing "CT": Time <b>A</b>', 'MatchStatus: Team playing "TERRORIST": Time B'));
    expect(live.teamNames()).toEqual({ ct: 'Time bAb', t: 'Time B' });
    live.match.ingest(lines('MatchStatus: Team playing "CT": Time B', 'MatchStatus: Team "TERRORIST" is unset.'));
    expect(live.teamNames()).toEqual({ ct: 'Time B', t: 'Terrorists' });
  });
});
