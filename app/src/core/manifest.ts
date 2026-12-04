import fs from 'node:fs/promises';

/** Plugin versions known to work together with a CS2 patch. Kept in /manifest.json. */
export interface PluginManifest {
  cs2PatchVersion?: string;
  metamod: string;
  counterstrikesharp: string;
  inventorySimulator: string;
  verifiedAt: string;
  sha256?: Record<'metamod' | 'counterstrikesharp' | 'inventorySimulator', string>;
}

export const REMOTE_MANIFEST_URL = 'https://raw.githubusercontent.com/pcanabarro/cs2-lan-server-with-skins/master/manifest.json';

const VERSION_RULES: Record<'metamod' | 'counterstrikesharp' | 'inventorySimulator', RegExp> = {
  metamod: /^2\.0\.0-git\d+$/,
  counterstrikesharp: /^1\.0\.\d+$/,
  inventorySimulator: /^\d+\.\d+\.\d+$/,
};

export function validateManifest(value: unknown): PluginManifest {
  if (!value || typeof value !== 'object') throw new Error('manifest: not an object');
  const m = value as Record<string, unknown>;
  for (const [key, rule] of Object.entries(VERSION_RULES)) {
    if (typeof m[key] !== 'string' || !rule.test(m[key] as string)) {
      throw new Error(`manifest: invalid "${key}" (${JSON.stringify(m[key])})`);
    }
  }
  if (typeof m.verifiedAt !== 'string') throw new Error('manifest: missing "verifiedAt"');
  let sha256: PluginManifest['sha256'];
  if (m.sha256 !== undefined) {
    const hashes = m.sha256 as Record<string, unknown>;
    if (!hashes || Object.keys(VERSION_RULES).some((k) => typeof hashes[k] !== 'string' || !/^[a-f0-9]{64}$/i.test(hashes[k] as string))) throw new Error('manifest: invalid SHA-256 hashes');
    sha256 = hashes as PluginManifest['sha256'];
  }
  return {
    cs2PatchVersion: typeof m.cs2PatchVersion === 'string' ? m.cs2PatchVersion : undefined,
    metamod: m.metamod as string,
    counterstrikesharp: m.counterstrikesharp as string,
    inventorySimulator: m.inventorySimulator as string,
    verifiedAt: m.verifiedAt,
    ...(sha256 ? { sha256 } : {}),
  };
}

export interface PluginDownloads {
  metamod: string;
  counterstrikesharp: string;
  inventorySimulator: string;
}

export function pluginDownloads(m: PluginManifest): PluginDownloads {
  return {
    metamod: `https://mms.alliedmods.net/mmsdrop/2.0/mmsource-${m.metamod}-windows.zip`,
    counterstrikesharp: `https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v${m.counterstrikesharp}/counterstrikesharp-with-runtime-windows-${m.counterstrikesharp}.zip`,
    inventorySimulator: `https://github.com/ianlucas/cs2-css-inventory-simulator/releases/download/${m.inventorySimulator}/InventorySimulator-v${m.inventorySimulator}.zip`,
  };
}

export interface LoadedManifest {
  manifest: PluginManifest;
  source: 'remote' | 'bundled';
  remoteError?: string;
}

/**
 * Prefer the manifest published on GitHub (so friends get new plugin versions
 * without updating the app); fall back to the copy shipped with the app.
 */
export async function loadManifest(opts: {
  bundledPath: string;
  remoteUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<LoadedManifest> {
  const { bundledPath, remoteUrl = REMOTE_MANIFEST_URL, fetchImpl = fetch, timeoutMs = 5000 } = opts;
  const bundled = validateManifest(JSON.parse(await fs.readFile(bundledPath, 'utf8')));
  let remoteError: string | undefined;
  if (remoteUrl) {
    try {
      const res = await fetchImpl(remoteUrl, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const remote = validateManifest(await res.json());
      if (!remote.sha256 && bundled.sha256) {
        if (Object.keys(VERSION_RULES).some((k) => remote[k as keyof typeof VERSION_RULES] !== bundled[k as keyof typeof VERSION_RULES])) throw new Error('Remote plugin versions have no integrity hashes; using bundled versions.');
        remote.sha256 = bundled.sha256;
      }
      return { manifest: remote, source: 'remote' };
    } catch (err) {
      remoteError = (err as Error).message;
    }
  }
  return { manifest: bundled, source: 'bundled', remoteError };
}
