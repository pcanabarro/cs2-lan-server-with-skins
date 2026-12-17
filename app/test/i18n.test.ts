import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

type I18n = { t: (s: string) => string; lang: () => string; locale: () => string };

/** Loads ui/live/i18n.js in a fake browser with the given stored language. */
function load(stored: string | null): I18n {
  const store = new Map<string, string>(stored ? [['lanhost-lang', stored]] : []);
  const window: Record<string, unknown> = { confirm: () => true, alert: () => undefined, prompt: () => null };
  const context = {
    window,
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    document: { documentElement: { lang: 'en' }, body: null, title: 'PixelLan Host' },
    MutationObserver: class { observe() { /* no DOM here */ } },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
    location: { reload: () => undefined },
  };
  vm.runInNewContext(fs.readFileSync(path.resolve('ui/live/i18n.js'), 'utf8'), context);
  return window.I18N as I18n;
}

describe('interface language', () => {
  it('is English by default and leaves every text alone', () => {
    const i18n = load(null);
    expect(i18n.lang()).toBe('en');
    expect(i18n.t('Start veto')).toBe('Start veto');
    expect(i18n.t('Pedro bans a map')).toBe('Pedro bans a map');
  });

  it('translates exact texts and texts with variable parts to Brazilian Portuguese', () => {
    const i18n = load('pt-BR');
    expect(i18n.locale()).toBe('pt-BR');
    expect(i18n.t('Start veto')).toBe('Começar veto');
    expect(i18n.t('  Knife round \n')).toBe('  Round faca \n'); // whitespace kept
    expect(i18n.t('Pedro bans a map')).toBe('Pedro bane um mapa');
    expect(i18n.t('Map 2 · Dust II is next')).toBe('Mapa 2 · Dust II é o próximo');
    expect(i18n.t('T won the knife round')).toBe('T venceu o round faca');
    expect(i18n.t('4 bans, 2 picks, 1 decider. The team that did not pick a map chooses its side.')).toBe('4 bans, 2 picks, 1 decisivo. O time que não escolheu o mapa escolhe o lado.');
    // Unknown texts (player names, map names, commands) stay as they are.
    expect(i18n.t('nitron')).toBe('nitron');
    expect(i18n.t('changelevel de_nuke')).toBe('changelevel de_nuke');
  });

  it('has no duplicate or empty translations', () => {
    const src = fs.readFileSync(path.resolve('ui/live/i18n.js'), 'utf8');
    const exact = src.slice(src.indexOf('const EXACT = {'), src.indexOf('const PATTERNS'));
    const keys = [...exact.matchAll(/(?:^|[,{])\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"):/g)].map((m) => m[1] ?? m[2]);
    const dupes = keys.filter((k, i) => keys.indexOf(k) !== i);
    expect(dupes).toEqual([]);
    expect(exact).not.toMatch(/:\s*''/);
  });
});
