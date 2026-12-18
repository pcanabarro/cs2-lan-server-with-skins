/** Pure helpers of the command-line interface (tested in test/cli.test.ts). */

export interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
}

/** Flags that take a value (`--mode deathmatch` or `--mode=deathmatch`); any other `--x` is a switch. */
const VALUE_FLAGS = new Set(['mode', 'network', 'map', 'team', 'lines', 'n', 'url']);

export function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { positional.push(...argv.slice(i + 1)); break; }
    const long = a.match(/^--([a-z0-9-]+)(?:=(.*))?$/i);
    const short = a.match(/^-([a-z])$/i);
    if (long) {
      const [, name, value] = long;
      if (value !== undefined) flags[name] = value;
      else if (VALUE_FLAGS.has(name) && i + 1 < argv.length) flags[name] = argv[++i];
      else flags[name] = true;
    } else if (short) {
      const name = short[1];
      if (VALUE_FLAGS.has(name) && i + 1 < argv.length) flags[name] = argv[++i];
      else flags[name] = true;
    } else positional.push(a);
  }
  return { positional, flags };
}

type Kind = 'string' | 'bool' | 'number' | 'secret' | { oneOf: string[] };

/** Settings the CLI can change: short name → panel field (PUT /api/settings). */
export const CONFIG_KEYS: Record<string, { field: string; kind: Kind; help: string }> = {
  hostname: { field: 'hostname', kind: 'string', help: 'server name in the CS2 browser' },
  map: { field: 'map', kind: 'string', help: 'default map, e.g. de_mirage' },
  mode: { field: 'mode', kind: { oneOf: ['casual', 'competitive', 'wingman', 'deathmatch'] }, help: 'default game mode' },
  network: { field: 'network', kind: { oneOf: ['lan', 'internet'] }, help: 'lan or internet' },
  skins: { field: 'skinsEnabled', kind: 'bool', help: 'skins plugin on/off' },
  plugins: { field: 'pluginsEnabled', kind: 'bool', help: 'off = vanilla server (MetaMod off)' },
  language: { field: 'language', kind: { oneOf: ['en', 'pt-BR'] }, help: 'panel and public page language' },
  'event-mode': { field: 'eventMode', kind: 'bool', help: 'tournament mode' },
  'spectator-delay': { field: 'spectatorDelaySeconds', kind: 'number', help: 'public data delay in event mode (s)' },
  'show-health-money': { field: 'publicShowHealthMoney', kind: 'bool', help: 'public page shows HP and money' },
  'server-dir': { field: 'serverDir', kind: 'string', help: 'CS2 server folder (absolute path)' },
  'backup-keep': { field: 'setupBackupKeepCount', kind: 'number', help: 'setup backups to keep' },
  'backup-max-mb': { field: 'setupBackupMaxMB', kind: 'number', help: 'setup backups size limit (MB)' },
  'admin-password': { field: 'adminPassword', kind: 'secret', help: 'password of http://<pc>/config, 8+ characters, "none" = this PC only (asked when omitted)' },
  'server-password': { field: 'serverPassword', kind: 'string', help: 'password to join in internet mode, "none" to remove' },
  gslt: { field: 'gslt', kind: 'secret', help: 'Steam game server token, "none" to remove (asked when omitted)' },
};

export function isSecretKey(key: string): boolean {
  return CONFIG_KEYS[key]?.kind === 'secret';
}

/** Turns `config set <key> <value>` into the panel's settings patch. Throws a readable error. */
export function settingPatch(key: string, raw: string): Record<string, unknown> {
  const spec = CONFIG_KEYS[key];
  if (!spec) throw new Error(`Unknown setting "${key}". Known: ${Object.keys(CONFIG_KEYS).join(', ')}`);
  const value = raw.trim();
  const { kind } = spec;
  if (kind === 'bool') {
    if (/^(on|true|yes|1)$/i.test(value)) return { [spec.field]: true };
    if (/^(off|false|no|0)$/i.test(value)) return { [spec.field]: false };
    throw new Error(`${key}: use on or off.`);
  }
  if (kind === 'number') {
    if (!/^\d+$/.test(value)) throw new Error(`${key}: expected a whole number.`);
    return { [spec.field]: Number(value) };
  }
  if (typeof kind === 'object') {
    const match = kind.oneOf.find((o) => o.toLowerCase() === value.toLowerCase());
    if (!match) throw new Error(`${key}: use ${kind.oneOf.join(', ')}.`);
    return { [spec.field]: match };
  }
  if (key === 'gslt' && /^(none|off|-)$/i.test(value)) return { gslt: null };
  if (key === 'server-password' && /^none$/i.test(value)) return { serverPassword: '' };
  if (key === 'admin-password' && /^none$/i.test(value)) return { adminPassword: '' };
  if (!value) throw new Error(`${key}: empty value.`);
  return { [spec.field]: value };
}

/** New lines of the setup log since the last one printed (the panel keeps the last 500). */
export function newLogLines(logs: string[], lastPrinted: string | null, printedCount: number): string[] {
  if (lastPrinted === null) return logs.slice();
  const at = logs.lastIndexOf(lastPrinted);
  if (at >= 0) return logs.slice(at + 1);
  // Log restarted (new job) or the last line scrolled out of the window.
  return logs.length < printedCount ? logs.slice() : logs.slice(-Math.min(logs.length, 50));
}

/** systemd user unit for the headless app, with absolute paths (a user service has a minimal PATH). */
export function renderUnit(appRoot: string, nodePath: string, port: number): string {
  return `# Written by "cs2lan install". Control it with cs2lan (app start/stop/status/logs).
[Unit]
Description=PixelLan Host (headless panel)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${appRoot}
ExecStart=${nodePath} dist/server/standalone.js
Environment=PORT=${port}
Restart=on-failure
# Stopping the panel must not stop a CS2 server it started.
KillMode=process

[Install]
WantedBy=default.target
`;
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
}
