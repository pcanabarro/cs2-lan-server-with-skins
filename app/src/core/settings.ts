import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { GameMode, NetworkMode } from './launcher.js';
import { DEFAULT_SERVER_DIR } from './paths.js';

export interface Settings {
  serverDir: string;
  hostname: string;
  rconPassword: string;
  /** GSLT token, encrypted by the SecretCodec. Never sent to the UI. */
  gsltEncrypted: string | null;
  skinsEnabled: boolean;
  /** false = vanilla server (MetaMod off). Escape hatch when a CS2 patch breaks the plugins. */
  pluginsEnabled: boolean;
  /** Secret path for the CS2 -> app log endpoint (live scoreboard). Never sent to the UI. */
  liveToken: string;
  /** First-run wizard finished. */
  onboarded: boolean;
  network: NetworkMode;
  mode: GameMode;
  map: string;
}

/** Public view of the settings: secrets replaced by flags. */
export type PublicSettings = Omit<Settings, 'rconPassword' | 'gsltEncrypted' | 'liveToken'> & { hasGslt: boolean };

/** Encrypts secrets at rest (Electron safeStorage in the app, plain in tests/dev server). */
export interface SecretCodec {
  encrypt(plain: string): string;
  decrypt(encrypted: string): string;
}

export const plainCodec: SecretCodec = {
  encrypt: (p) => `plain:${Buffer.from(p, 'utf8').toString('base64')}`,
  decrypt: (e) => Buffer.from(e.replace(/^plain:/, ''), 'base64').toString('utf8'),
};

export function generateRconPassword(): string {
  return crypto.randomBytes(18).toString('base64url');
}

export function defaultSettings(): Settings {
  return {
    serverDir: DEFAULT_SERVER_DIR,
    hostname: 'CS2 LAN Server',
    rconPassword: generateRconPassword(),
    gsltEncrypted: null,
    skinsEnabled: true,
    pluginsEnabled: true,
    liveToken: crypto.randomBytes(16).toString('hex'),
    onboarded: false,
    network: 'lan',
    mode: 'competitive',
    map: 'de_mirage',
  };
}

const GSLT = /^[A-F0-9]{32}$/i;

export class SettingsStore {
  private settings: Settings | null = null;

  constructor(private readonly file: string, private readonly codec: SecretCodec = plainCodec) {}

  async load(): Promise<Settings> {
    if (this.settings) return this.settings;
    let loaded: Partial<Settings> = {};
    let fresh = false;
    try {
      loaded = JSON.parse(await fs.readFile(this.file, 'utf8')) as Partial<Settings>;
    } catch {
      fresh = true;
    }
    this.settings = { ...defaultSettings(), ...loaded };
    if (!this.settings.rconPassword) this.settings.rconPassword = generateRconPassword();
    // People upgrading from an older version already set things up: no wizard for them.
    if (!fresh && loaded.onboarded === undefined) this.settings.onboarded = true;
    // Fields added in later versions get persisted once, so they stay stable.
    if (fresh || !loaded.liveToken || loaded.onboarded === undefined) await this.persist();
    return this.settings;
  }

  async update(patch: Partial<Omit<Settings, 'gsltEncrypted'>>): Promise<Settings> {
    const current = await this.load();
    const allowed: Array<keyof Settings> = ['serverDir', 'hostname', 'rconPassword', 'skinsEnabled', 'pluginsEnabled', 'onboarded', 'network', 'mode', 'map'];
    for (const key of allowed) {
      if (patch[key as keyof typeof patch] !== undefined) (current as unknown as Record<string, unknown>)[key] = patch[key as keyof typeof patch];
    }
    await this.persist();
    return current;
  }

  /** Each host uses their own token. Pass null/'' to remove it. */
  async setGslt(token: string | null): Promise<void> {
    const current = await this.load();
    const trimmed = token?.trim() ?? '';
    if (trimmed && !GSLT.test(trimmed)) throw new Error('Invalid token: a Steam Game Server Login Token has 32 hex characters.');
    current.gsltEncrypted = trimmed ? this.codec.encrypt(trimmed) : null;
    await this.persist();
  }

  async getGslt(): Promise<string | null> {
    const { gsltEncrypted } = await this.load();
    if (!gsltEncrypted) return null;
    try {
      return this.codec.decrypt(gsltEncrypted);
    } catch {
      return null;
    }
  }

  async toPublic(): Promise<PublicSettings> {
    const { rconPassword: _r, liveToken: _l, gsltEncrypted, ...rest } = await this.load();
    return { ...rest, hasGslt: Boolean(gsltEncrypted) };
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.settings, null, 2), 'utf8');
    await fs.rename(tmp, this.file);
  }
}

/**
 * One-time migration for people coming from the .bat setup: reuse the
 * RCON password and token from the repo's .env.
 */
export async function importLegacyEnv(store: SettingsStore, envFile: string): Promise<boolean> {
  let text: string;
  try {
    text = await fs.readFile(envFile, 'utf8');
  } catch {
    return false;
  }
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  let changed = false;
  if (env.RCON_PASSWORD && env.RCON_PASSWORD !== 'CHANGE_ME_RCON') {
    await store.update({ rconPassword: env.RCON_PASSWORD });
    changed = true;
  }
  if (env.STEAM_ACCOUNT_TOKEN && !(await store.getGslt())) {
    await store.setGslt(env.STEAM_ACCOUNT_TOKEN).catch(() => undefined);
    changed = true;
  }
  return changed;
}
