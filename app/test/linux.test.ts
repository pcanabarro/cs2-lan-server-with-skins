import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateTarListing } from '../src/core/download.js';
import { buildLaunchArgs, buildLaunchCfg, LAUNCH_CFG } from '../src/core/launcher.js';
import { packageHashes, pluginDownloads, validateManifest } from '../src/core/manifest.js';
import { isAbsoluteServerDir, serverPaths } from '../src/core/paths.js';
import { belongsToServer, procCmdline, sameExecutable } from '../src/core/processes.js';
import { ensureSteamclientSdk } from '../src/core/steamcmd.js';
import { parseSsOwners } from '../src/core/system.js';
import { runDoctor, type DoctorProbes } from '../src/core/doctor.js';
import { defaultSettings } from '../src/core/settings.js';

const base = { map: 'de_mirage', mode: 'competitive' as const, network: 'lan' as const, hostname: 'My LAN: night', rconPassword: 'pw', skinsEnabled: true };
const hash = (c: string) => c.repeat(64);

describe('linux paths', () => {
  const p = serverPaths('/home/me/cs2server', 'linux');
  it('uses the native Linux server and steamcmd.sh', () => {
    expect(p.gameBin).toBe('/home/me/cs2server/game/bin/linuxsteamrt64/cs2');
    expect(p.steamcmdExe).toBe('/home/me/cs2server/tools/steamcmd/steamcmd.sh');
    expect(p.steamclientSrc).toBe('/home/me/cs2server/tools/steamcmd/linux64/steamclient.so');
    expect(p.gameinfo).toBe('/home/me/cs2server/game/csgo/gameinfo.gi');
  });
  it('keeps Windows paths for win32', () => {
    expect(serverPaths('C:\\cs2server', 'win32').gameBin).toBe('C:\\cs2server\\game\\bin\\win64\\cs2.exe');
  });
  it('validates absolute folders per OS', () => {
    expect(isAbsoluteServerDir('/srv/cs2', 'linux')).toBe(true);
    expect(isAbsoluteServerDir('C:\\cs2', 'linux')).toBe(false);
    expect(isAbsoluteServerDir('C:\\cs2', 'win32')).toBe(true);
    expect(isAbsoluteServerDir('/srv/cs2', 'win32')).toBe(false);
  });
});

describe('linux manifest', () => {
  const m = validateManifest({ metamod: '2.0.0-git1494', counterstrikesharp: '1.0.381', inventorySimulator: '3.8.3', verifiedAt: 'x',
    sha256: { metamod: hash('a'), counterstrikesharp: hash('b'), inventorySimulator: hash('c') },
    sha256Linux: { metamod: hash('d'), counterstrikesharp: hash('e'), inventorySimulator: hash('c') } });
  it('downloads the Linux packages', () => {
    const urls = pluginDownloads(m, 'linux');
    expect(urls.metamod).toBe('https://mms.alliedmods.net/mmsdrop/2.0/mmsource-2.0.0-git1494-linux.tar.gz');
    expect(urls.counterstrikesharp).toBe('https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v1.0.381/counterstrikesharp-with-runtime-linux-1.0.381.zip');
  });
  it('picks the hashes of the OS', () => {
    expect(packageHashes(m, 'linux')?.metamod).toBe(hash('d'));
    expect(packageHashes(m, 'win32')?.metamod).toBe(hash('a'));
  });
  it('rejects malformed Linux hashes', () => {
    expect(() => validateManifest({ ...m, sha256Linux: { metamod: 'x' } })).toThrow(/SHA-256/);
  });
});

describe('linux launcher', () => {
  const opts = { ...base, logUrl: 'http://127.0.0.1:3001/log/abc123' };
  it('moves hostname and log URL into the launch cfg (argv cannot keep their quotes)', () => {
    const args = buildLaunchArgs(opts, 'linux');
    expect(args).not.toContain('+hostname');
    expect(args).not.toContain('+logaddress_add_http');
    const i = args.indexOf(LAUNCH_CFG);
    expect(args[i - 1]).toBe('+exec');
    expect(i).toBeGreaterThan(args.lastIndexOf('server.cfg'));
    expect(args.slice(-2)).toEqual(['+sv_lan', '1']);
  });
  it('writes a cfg with quoted values and no secrets', () => {
    const cfg = buildLaunchCfg(opts);
    expect(cfg).toContain('hostname "My LAN: night"');
    expect(cfg).toContain('logaddress_add_http "http://127.0.0.1:3001/log/abc123"');
    expect(cfg).not.toContain('rcon_password');
  });
});

describe('linux processes', () => {
  const gameBin = '/home/me/cs2server/game/bin/linuxsteamrt64/cs2';
  it('joins /proc cmdline argv', () => {
    expect(procCmdline(`${gameBin}\0-dedicated\0+hostname\0My LAN\0-port\x0027016\0`)).toBe(`${gameBin} -dedicated +hostname "My LAN" -port 27016`);
  });
  it('compares Linux executables exactly', () => {
    expect(sameExecutable(gameBin, gameBin)).toBe(true);
    expect(sameExecutable(gameBin.toUpperCase(), gameBin)).toBe(false);
    expect(sameExecutable('cs2', gameBin)).toBe(false);
  });
  it('owns only its own dedicated server and port', () => {
    const proc = { pid: 9, executablePath: gameBin, commandLine: `${gameBin} -dedicated -port 27015` };
    expect(belongsToServer(proc, { gameBin })).toBe(true);
    expect(belongsToServer({ ...proc, commandLine: `${gameBin} -dedicated -port 27016` }, { gameBin })).toBe(false);
    expect(belongsToServer({ ...proc, executablePath: '/other/cs2' }, { gameBin })).toBe(false);
  });
});

describe('linux system', () => {
  it('parses ss output', () => {
    const udp = 'UNCONN 0 0 0.0.0.0:27015 0.0.0.0:* users:(("cs2",pid=123,fd=5))\nUNCONN 0 0 0.0.0.0:5353 0.0.0.0:* users:(("avahi",pid=7,fd=1))\nUNCONN 0 0 [::]:27015 [::]:*';
    expect(parseSsOwners(udp, 27015, 'UDP')).toEqual([{ pid: 123, name: 'cs2', protocol: 'UDP' }, { pid: 0, name: '?', protocol: 'UDP' }]);
  });
  it('rejects tar packages with links or climbing paths', () => {
    expect(() => validateTarListing('drwx a/\n-rw- a/b\n', 'a/\na/b\n')).not.toThrow();
    expect(() => validateTarListing('lrwx a\n', 'a\n')).toThrow(/links/);
    expect(() => validateTarListing('-rw- x\n', '../x\n')).toThrow(/path/);
  });
  it('copies steamclient.so into ~/.steam/sdk64', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cs2host-linux-'));
    const p = serverPaths(path.join(root, 'srv'), 'linux');
    await fs.mkdir(path.dirname(p.steamclientSrc!), { recursive: true });
    await fs.writeFile(p.steamclientSrc!, 'lib');
    expect(await ensureSteamclientSdk(p, path.join(root, 'home'))).toBe(true);
    expect(await fs.readFile(path.join(root, 'home', '.steam', 'sdk64', 'steamclient.so'), 'utf8')).toBe('lib');
    expect(await ensureSteamclientSdk(p, path.join(root, 'home'))).toBe(false);
    await fs.rm(root, { recursive: true, force: true });
  });
});

describe('linux doctor', () => {
  const manifest = { metamod: '2.0.0-git1494', counterstrikesharp: '1.0.381', inventorySimulator: '3.8.3', verifiedAt: 'x' };
  const probes = (over: Partial<DoctorProbes> = {}): DoctorProbes => ({
    freeDiskBytes: async () => 500 * 1024 ** 3,
    readInstalledCs2: async () => ({ installed: false, patchVersion: null, versionDate: null, buildId: null }),
    serverVersion: async () => null, checkCs2UpToDate: async () => null, readInstallMarker: async () => null,
    readMetamodEnabled: async () => null, isFaceitRunning: async () => false, dedicatedServerPids: async () => [],
    portOwners: async () => [], firewallAllowsProgram: async () => null, cfgFilesWithRcon: async () => [],
    followsGuidelines: async () => null, activeLegacyPlugins: async () => [], isSkinsPluginActive: async () => false,
    steamcmdLibs: async () => false, ...over,
  });
  const input = { paths: serverPaths('/srv/cs2', 'linux'), settings: defaultSettings(), hasGslt: false, manifest, platform: 'linux' as const };
  it('asks for steamcmd 32-bit libraries and skips FACEIT', async () => {
    const checks = Object.fromEntries((await runDoctor(input, probes())).map((c) => [c.id, c]));
    expect(checks['steamcmd-libs']).toMatchObject({ status: 'error', fix: { kind: 'elevated' } });
    expect(checks.faceit).toBeUndefined();
    expect(checks.firewall).toBeUndefined();
  });
});

describe('friends page port fallback', () => {
  it('moves on to the next port when one is refused', async () => {
    const { createServer } = await import('node:http');
    const express = (await import('express')).default;
    const { listenOnFirstFreePort } = await import('../src/server/live.js');
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '0.0.0.0', () => r()));
    const taken = (blocker.address() as { port: number }).port;
    const result = await listenOnFirstFreePort(express(), [taken, 0]);
    expect(result?.port).toBe(0);
    expect((result!.server.address() as { port: number }).port).not.toBe(taken);
    await new Promise((r) => result!.server.close(r));
    await new Promise((r) => blocker.close(r));
  });
});
