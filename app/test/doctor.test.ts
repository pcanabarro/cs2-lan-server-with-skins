import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { realProbes, runDoctor, type DoctorProbes } from '../src/core/doctor.js';
import { ensureMetamodSearchPath, removeMetamodSearchPath } from '../src/core/gameinfo.js';
import { serverPaths } from '../src/core/paths.js';
import { defaultSettings } from '../src/core/settings.js';
import { compareVersions, parsePortOwners, parseUpToDateResponse } from '../src/core/system.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const manifest = { cs2PatchVersion: '1.42.0.1', metamod: '2.0.0-git1494', counterstrikesharp: '1.0.381', inventorySimulator: '3.8.3', verifiedAt: '2026-12-01' };

/** A healthy machine; each test breaks one thing. */
function probes(over: Partial<DoctorProbes> = {}): DoctorProbes {
  return {
    freeDiskBytes: async () => 200 * 1024 ** 3,
    readInstalledCs2: async () => ({ installed: true, patchVersion: '1.42.0.1', versionDate: 'Nov 30 2026', buildId: '1' }),
    serverVersion: async () => '1.42.0.1',
    checkCs2UpToDate: async () => ({ upToDate: true, requiredVersion: null }),
    readInstallMarker: async () => ({ ...manifest, installedAt: 'x' }),
    readMetamodEnabled: async () => true,
    isFaceitRunning: async () => false,
    dedicatedServerPids: async () => [],
    portOwners: async () => [],
    firewallAllowsProgram: async () => true,
    cfgFilesWithRcon: async () => [],
    followsGuidelines: async () => false,
    activeLegacyPlugins: async () => [],
    isSkinsPluginActive: async () => true,
    ...over,
  };
}

const input = (settings = {}) => ({ paths: serverPaths('C:\\cs2server', 'win32'), settings: { ...defaultSettings(), ...settings }, hasGslt: false, manifest, platform: 'win32' as const });
const byId = (checks: Awaited<ReturnType<typeof runDoctor>>) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe('doctor', () => {
  it('reports a healthy LAN host as all ok', async () => {
    const checks = await runDoctor(input(), probes());
    expect(checks.filter((c) => c.status !== 'ok')).toEqual([]);
  });

  it('asks for a full install when CS2 is missing (and blocks start until then)', async () => {
    const c = byId(await runDoctor(input(), probes({ readInstalledCs2: async () => ({ installed: false, patchVersion: null, versionDate: null, buildId: null }), freeDiskBytes: async () => 50 * 1024 ** 3 })));
    expect(c['cs2-installed']).toMatchObject({ status: 'error', blocksStart: true, fix: { kind: 'setup-cs2' } });
    expect(c.disk.status).toBe('error');
    expect(c.plugins).toBeUndefined();
  });

  it('asks Steam about PatchVersion, not ServerVersion', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'doctor-'));
    const steamInf = path.join(dir, 'steam.inf');
    await fs.writeFile(steamInf, 'ClientVersion=2000951\r\nServerVersion=2000951\r\nPatchVersion=1.42.0.1\r\n');
    expect(await realProbes.serverVersion({ ...serverPaths(dir), steamInf })).toBe('1.42.0.1');
    await fs.rm(dir, { recursive: true });
  });

  it('mentions newer plugin releases without warning or installing them', async () => {
    const checks = await runDoctor(input(), probes({ latestPlugins: async () => ({ metamod: '2.0.0-git1494', counterstrikesharp: '1.0.381', inventorySimulator: '3.8.4' }) }));
    const check = byId(checks)['plugins-latest'];
    expect(check).toMatchObject({ status: 'ok', info: true });
    expect(check.message).toContain('Inventory Simulator 3.8.3 → 3.8.4');
    expect(check.fix).toBeUndefined();
  });

  it('detects an outdated server through Steam', async () => {
    const c = byId(await runDoctor(input(), probes({ checkCs2UpToDate: async () => ({ upToDate: false, requiredVersion: '1.42.0.2' }) })));
    expect(c['cs2-update']).toMatchObject({ status: 'error', fix: { kind: 'setup-cs2' } });
    expect(c['cs2-update'].message).toContain('1.42.0.2');
  });

  it('skips the version check when offline instead of failing', async () => {
    const c = byId(await runDoctor(input(), probes({ checkCs2UpToDate: async () => null })));
    expect(c['cs2-update'].status).toBe('skip');
  });

  it('offers a plugin update when the manifest moved on', async () => {
    const c = byId(await runDoctor(input(), probes({ readInstallMarker: async () => ({ ...manifest, counterstrikesharp: '1.0.380', installedAt: 'x' }) })));
    expect(c.plugins).toMatchObject({ status: 'warn', fix: { kind: 'setup' } });
    expect(c.plugins.message).toContain('1.0.380 → 1.0.381');
  });

  it('warns on patch day and offers running without plugins', async () => {
    const c = byId(await runDoctor(input(), probes({ readInstalledCs2: async () => ({ installed: true, patchVersion: '1.42.1.0', versionDate: null, buildId: null }) })));
    expect(c['plugins-compat']).toMatchObject({ status: 'warn', fix: { kind: 'setting' } });
  });

  it('auto-fixes gameinfo.gi in both directions', async () => {
    expect(byId(await runDoctor(input(), probes({ readMetamodEnabled: async () => false }))).gameinfo).toMatchObject({ status: 'error', fix: { kind: 'auto' } });
    expect(byId(await runDoctor(input({ pluginsEnabled: false }), probes())).gameinfo).toMatchObject({ status: 'error', fix: { kind: 'auto' } });
    expect(byId(await runDoctor(input({ pluginsEnabled: false }), probes({ readMetamodEnabled: async () => false }))).gameinfo.status).toBe('ok');
  });

  it('blocks start on FACEIT and on a port taken by another program', async () => {
    const c = byId(await runDoctor(input(), probes({ isFaceitRunning: async () => true, portOwners: async () => [{ pid: 42, name: 'srcds', protocol: 'UDP' }] })));
    expect(c.faceit).toMatchObject({ status: 'error', blocksStart: true, fix: { kind: 'elevated' } });
    expect(c.port).toMatchObject({ status: 'error', blocksStart: true });
    expect(c.port.message).toContain('srcds (PID 42, UDP)');
  });

  it('does not flag the port when our own server holds it', async () => {
    const c = byId(await runDoctor(input(), probes({ dedicatedServerPids: async () => [7], portOwners: async () => [{ pid: 7, name: 'cs2', protocol: 'UDP' }] })));
    expect(c.port.status).toBe('ok');
  });

  it('flags rcon_password in cfgs, skins/guidelines drift and legacy plugins', async () => {
    const c = byId(await runDoctor(input(), probes({
      cfgFilesWithRcon: async () => ['C:\\cs2server\\game\\csgo\\cfg\\server.cfg'],
      followsGuidelines: async () => true,
      isSkinsPluginActive: async () => false,
      activeLegacyPlugins: async () => ['WeaponPaints'],
    })));
    expect(c['rcon-cfg']).toMatchObject({ status: 'error', fix: { kind: 'auto' } });
    expect(c.guidelines.fix?.kind).toBe('auto');
    expect(c.skins.fix?.kind).toBe('auto');
    expect(c.legacy.message).toContain('WeaponPaints');
  });

  it('warns about token and skins in internet mode', async () => {
    const c = byId(await runDoctor(input({ network: 'internet' }), probes()));
    expect(c.gslt.status).toBe('warn');
    expect(c['internet-skins'].fix?.kind).toBe('setting');
    expect(c['server-password'].status).toBe('warn');
    expect(byId(await runDoctor(input({ network: 'internet', serverPassword: 'friends' }), probes()))['server-password'].status).toBe('ok');
  });

  it('turns a failing probe into a skip instead of throwing', async () => {
    const c = byId(await runDoctor(input(), probes({ freeDiskBytes: async () => { throw new Error('boom'); } })));
    expect(c.disk.status).toBe('skip');
  });
});

describe('gameinfo vanilla mode', () => {
  it('removing MetaMod restores the vanilla file byte-for-byte', async () => {
    const vanilla = await fs.readFile(path.join(fixtures, 'gameinfo.vanilla.gi'), 'utf8');
    const patched = await fs.readFile(path.join(fixtures, 'gameinfo.patched.gi'), 'utf8');
    expect(removeMetamodSearchPath(patched)).toEqual({ content: vanilla, changed: true });
    expect(ensureMetamodSearchPath(removeMetamodSearchPath(patched).content).content).toBe(patched);
  });
});

describe('system parsers', () => {
  it('reads the Steam UpToDateCheck response', () => {
    expect(parseUpToDateResponse({ response: { success: true, up_to_date: true } })).toEqual({ upToDate: true, requiredVersion: null });
    expect(parseUpToDateResponse({ response: { success: true, up_to_date: false, message: 'Server version required: 1.42.0.1' } }))
      .toEqual({ upToDate: false, requiredVersion: '1.42.0.1' });
    expect(parseUpToDateResponse({ response: { success: false } })).toBeNull();
  });

  it('compares dotted versions', () => {
    expect(compareVersions('1.42.0.1', '1.42.0.1')).toBe(0);
    expect(compareVersions('1.42.1.0', '1.42.0.9')).toBeGreaterThan(0);
    expect(compareVersions('1.41.9', '1.42')).toBeLessThan(0);
  });

  it('parses port owners from PowerShell JSON (single object or array)', () => {
    expect(parsePortOwners('')).toEqual([]);
    expect(parsePortOwners('{"pid":5,"protocol":"UDP","name":"cs2"}')).toEqual([{ pid: 5, name: 'cs2', protocol: 'UDP' }]);
    expect(parsePortOwners('[{"pid":5,"protocol":"TCP","name":null}]')).toEqual([{ pid: 5, name: '?', protocol: 'TCP' }]);
  });
});
