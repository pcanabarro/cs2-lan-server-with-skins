import { describe, expect, it } from 'vitest';
import { createLatestPlugins, fetchLatestPlugins, newerPlugins, type LatestPlugins } from '../src/core/pluginReleases.js';

const manifest = { metamod: '2.0.0-git1494', counterstrikesharp: '1.0.381', inventorySimulator: '3.8.3', verifiedAt: '2026-12-01' };
const same: LatestPlugins = { metamod: '2.0.0-git1494', counterstrikesharp: '1.0.381', inventorySimulator: '3.8.3' };

describe('plugin releases', () => {
  it('reads the newest version of each plugin, for the right OS', async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      if (url.includes('alliedmods')) return new Response('mmsource-2.0.0-git1500-linux.tar.gz\n');
      return new Response(JSON.stringify({ tag_name: url.includes('roflmuffin') ? 'v1.0.390' : '3.8.4' }));
    }) as unknown as typeof fetch;
    expect(await fetchLatestPlugins(fake, 'linux')).toEqual({ metamod: '2.0.0-git1500', counterstrikesharp: '1.0.390', inventorySimulator: '3.8.4' });
    expect(urls).toContain('https://mms.alliedmods.net/mmsdrop/2.0/mmsource-latest-linux');
  });

  it('gives null for what it cannot read', async () => {
    const fake = (async (url: string) => {
      if (url.includes('alliedmods')) throw new Error('offline');
      return url.includes('roflmuffin') ? new Response('rate limit', { status: 403 }) : new Response(JSON.stringify({ tag_name: 'nightly' }));
    }) as unknown as typeof fetch;
    expect(await fetchLatestPlugins(fake, 'win32')).toEqual({ metamod: null, counterstrikesharp: null, inventorySimulator: null });
  });

  it('only reports versions newer than the verified ones', () => {
    expect(newerPlugins(manifest, same)).toEqual([]);
    expect(newerPlugins(manifest, { metamod: '2.0.0-git1495', counterstrikesharp: '1.0.380', inventorySimulator: '3.10.0' })).toEqual(['metamod', 'inventorySimulator']);
    expect(newerPlugins(manifest, { metamod: null, counterstrikesharp: null, inventorySimulator: null })).toEqual([]);
  });

  it('asks once for many checks, retries sooner after a failure and keeps the last known version', async () => {
    let time = 0;
    let calls = 0;
    let answer: LatestPlugins = same;
    const latest = createLatestPlugins(async () => { calls++; return answer; }, () => time);
    await Promise.all([latest(), latest()]);
    time = 5 * 3_600_000;
    await latest();
    expect(calls).toBe(1);
    time = 7 * 3_600_000;
    answer = { ...same, metamod: null };
    expect(await latest()).toEqual(same);
    time += 16 * 60_000;
    await latest();
    expect(calls).toBe(3);
  });
});
