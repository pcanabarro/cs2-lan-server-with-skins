import { describe, expect, it } from 'vitest';
import { KnifeController, knifeEndCommand, knifeStartCommand, parseCvars, winnersOnCt } from '../src/core/knife.js';
import { MatchState } from '../src/core/live/match.js';
import { createVeto, parseSetup, setKnifeSide, type VetoSetup } from '../src/core/veto.js';

const ts = (msg: string) => `12/04/2026 - 20:15:01.123 - ${msg}`;
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('knife round', () => {
  it('reads and restores the cvars it changes, never echoing unsafe values', () => {
    const saved = parseCvars('mp_maxmoney = 16000\nmp_ct_default_secondary = weapon_usp_silencer\nmp_ct_default_primary = \nmp_startmoney = 800; quit\nsv_cheats = 1\n');
    expect(saved).toEqual({ mp_maxmoney: '16000', mp_ct_default_secondary: 'weapon_usp_silencer', mp_ct_default_primary: '' });
    expect(knifeStartCommand()).toMatch(/mp_maxmoney "0".*mp_warmup_end; mp_restartgame 1$/);
    const end = knifeEndCommand(saved, true, { ct: 'Pedro', t: 'Rafa' });
    expect(end).toMatch(/^mp_unpause_match; mp_swapteams; /);
    expect(end).toContain('mp_ct_default_secondary "weapon_usp_silencer"');
    expect(end).toContain('mp_startmoney "800"'); // fallback for what the server did not answer safely
    expect(end).toMatch(/mp_teamname_1 "Pedro"; mp_teamname_2 "Rafa"; mp_restartgame 3$/);
    expect(winnersOnCt('CT', 'stay')).toBe(true);
    expect(winnersOnCt('CT', 'switch')).toBe(false);
    expect(winnersOnCt('T', 'switch')).toBe(true);
  });

  it('runs the round, pauses after it and waits for the choice', async () => {
    const match = new MatchState();
    match.reset('de_nuke');
    const sent: string[] = [];
    let now = 1_000;
    const knife = new KnifeController({ match, now: () => now, rcon: async (c) => { sent.push(c); return c.startsWith('mp_ct_default_primary;') ? 'mp_maxmoney = 16000\n' : ''; } });
    await knife.start();
    expect(knife.state).toMatchObject({ phase: 'starting', map: 'de_nuke' });
    await expect(knife.start()).rejects.toThrow(/already/);
    await expect(knife.choose('stay', null)).rejects.toThrow(/No knife round/);
    match.ingest(ts('World triggered "Match_Start" on "de_nuke"'));
    expect(knife.state?.phase).toBe('running');
    match.ingest([ts('World triggered "Round_Start"'), ts('Team "TERRORIST" triggered "SFUI_Notice_Terrorists_Win" (CT "0") (T "1")'), ts('World triggered "Round_End"')].join('\n'));
    await tick();
    expect(knife.state).toMatchObject({ phase: 'choose', winner: 'T' });
    expect(sent.at(-1)).toBe('mp_pause_match');
    now = 5_000;
    const done = await knife.choose('switch', { ct: 'Rafa', t: 'Pedro' });
    expect(done).toMatchObject({ winnersOnCt: true, map: 'de_nuke', from: 1_000, to: 5_000 });
    expect(sent.at(-1)).toMatch(/mp_swapteams; .*mp_maxmoney "16000".*mp_teamname_1 "Rafa"/);
    expect(knife.state).toBeNull();
  });

  it('drops the knife round when the map changes, and cancels back to warmup', async () => {
    const match = new MatchState();
    match.reset('de_nuke');
    const sent: string[] = [];
    const knife = new KnifeController({ match, rcon: async (c) => { sent.push(c); return ''; } });
    await knife.start();
    match.ingest(ts('Loading map "de_mirage"'));
    expect(knife.state).toBeNull();
    match.reset('de_nuke');
    await knife.start();
    expect(await knife.cancel()).toMatchObject({ map: 'de_nuke' });
    expect(sent.at(-1)).toMatch(/^mp_unpause_match; .*mp_warmup_start$/);
  });

  it('sets the starting side of an undecided knife map in the series', () => {
    const v = createVeto(parseSetup({ format: 'bo1', pool: ['de_nuke'], teams: ['Pedro', 'Rafa'] }) as VetoSetup);
    expect(v.series[0]).toMatchObject({ map: 'de_nuke', startsCt: null });
    // Make it a knife map (the side step chose knife).
    v.steps[v.steps.length - 1] = { ...v.steps[v.steps.length - 1], done: true, side: 'knife' };
    v.series[0].knife = true;
    expect(setKnifeSide(v, 'de_nuke', 1)).toBe(true);
    expect(v.series[0]).toMatchObject({ startsCt: 1, knife: true });
    expect(setKnifeSide(v, 'de_nuke', 0)).toBe(false); // already decided
  });
});
