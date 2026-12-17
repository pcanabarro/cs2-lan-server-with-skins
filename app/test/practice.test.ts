import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const context = vm.createContext({}) as { parsePractice: (out: string) => string[] | null; practiceMode: (on: string[]) => string };
vm.runInContext(fs.readFileSync(path.resolve('ui/cheats.js'), 'utf8'), context);
/** The practice settings a preset cfg leaves on. */
const preset = (name: string) => [...context.parsePractice(fs.readFileSync(path.resolve('..', 'cfg', `${name}.cfg`), 'utf8').replace(/^(\w+) (\S+)\s*$/gm, '$1 = $2'))!];

describe('practice settings notice', () => {
  it('reads booleans and numbers, ignoring other cvars', () => {
    expect([...context.parsePractice('sv_cheats = true\n\nmp_buy_anywhere = 1\nsv_infinite_ammo = 0\nmp_warmup_items_nocost = false\nmp_maxrounds = 24\n')!]).toEqual(['sv_cheats', 'mp_buy_anywhere']);
    expect(context.parsePractice('')).toBeNull();
  });

  it('names the mode each shipped preset leaves the server in', () => {
    expect(context.practiceMode(preset('nades'))).toBe('Nades practice');
    expect(context.practiceMode(preset('warmup'))).toBe('Warmup deathmatch');
    expect(preset('lan')).toEqual([]);
    expect(context.practiceMode([])).toBe('Normal match');
    expect(context.practiceMode(['sv_cheats'])).toBe('Custom');
  });

  it('has one switch, and no on/off button pair, for every practice setting', () => {
    const html = fs.readFileSync(path.resolve('ui/index.html'), 'utf8');
    const switches = [...html.matchAll(/data-toggle="(\w+)" data-on="[1-9]"/g)].map((m) => m[1]);
    expect(new Set(switches).size).toBe(switches.length);
    for (const name of vm.runInContext('Object.keys(PRACTICE_CVARS)', context as vm.Context) as string[]) expect(switches).toContain(name);
    const i18n = fs.readFileSync(path.resolve('ui/live/i18n.js'), 'utf8');
    for (const [, label] of html.matchAll(/data-toggle="[^>]*>([^<]+)</g)) expect(i18n).toContain(`'${label}':`);
    // "LAN party (match)" turns every one of them off.
    const lan = fs.readFileSync(path.resolve('..', 'cfg', 'lan.cfg'), 'utf8');
    for (const name of vm.runInContext('Object.keys(PRACTICE_CVARS)', context as vm.Context) as string[]) expect(lan).toMatch(new RegExp(`^${name} 0\\s*$`, 'm'));
    for (const [, name] of html.matchAll(/data-with="(\w+)"/g)) expect(lan).toMatch(new RegExp(`^${name} 0\\s*$`, 'm'));
    expect(html).not.toMatch(/data-rcon="\w+ 0"/);
  });
});
