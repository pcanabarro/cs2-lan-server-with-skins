import { describe, expect, it } from 'vitest';
import { newLogLines, parseArgs, renderUnit, settingPatch } from '../src/cli/args.js';

describe('cli args', () => {
  it('splits positionals, switches and value flags', () => {
    expect(parseArgs(['start', 'de_nuke', '--mode', 'wingman', '--internet', '--network=lan', '-f', '-n', '50'])).toEqual({
      positional: ['start', 'de_nuke'], flags: { mode: 'wingman', internet: true, network: 'lan', f: true, n: '50' },
    });
  });
  it('keeps everything after -- as positionals (rcon arguments)', () => {
    expect(parseArgs(['rcon', '--', 'say', '--hi']).positional).toEqual(['rcon', 'say', '--hi']);
  });
});

describe('cli config', () => {
  it('maps keys to panel fields with typed values', () => {
    expect(settingPatch('skins', 'off')).toEqual({ skinsEnabled: false });
    expect(settingPatch('mode', 'Deathmatch')).toEqual({ mode: 'deathmatch' });
    expect(settingPatch('language', 'pt-br')).toEqual({ language: 'pt-BR' });
    expect(settingPatch('spectator-delay', '90')).toEqual({ spectatorDelaySeconds: 90 });
    expect(settingPatch('hostname', ' My LAN ')).toEqual({ hostname: 'My LAN' });
    expect(settingPatch('gslt', 'none')).toEqual({ gslt: null });
    expect(settingPatch('server-password', 'none')).toEqual({ serverPassword: '' });
    expect(settingPatch('server-password', 'abc')).toEqual({ serverPassword: 'abc' });
  });
  it('rejects unknown keys and bad values', () => {
    expect(() => settingPatch('nope', 'x')).toThrow(/Unknown setting/);
    expect(() => settingPatch('network', 'wan')).toThrow(/lan, internet/);
    expect(() => settingPatch('plugins', 'maybe')).toThrow(/on or off/);
    expect(() => settingPatch('backup-keep', '-1')).toThrow(/whole number/);
  });
});

describe('cli setup log', () => {
  it('prints only lines after the last one shown', () => {
    expect(newLogLines(['a', 'b'], null, 0)).toEqual(['a', 'b']);
    expect(newLogLines(['a', 'b', 'c'], 'b', 2)).toEqual(['c']);
    expect(newLogLines(['x'], 'c', 3)).toEqual(['x']); // a new job started
  });
});

describe('cli service unit', () => {
  it('uses absolute paths and keeps CS2 alive when the app stops', () => {
    const unit = renderUnit('/srv/lan/app', '/usr/bin/node', 3000);
    expect(unit).toContain('WorkingDirectory=/srv/lan/app');
    expect(unit).toContain('ExecStart=/usr/bin/node dist/server/standalone.js');
    expect(unit).toContain('KillMode=process');
  });
});
