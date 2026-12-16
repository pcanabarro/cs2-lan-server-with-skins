import { activeServerPassword } from '../src/core/settings.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createPublicIpProvider, fetchPublicIp, isPrivateIpv4 } from '../src/core/publicIp.js';
import { matchRulesCommand, parseMatchRules } from '../src/core/matchRules.js';
import { setFollowServerGuidelines, stripRconPassword, syncCfgTemplates } from '../src/core/cfg.js';
import { createLineSplitter, encodePowerShell } from '../src/core/exec.js';
import { ensureMetamodSearchPath, hasMetamodSearchPath } from '../src/core/gameinfo.js';
import { buildLaunchArgs, toCommandLine, type LaunchOptions } from '../src/core/launcher.js';
import { loadManifest, pluginDownloads, validateManifest } from '../src/core/manifest.js';
import { serverPaths } from '../src/core/paths.js';
import { setSkinsEnabled } from '../src/core/plugins.js';
import { isDedicatedCommandLine, parseProbeJson, parseProcessJson } from '../src/core/processes.js';
import { parseStatusPlayers } from '../src/core/rcon.js';
import { importLegacyEnv, plainCodec, SettingsStore } from '../src/core/settings.js';
import { isSteamcmdSuccess, parseAppManifestBuildId, parseSteamcmdProgress, parseSteamInf } from '../src/core/steamcmd.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const tmpDir = () => fs.mkdtemp(path.join(os.tmpdir(), 'cs2host-'));

describe('gameinfo', () => {
  it('turns the vanilla file (after a CS2 update) into the patched file byte-for-byte', async () => {
    const vanilla = await fs.readFile(path.join(fixtures, 'gameinfo.vanilla.gi'), 'utf8');
    const patched = await fs.readFile(path.join(fixtures, 'gameinfo.patched.gi'), 'utf8');
    const result = ensureMetamodSearchPath(vanilla);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(patched);
  });

  it('keeps the Game_LowViolence line (regression: $1 used to be expanded as empty)', async () => {
    const vanilla = await fs.readFile(path.join(fixtures, 'gameinfo.vanilla.gi'), 'utf8');
    expect(ensureMetamodSearchPath(vanilla).content).toContain('Game_LowViolence\tcsgo_lv');
  });

  it('is idempotent', async () => {
    const patched = await fs.readFile(path.join(fixtures, 'gameinfo.patched.gi'), 'utf8');
    expect(ensureMetamodSearchPath(patched)).toEqual({ content: patched, changed: false });
    expect(hasMetamodSearchPath(patched)).toBe(true);
  });

  it('fails loudly when the anchor line is gone', () => {
    expect(() => ensureMetamodSearchPath('"GameInfo"\n{\n}\n')).toThrow(/Game_LowViolence/);
  });
});

describe('cfg', () => {
  it('removes rcon_password lines and keeps everything else', () => {
    const input = 'hostname "x"\r\nrcon_password "CHANGE_ME_RCON"\r\n  RCON_PASSWORD abc\r\nsv_cheats 0\r\n';
    expect(stripRconPassword(input)).toEqual({ content: 'hostname "x"\r\nsv_cheats 0\r\n', changed: true });
    expect(stripRconPassword('sv_cheats 0\n').changed).toBe(false);
  });

  it('syncs templates and strips rcon_password from the copied server.cfg', async () => {
    const src = await tmpDir();
    const dest = await tmpDir();
    await fs.mkdir(path.join(src, 'InventorySimulator'));
    await fs.writeFile(path.join(src, 'server.cfg'), 'hostname "a"\nrcon_password "bad"\n');
    await fs.writeFile(path.join(src, 'InventorySimulator', 'config.cfg'), 'invsim_ws_enabled true\n');
    await syncCfgTemplates(src, dest);
    expect(await fs.readFile(path.join(dest, 'server.cfg'), 'utf8')).toBe('hostname "a"\n');
    expect(await fs.readFile(path.join(dest, 'InventorySimulator', 'config.cfg'), 'utf8')).toContain('invsim_ws_enabled');
  });

  it('replaces the comment-only server.cfg of CS2 but keeps a customized one', async () => {
    const src = await tmpDir();
    const dest = await tmpDir();
    await fs.writeFile(path.join(src, 'server.cfg'), 'mp_overtime_enable 1\n');
    await fs.writeFile(path.join(dest, 'server.cfg'), '// Defaults in server_default.cfg');
    await syncCfgTemplates(src, dest);
    expect(await fs.readFile(path.join(dest, 'server.cfg'), 'utf8')).toBe('mp_overtime_enable 1\n');
    await fs.writeFile(path.join(dest, 'server.cfg'), '// mine\nmp_overtime_enable 0\n');
    await syncCfgTemplates(src, dest);
    expect(await fs.readFile(path.join(dest, 'server.cfg'), 'utf8')).toBe('// mine\nmp_overtime_enable 0\n');
  });

  it('ships a cfg for every preset button of the panel', async () => {
    const root = path.resolve(import.meta.dirname, '..');
    const html = await fs.readFile(path.join(root, 'ui', 'index.html'), 'utf8');
    const presets = [...html.matchAll(/data-rcon="exec (\w+)"/g)].map((m) => m[1]);
    expect(presets).toEqual(['lan', 'nades', 'warmup']);
    for (const name of presets) await expect(fs.access(path.join(root, '..', 'cfg', `${name}.cfg`))).resolves.toBeUndefined();
  });

  it('carries match rules to the next map, not practice cvars', () => {
    const rules = parseMatchRules('mp_maxrounds = 2\nmp_overtime_enable = true\nmp_roundtime = 1.92\nsv_cheats = true\nmp_freezetime = 1; quit\n');
    expect(rules).toEqual({ mp_maxrounds: '2', mp_overtime_enable: 'true', mp_roundtime: '1.92' });
    expect(matchRulesCommand(rules)).toBe('mp_maxrounds 2; mp_overtime_enable true; mp_roundtime 1.92; ');
    expect(matchRulesCommand({})).toBe('');
  });

  it('sets FollowCS2ServerGuidelines even if missing, tolerating a BOM', async () => {
    const dir = await tmpDir();
    const file = path.join(dir, 'core.json');
    await fs.writeFile(file, '\uFEFF{"PublicChatTrigger":["!"]}');
    expect(await setFollowServerGuidelines(file, false)).toBe(true);
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ PublicChatTrigger: ['!'], FollowCS2ServerGuidelines: false });
    expect(await setFollowServerGuidelines(path.join(dir, 'missing.json'), true)).toBe(false);
  });
});

describe('launcher', () => {
  it('joins args into a command line, quoting values with spaces', () => {
    expect(toCommandLine(['-port', '27015', '+hostname', 'CS2 LAN - Nitron', '+map', 'de_mirage']))
      .toBe('-port 27015 +hostname "CS2 LAN - Nitron" +map de_mirage');
  });

  const base: LaunchOptions = {
    map: 'de_mirage', mode: 'competitive', network: 'lan', hostname: 'My LAN', rconPassword: 'secret', skinsEnabled: true,
  };

  it('uses the server password in internet mode only, after every +exec, and refuses unsafe ones', () => {
    expect(activeServerPassword({ network: 'lan', serverPassword: 'friends' })).toBe('');
    expect(activeServerPassword({ network: 'internet', serverPassword: 'friends' })).toBe('friends');
    const args = buildLaunchArgs({ ...base, network: 'internet', serverPassword: 'friends' }, 'linux');
    expect(args[args.indexOf('+sv_password') + 1]).toBe('friends');
    expect(args.indexOf('+sv_password')).toBeGreaterThan(args.lastIndexOf('+exec'));
    expect(buildLaunchArgs({ ...base, serverPassword: '' })).not.toContain('+sv_password');
    expect(() => buildLaunchArgs({ ...base, serverPassword: 'a; quit' })).toThrow(/password/);
  });

  it('binds all interfaces and enables TCP RCON', () => {
    const args = buildLaunchArgs(base, 'win32');
    expect(args.slice(0, 3)).toEqual(['-dedicated', '-usercon', '-allow_round_backup_files']);
    expect(args.join(' ')).toContain('+ip 0.0.0.0');
  });

  it('puts hostname, rcon_password and sv_lan after every +exec (cfg cannot override them)', () => {
    const args = buildLaunchArgs({ ...base, gslt: 'A'.repeat(32) }, 'win32');
    const lastExec = args.lastIndexOf('+exec');
    for (const key of ['+hostname', '+rcon_password', '+sv_setsteamaccount', '+sv_lan']) {
      expect(args.indexOf(key)).toBeGreaterThan(lastExec);
    }
  });

  it('maps network and game modes', () => {
    const internet = buildLaunchArgs({ ...base, network: 'internet', mode: 'deathmatch' });
    expect(internet.slice(-2)).toEqual(['+sv_lan', '0']);
    expect(internet.join(' ')).toContain('+game_type 1 +game_mode 2');
    expect(internet).toContain('+bot_quota');
    expect(buildLaunchArgs({ ...base, mode: 'wingman' }).join(' ')).toContain('+game_type 0 +game_mode 2');
  });

  it('only execs the skins cfg and passes a token when they apply', () => {
    const off = buildLaunchArgs({ ...base, skinsEnabled: false });
    expect(off).not.toContain('InventorySimulator/config.cfg');
    expect(off).not.toContain('+sv_setsteamaccount');
  });

  it('rejects unsafe input', () => {
    expect(() => buildLaunchArgs({ ...base, map: 'de_mirage; quit' })).toThrow(/map/);
    expect(() => buildLaunchArgs({ ...base, hostname: 'a"b' })).toThrow(/quotes/);
    expect(() => buildLaunchArgs({ ...base, rconPassword: '' })).toThrow(/RCON/);
  });
});

describe('manifest', () => {
  const good = { metamod: '2.0.0-git1494', counterstrikesharp: '1.0.381', inventorySimulator: '3.8.3', verifiedAt: '2026-12-01' };

  it('validates and builds the same URLs the .bat used', () => {
    const urls = pluginDownloads(validateManifest(good), 'win32');
    expect(urls.metamod).toBe('https://mms.alliedmods.net/mmsdrop/2.0/mmsource-2.0.0-git1494-windows.zip');
    expect(urls.counterstrikesharp).toBe(
      'https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v1.0.381/counterstrikesharp-with-runtime-windows-1.0.381.zip',
    );
    expect(urls.inventorySimulator).toBe('https://github.com/ianlucas/cs2-css-inventory-simulator/releases/download/3.8.3/InventorySimulator-v3.8.3.zip');
  });

  it('rejects bad versions', () => {
    expect(() => validateManifest({ ...good, counterstrikesharp: 'v1.0.381' })).toThrow(/counterstrikesharp/);
    expect(() => validateManifest({ ...good, metamod: '1.12.0-git1231' })).toThrow(/metamod/);
  });

  it('prefers the remote manifest and falls back to the bundled one', async () => {
    const dir = await tmpDir();
    const bundledPath = path.join(dir, 'manifest.json');
    await fs.writeFile(bundledPath, JSON.stringify(good));
    const remote = { ...good, counterstrikesharp: '1.0.999' };
    const ok = (async () => new Response(JSON.stringify(remote))) as unknown as typeof fetch;
    const down = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
    expect((await loadManifest({ bundledPath, fetchImpl: ok })).manifest.counterstrikesharp).toBe('1.0.999');
    const fallback = await loadManifest({ bundledPath, fetchImpl: down });
    expect(fallback).toMatchObject({ source: 'bundled', remoteError: 'HTTP 404' });
  });
});

describe('steamcmd parsing', () => {
  it('parses progress, success, buildid and steam.inf', () => {
    expect(parseSteamcmdProgress(' Update state (0x61) downloading, progress: 12.34 (1 / 2)')).toEqual({ state: 'downloading', percent: 12.34 });
    expect(parseSteamcmdProgress('Logging in user ... OK')).toBeNull();
    expect(isSteamcmdSuccess("...\nSuccess! App '730' fully installed.\n")).toBe(true);
    expect(isSteamcmdSuccess('Error! App \'730\' state is 0x202 after update job.')).toBe(false);
    expect(parseAppManifestBuildId('"AppState"\n{\n\t"buildid"\t\t"24828357"\n}')).toBe('24828357');
    expect(parseSteamInf('PatchVersion=1.42.0.1\r\nVersionDate=Nov 30 2026\r\n')).toEqual({ PatchVersion: '1.42.0.1', VersionDate: 'Nov 30 2026' });
  });

  it('splits \\r progress updates into lines', () => {
    const lines: string[] = [];
    const s = createLineSplitter((l) => lines.push(l));
    s.push('a\r');
    s.push('b\r\nc');
    s.flush();
    expect(lines).toEqual(['a', 'b', 'c']);
  });
});

describe('processes', () => {
  it('tells the dedicated server apart from the game client', () => {
    expect(isDedicatedCommandLine('"C:\\cs2server\\game\\bin\\win64\\cs2.exe"  -dedicated -port 27015')).toBe(true);
    expect(isDedicatedCommandLine('"C:\\Steam\\cs2.exe" -steam -allow_third_party_software')).toBe(false);
    expect(isDedicatedCommandLine(null)).toBe(false);
  });

  it('parses ConvertTo-Json output for one, many or no processes', () => {
    expect(parseProcessJson('')).toEqual([]);
    // One probe answers both: dedicated servers (not the player's own cs2.exe) and FACEIT.
    expect(parseProbeJson('{"cs2":[{"ProcessId":5,"CommandLine":"cs2.exe -dedicated +map de_nuke"},{"ProcessId":6,"CommandLine":"cs2.exe -steam"}],"faceit":true}'))
      .toEqual({ servers: [{ pid: 5, commandLine: 'cs2.exe -dedicated +map de_nuke' }], faceit: true });
    expect(parseProbeJson('{"cs2":[],"faceit":false}')).toEqual({ servers: [], faceit: false });
    expect(parseProcessJson('{"ProcessId":1,"CommandLine":null}')).toEqual([{ pid: 1, commandLine: '' }]);
    expect(parseProcessJson('[{"ProcessId":1,"CommandLine":"a"},{"ProcessId":2,"CommandLine":"b"}]')).toHaveLength(2);
  });

  it('encodes PowerShell as UTF-16LE base64', () => {
    expect(Buffer.from(encodePowerShell("'é'"), 'base64').toString('utf16le')).toBe("'é'");
  });
});

describe('rcon status parsing', () => {
  it('extracts bots and humans', () => {
    const status = [
      '---------players--------',
      '  id     time ping loss      state   rate adr name',
      '    0      BOT    0    0     active      0 \'Baroud\'',
      '    2    05:12   15    0     active 786432 192.168.0.10:27005 \'pedro\'',
      '   1      BOT    0    0     active      0 \'SourceTV\'',
      '65535 [NoChan]    0    0 challenging      0unknown \'\'',
      '#end',
    ].join('\n');
    expect(parseStatusPlayers(status)).toEqual([
      { time: 'BOT', ping: '0', name: 'Baroud', bot: true },
      { time: '05:12', ping: '15', name: 'pedro', bot: false },
    ]);
  });
});

describe('settings', () => {
  it('shows the wizard on a fresh install but not to people upgrading', async () => {
    const fresh = new SettingsStore(path.join(await tmpDir(), 'settings.json'), plainCodec);
    expect((await fresh.load()).onboarded).toBe(false);

    const oldFile = path.join(await tmpDir(), 'settings.json');
    await fs.writeFile(oldFile, JSON.stringify({ hostname: 'Old', rconPassword: 'x' }));
    const upgraded = await new SettingsStore(oldFile, plainCodec).load();
    expect(upgraded).toMatchObject({ onboarded: true, hostname: 'Old' });
    expect(upgraded.liveToken).toMatch(/^[a-f0-9]{32}$/);
    // persisted, so the token stays the same next time
    expect(JSON.parse(await fs.readFile(oldFile, 'utf8')).liveToken).toBe(upgraded.liveToken);
    expect(await new SettingsStore(oldFile, plainCodec).toPublic()).not.toHaveProperty('liveToken');
  });

  it('generates an RCON password on first run and never exposes secrets', async () => {
    const file = path.join(await tmpDir(), 'settings.json');
    const store = new SettingsStore(file, plainCodec);
    const s = await store.load();
    expect(s.rconPassword.length).toBeGreaterThanOrEqual(20);
    await store.setGslt('ABCDEF0123456789ABCDEF0123456789');
    const pub = await store.toPublic();
    expect(pub.hasGslt).toBe(true);
    expect(JSON.stringify(pub)).not.toContain(s.rconPassword);
    expect(JSON.stringify(pub)).not.toContain('ABCDEF0123456789');
    // Survives a reload.
    const again = new SettingsStore(file, plainCodec);
    expect(await again.getGslt()).toBe('ABCDEF0123456789ABCDEF0123456789');
    expect((await again.load()).rconPassword).toBe(s.rconPassword);
  });

  it('validates the token and allows removing it', async () => {
    const store = new SettingsStore(path.join(await tmpDir(), 's.json'), plainCodec);
    await expect(store.setGslt('not-a-token')).rejects.toThrow(/32 hex/);
    await store.setGslt('ABCDEF0123456789ABCDEF0123456789');
    await store.setGslt(null);
    expect(await store.getGslt()).toBeNull();
  });

  it('imports the legacy .env (ignoring the placeholder password)', async () => {
    const dir = await tmpDir();
    const store = new SettingsStore(path.join(dir, 's.json'), plainCodec);
    await fs.writeFile(path.join(dir, '.env'), '# c\nRCON_PASSWORD=CHANGE_ME_RCON\nSTEAM_ACCOUNT_TOKEN=ABCDEF0123456789ABCDEF0123456789\n');
    const before = (await store.load()).rconPassword;
    await importLegacyEnv(store, path.join(dir, '.env'));
    expect((await store.load()).rconPassword).toBe(before);
    expect(await store.getGslt()).toBe('ABCDEF0123456789ABCDEF0123456789');
  });
});

describe('skins toggle', () => {
  it('moves the plugin between plugins/ and plugins/disabled/', async () => {
    const p = serverPaths(await tmpDir());
    const active = path.join(p.cssPluginsDir, 'InventorySimulator');
    await fs.mkdir(active, { recursive: true });
    await fs.writeFile(path.join(active, 'InventorySimulator.dll'), 'x');
    await setSkinsEnabled(p, false);
    await expect(fs.access(active)).rejects.toThrow();
    await fs.access(path.join(p.cssDisabledPluginsDir, 'InventorySimulator', 'InventorySimulator.dll'));
    await setSkinsEnabled(p, false); // idempotent
    await setSkinsEnabled(p, true);
    await fs.access(path.join(active, 'InventorySimulator.dll'));
  });
});

describe('public IP', () => {
  const reply = (body: string, ok = true) => async () => ({ ok, text: async () => body });

  it('classifies private and public IPv4', () => {
    for (const ip of ['10.0.0.1', '172.16.5.4', '192.168.0.10', '127.0.0.1', '::ffff:192.168.1.2', '100.100.1.1', '169.254.1.1']) expect(isPrivateIpv4(ip)).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '203.0.113.7', 'not-an-ip']) expect(isPrivateIpv4(ip)).toBe(false);
  });

  it('takes the first valid public answer and skips bad sources', async () => {
    const calls: string[] = [];
    const fetchFn = async (url: string) => {
      calls.push(url);
      if (url === 'a') throw new Error('offline');
      if (url === 'b') return { ok: true, text: async () => '<html>' };
      return { ok: true, text: async () => ' 203.0.113.7\n' };
    };
    expect(await fetchPublicIp(fetchFn, ['a', 'b', 'c'])).toBe('203.0.113.7');
    expect(calls).toEqual(['a', 'b', 'c']);
    expect(await fetchPublicIp(reply('192.168.0.2'), ['x'])).toBeNull();
    expect(await fetchPublicIp(reply('1.2.3.4', false), ['x'])).toBeNull();
  });

  it('caches the lookup', async () => {
    let n = 0;
    const get = createPublicIpProvider(async () => { n++; return { ok: true, text: async () => '203.0.113.7' }; });
    expect(await get()).toBe('203.0.113.7');
    expect(await get()).toBe('203.0.113.7');
    expect(n).toBe(1);
  });
});
