import crypto from 'node:crypto';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { GameMode, NetworkMode } from './launcher.js';
import { isGameMode } from './launcher.js';
import { DEFAULT_SERVER_DIR } from './paths.js';
import { object, text, integer } from './schema.js';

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
  /** Tournament mode: captains require host approval; public tactical data is delayed. */
  eventMode: boolean;
  spectatorDelaySeconds: number;
  /** Interface language: English (default) or Brazilian Portuguese. Also the friends' page default. */
  language: 'en' | 'pt-BR';
  /** Public page shows each player's health and money (off: a TV in the room would give them away). */
  publicShowHealthMoney: boolean;
  /** Public page shows the live radar (off: it would show positions to a TV in the room). */
  publicShowRadar: boolean;
  setupBackupKeepCount: number;
  setupBackupMaxMB: number;
  /** Opens the control panel (http://<pc>/config) from other PCs. '' (default) = this PC only. Never sent to the UI. */
  adminPassword: string;
  /** Password friends type to join (sv_password), used in internet mode only. '' = anyone can join. */
  serverPassword: string;
}

/** Safe in the launch line, in a console command and in a steam:// link, and easy to type in the CS2 console. */
export const SERVER_PASSWORD = /^[A-Za-z0-9_.-]{0,32}$/;
export const SERVER_PASSWORD_HELP = 'Server password: up to 32 letters, digits, ".", "_" or "-", no spaces.';

/** The password the server runs with: LAN mode never asks for one. */
export function activeServerPassword(s: Pick<Settings, 'network' | 'serverPassword'>): string {
  return s.network === 'internet' ? s.serverPassword : '';
}

/** Public view of the settings: secrets replaced by flags. */
export type PublicSettings = Omit<Settings, 'rconPassword' | 'gsltEncrypted' | 'liveToken' | 'adminPassword'> & { hasGslt: boolean; hasAdminPassword: boolean };

/** Default up to 1.2, published in the README: never accepted any more. Installs still on it go back to "no password". */
const OLD_DEFAULT_ADMIN_PASSWORD = 'nitron';
export const ADMIN_PASSWORD_MIN = 8;
export const ADMIN_PASSWORD_HELP = `Remote admin password: at least ${ADMIN_PASSWORD_MIN} characters.`;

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

export const DEFAULT_HOSTNAME = 'PixelLan Server';
/** Default up to 1.1: installs that never changed it follow the new name. */
const OLD_DEFAULT_HOSTNAME = 'CS2 LAN Server';

export function defaultSettings(): Settings {
  return {
    serverDir: DEFAULT_SERVER_DIR,
    hostname: DEFAULT_HOSTNAME,
    rconPassword: generateRconPassword(),
    gsltEncrypted: null,
    skinsEnabled: true,
    pluginsEnabled: true,
    liveToken: crypto.randomBytes(16).toString('hex'),
    onboarded: false,
    network: 'lan',
    mode: 'competitive',
    map: 'de_mirage',
    eventMode: false,
    spectatorDelaySeconds: 30,
    publicShowHealthMoney: false,
    publicShowRadar: false,
    language: 'en',
    setupBackupKeepCount: 5,
    setupBackupMaxMB: 2048,
    adminPassword: '',
    serverPassword: '',
  };
}

const GSLT = /^[A-F0-9]{32}$/i;

export function validSettingsData(v: unknown): v is Partial<Settings> {
  if (!object(v)) return false;
  for (const key of ['serverDir', 'hostname', 'rconPassword', 'liveToken']) if (v[key] !== undefined && (!text(v[key], 1024) || !v[key])) return false;
  if (v.gsltEncrypted !== undefined && v.gsltEncrypted !== null && !text(v.gsltEncrypted, 4096)) return false;
  for (const key of ['skinsEnabled', 'pluginsEnabled', 'onboarded', 'eventMode', 'publicShowHealthMoney', 'publicShowRadar']) if (v[key] !== undefined && typeof v[key] !== 'boolean') return false;
  if (v.mode !== undefined && !isGameMode(v.mode)) return false;
  if (v.language !== undefined && v.language !== 'en' && v.language !== 'pt-BR') return false;
  if (v.network !== undefined && v.network !== 'lan' && v.network !== 'internet') return false;
  if (v.map !== undefined && (typeof v.map !== 'string' || !/^[a-z0-9_]{2,64}$/i.test(v.map))) return false;
  if (v.hostname !== undefined && /["\r\n]/.test(v.hostname as string)) return false;
  if (v.rconPassword !== undefined && /["\r\n]/.test(v.rconPassword as string)) return false;
  if (v.liveToken !== undefined && !/^[a-f0-9]{32}$/i.test(v.liveToken as string)) return false;
  if (v.spectatorDelaySeconds !== undefined && !integer(v.spectatorDelaySeconds, 15, 300)) return false;
  if (v.setupBackupKeepCount !== undefined && !integer(v.setupBackupKeepCount, 0, 50)) return false;
  if (v.setupBackupMaxMB !== undefined && !integer(v.setupBackupMaxMB, 128, 32768)) return false;
  if (v.adminPassword !== undefined && !text(v.adminPassword, 128)) return false;
  if (v.serverPassword !== undefined && (typeof v.serverPassword !== 'string' || !SERVER_PASSWORD.test(v.serverPassword))) return false;
  return true;
}

export class SettingsStore {
  private settings: Settings | null = null;
  private loading: Promise<Settings> | null = null;
  private writes: Promise<void> = Promise.resolve();
  private mutations: Promise<void> = Promise.resolve();

  private mutate<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.mutations.then(fn, fn);
    this.mutations = result.then(() => undefined, () => undefined);
    return result;
  }

  constructor(private readonly file: string, private readonly codec: SecretCodec = plainCodec) {}

  load(): Promise<Settings> {
    if (this.settings) return Promise.resolve(this.settings);
    if (this.loading) return this.loading;
    const value = this.readSettings();
    this.loading = value;
    value.catch(() => { if (this.loading === value) this.loading = null; });
    return value;
  }

  private async readSettings(): Promise<Settings> {
    let loaded: Partial<Settings> = {};
    let fresh = false;
    let recovered = false;
    let raw: string | null = null;
    let rawBytes: Buffer | null = null;
    try {
      rawBytes = await fs.readFile(this.file);
      raw = rawBytes.toString('utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Settings could not be read. Check file permissions; the file was not replaced.');
      fresh = true; // only a missing file is a fresh install
    }
    if (raw !== null) {
      try {
        const value: unknown = JSON.parse(raw);
        if (!validSettingsData(value)) throw new Error('Invalid settings schema');
        loaded = value;
      } catch {
        const original = rawBytes!;
        const preserved = `${this.file}.corrupt-${createHash('sha256').update(original).digest('hex')}.json`;
        try { await fs.writeFile(preserved, original, { flag: 'wx' }); }
        catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw new Error('Could not preserve corrupt settings; the original was not replaced.');
          const existing = await fs.readFile(preserved);
          if (existing.length !== original.length || !existing.every((b, i) => b === original[i])) throw new Error('Corrupt settings backup conflicts with existing data; the original was not replaced.');
        }
        try {
          const good: unknown = JSON.parse(await fs.readFile(`${this.file}.last-good.json`, 'utf8'));
          if (!validSettingsData(good)) throw new Error();
          loaded = good; recovered = true;
        } catch { throw new Error(`Invalid settings preserved at ${preserved}. Restore a valid settings file; no defaults were written.`); }
      }
    } else {
      let goodRaw: string | null = null;
      try { goodRaw = await fs.readFile(`${this.file}.last-good.json`, 'utf8'); }
      catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Settings backup could not be read; no fresh settings were written.'); }
      if (goodRaw !== null) {
        try { const good: unknown = JSON.parse(goodRaw); if (!validSettingsData(good)) throw new Error(); loaded = good; fresh = false; recovered = true; }
        catch { throw new Error('Settings backup is invalid. Restore a valid settings file; no defaults were written.'); }
      }
    }
    const next = { ...defaultSettings(), ...loaded };
    if (next.hostname === OLD_DEFAULT_HOSTNAME) next.hostname = DEFAULT_HOSTNAME;
    if (next.adminPassword === OLD_DEFAULT_ADMIN_PASSWORD) next.adminPassword = '';
    // People upgrading from an older version already set things up: no wizard for them.
    if (!fresh && loaded.onboarded === undefined) next.onboarded = true;
    // Fields added in later versions get persisted once, so they stay stable.
    if (fresh || recovered || !loaded.liveToken || loaded.onboarded === undefined) await this.persist(next);
    else await this.backupGood(next).catch(() => console.warn('Settings backup unavailable; current settings were kept.'));
    this.settings = next;
    return next;
  }

  async update(patch: Partial<Omit<Settings, 'gsltEncrypted'>>): Promise<Settings> {
    if (patch.mode !== undefined && !isGameMode(patch.mode)) throw new Error('Invalid game mode.');
    if (patch.map !== undefined && !/^[a-z0-9_]{2,64}$/i.test(patch.map)) throw new Error('Invalid map.');
    if (patch.hostname !== undefined && /["\r\n]/.test(patch.hostname)) throw new Error('Invalid hostname.');
    if (patch.spectatorDelaySeconds !== undefined && (!Number.isInteger(patch.spectatorDelaySeconds) || patch.spectatorDelaySeconds < 15 || patch.spectatorDelaySeconds > 300)) throw new Error('Spectator delay must be 15–300 seconds.');
    if (patch.eventMode !== undefined && typeof patch.eventMode !== 'boolean') throw new Error('Invalid event mode.');
    if (patch.language !== undefined && patch.language !== 'en' && patch.language !== 'pt-BR') throw new Error('Invalid language.');
    if (patch.publicShowHealthMoney !== undefined && typeof patch.publicShowHealthMoney !== 'boolean') throw new Error('Invalid health/money option.');
    if (patch.publicShowRadar !== undefined && typeof patch.publicShowRadar !== 'boolean') throw new Error('Invalid radar option.');
    if (patch.setupBackupKeepCount !== undefined && !integer(patch.setupBackupKeepCount, 0, 50)) throw new Error('Backup count must be 0–50 (0 disables automatic cleanup).');
    if (patch.setupBackupMaxMB !== undefined && !integer(patch.setupBackupMaxMB, 128, 32768)) throw new Error('Backup budget must be 128–32768 MB.');
    if (patch.adminPassword !== undefined && (typeof patch.adminPassword !== 'string' || patch.adminPassword.length > 128)) throw new Error('Admin password must be at most 128 characters.');
    if (patch.adminPassword && (patch.adminPassword.length < ADMIN_PASSWORD_MIN || patch.adminPassword === OLD_DEFAULT_ADMIN_PASSWORD)) throw new Error(ADMIN_PASSWORD_HELP);
    if (patch.serverPassword !== undefined && (typeof patch.serverPassword !== 'string' || !SERVER_PASSWORD.test(patch.serverPassword))) throw new Error(SERVER_PASSWORD_HELP);
    return this.mutate(async () => {
      const current = await this.load();
      const next = { ...current };
      const allowed: Array<keyof Settings> = ['serverDir', 'hostname', 'rconPassword', 'skinsEnabled', 'pluginsEnabled', 'onboarded', 'network', 'mode', 'map', 'eventMode', 'spectatorDelaySeconds', 'publicShowHealthMoney', 'publicShowRadar', 'language', 'setupBackupKeepCount', 'setupBackupMaxMB', 'adminPassword', 'serverPassword'];
      for (const key of allowed) {
        if (patch[key as keyof typeof patch] !== undefined) (next as unknown as Record<string, unknown>)[key] = patch[key as keyof typeof patch];
      }
      await this.persist(next);
      Object.assign(current, next); // live policy references change only after durable persistence
      return current;
    });
  }

  /** Each host uses their own token. Pass null/'' to remove it. */
  async setGslt(token: string | null): Promise<void> {
    const trimmed = token?.trim() ?? '';
    if (trimmed && !GSLT.test(trimmed)) throw new Error('Invalid token: a Steam Game Server Login Token has 32 hex characters.');
    await this.mutate(async () => {
      const current = await this.load();
      const next = { ...current, gsltEncrypted: trimmed ? this.codec.encrypt(trimmed) : null };
      await this.persist(next);
      Object.assign(current, next);
    });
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
    const s = await this.load();
    return { serverDir: s.serverDir, hostname: s.hostname, skinsEnabled: s.skinsEnabled, pluginsEnabled: s.pluginsEnabled, onboarded: s.onboarded,
      network: s.network, mode: s.mode, map: s.map, eventMode: s.eventMode, spectatorDelaySeconds: s.spectatorDelaySeconds, publicShowHealthMoney: s.publicShowHealthMoney, publicShowRadar: s.publicShowRadar, language: s.language,
      setupBackupKeepCount: s.setupBackupKeepCount, setupBackupMaxMB: s.setupBackupMaxMB, hasGslt: Boolean(s.gsltEncrypted), hasAdminPassword: s.adminPassword !== '', serverPassword: s.serverPassword };
  }

  private async backupGood(settings: Settings): Promise<void> {
    const file = `${this.file}.last-good.json`;
    await fs.writeFile(`${file}.tmp`, JSON.stringify(settings, null, 2), 'utf8');
    await fs.rename(`${file}.tmp`, file);
  }

  private async persist(settings = this.settings): Promise<void> {
    const data = JSON.stringify(settings, null, 2);
    this.writes = this.writes.catch(() => undefined).then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await fs.writeFile(tmp, data, 'utf8');
      await fs.rename(tmp, this.file);
      await this.backupGood(settings!).catch(() => console.warn('Settings backup unavailable; committed settings were kept.'));
    });
    await this.writes;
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
