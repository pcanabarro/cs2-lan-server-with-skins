import { HOST_PLATFORM, type HostPlatform } from './paths.js';
import type { PluginKey, PluginManifest } from './manifest.js';

/** Newest version each author published. null = could not ask (offline, GitHub rate limit, unknown format). */
export type LatestPlugins = Record<PluginKey, string | null>;

export const PLUGIN_NAMES: Record<PluginKey, string> = {
  metamod: 'MetaMod',
  counterstrikesharp: 'CounterStrikeSharp',
  inventorySimulator: 'Inventory Simulator',
};

const KEYS = Object.keys(PLUGIN_NAMES) as PluginKey[];
// GitHub allows 60 anonymous requests an hour per IP, and the panel re-checks every minute.
const FRESH_MS = 6 * 60 * 60_000;
const RETRY_MS = 15 * 60_000;

/** GitHub's "latest" leaves pre-releases and drafts out. */
const githubTag = (repo: string, rule: RegExp) => ({
  url: `https://api.github.com/repos/${repo}/releases/latest`,
  parse: (body: string) => String((JSON.parse(body) as { tag_name?: unknown }).tag_name ?? '').match(rule)?.[1] ?? null,
});

function sources(platform: HostPlatform): Record<PluginKey, { url: string; parse(body: string): string | null }> {
  return {
    // MetaMod 2.0 (the CS2 branch) is published on AlliedMods; its GitHub releases are the 1.x branch.
    metamod: {
      url: `https://mms.alliedmods.net/mmsdrop/2.0/mmsource-latest-${platform === 'linux' ? 'linux' : 'windows'}`,
      parse: (body) => body.trim().match(/^mmsource-(2\.0\.0-git\d+)-/)?.[1] ?? null,
    },
    counterstrikesharp: githubTag('roflmuffin/CounterStrikeSharp', /^v?(1\.0\.\d+)$/),
    inventorySimulator: githubTag('ianlucas/cs2-css-inventory-simulator', /^v?(\d+\.\d+\.\d+)$/),
  };
}

export async function fetchLatestPlugins(fetchImpl: typeof fetch = fetch, platform: HostPlatform = HOST_PLATFORM, timeoutMs = 5000): Promise<LatestPlugins> {
  const from = sources(platform);
  const entries = await Promise.all(KEYS.map(async (key) => {
    try {
      const res = await fetchImpl(from[key].url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'pixellan' } });
      return [key, res.ok ? from[key].parse(await res.text()) : null] as const;
    } catch {
      return [key, null] as const;
    }
  }));
  return Object.fromEntries(entries) as LatestPlugins;
}

/** Remembers the answer (and the last known version of a plugin that could not be asked). */
export function createLatestPlugins(load: () => Promise<LatestPlugins> = fetchLatestPlugins, now: () => number = Date.now): () => Promise<LatestPlugins> {
  let last: LatestPlugins | null = null;
  let expires = 0;
  let pending: Promise<LatestPlugins> | null = null;
  return () => {
    if (last && now() < expires) return Promise.resolve(last);
    pending ??= load()
      .then((got) => {
        expires = now() + (KEYS.every((k) => got[k]) ? FRESH_MS : RETRY_MS);
        last = Object.fromEntries(KEYS.map((k) => [k, got[k] ?? last?.[k] ?? null])) as LatestPlugins;
        return last;
      })
      .finally(() => { pending = null; });
    return pending;
  };
}

const numbers = (version: string) => (version.match(/\d+/g) ?? []).map(Number);

/** Plugins whose author published something newer than the verified version in the manifest. */
export function newerPlugins(manifest: PluginManifest, latest: LatestPlugins): PluginKey[] {
  return KEYS.filter((key) => {
    const a = numbers(latest[key] ?? '');
    const b = numbers(manifest[key]);
    const i = a.findIndex((n, at) => n !== (b[at] ?? 0));
    return i >= 0 && a[i] > (b[i] ?? 0);
  });
}
