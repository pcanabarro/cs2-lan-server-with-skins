import { activeServerPassword, SERVER_PASSWORD, ADMIN_PASSWORD_HELP, ADMIN_PASSWORD_MIN, SERVER_PASSWORD_HELP } from '../core/settings.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import QRCode from 'qrcode';
import type { MatchState } from '../core/live/match.js';
import { findDemo, listDemos } from '../core/demos.js';
import { applyAutoFixes, applyFix, runDoctor, type CheckResult } from '../core/doctor.js';
import { GAME_MODES, isGameMode, launchServer, type GameMode, type NetworkMode, readWarmupMap } from '../core/launcher.js';
import { loadManifest, type LoadedManifest } from '../core/manifest.js';
import { IS_LINUX, isAbsoluteServerDir, serverPaths } from '../core/paths.js';
import { isSkinsPluginActive, readInstallMarker } from '../core/plugins.js';
import { findDedicatedServers, forgetServerLookup, isFaceitRunning, rememberServer, stopDedicatedServers } from '../core/processes.js';
import { parseStatusMap, parseStatusPlayers, RconCommandError, sendRcon as sendRconCommand, type RconTarget } from '../core/rcon.js';
import { runSetup } from '../core/setup.js';
import type { Settings, SettingsStore } from '../core/settings.js';
import { readInstalledCs2, type SteamcmdProgress } from '../core/steamcmd.js';
import { lanAddresses, liveUrls } from './live.js';
import { freeDiskBytes } from '../core/system.js';
import { FULL_INSTALL_BYTES } from '../core/doctor.js';
import { archivedRoundPath, deleteMatch, dropDuplicateLogMatches, isMatchId, linkMatchStats, listMatchHistory, listPublicDemos, parseBackup, readMatches, RESTORE_FILE, saveLogMatch, setDemoValid, setMatchPublic, stageRestore, syncMatchArchive } from '../core/matches.js';
import { deleteStatsFor, loadStats, loadUnfinishedStats, saveMatchStats } from '../core/stats.js';
import type { PublicHooks, SavedVeto } from './live.js';
import { seriesProgress, type TeamIndex, type VetoState } from '../core/veto.js';
import { isPanelRequest } from './security.js';
import { MATCH_RULE_CVARS, matchRulesCommand, parseMatchRules } from '../core/matchRules.js';
import { syncCfgTemplates } from '../core/cfg.js';
import { KnifeController, type KnifeChoice, type KnifeState } from '../core/knife.js';
import { makeMatchId } from '../core/matches.js';
import { statsDir } from '../core/stats.js';
export { isOwnHostName } from './security.js';
import type { PublicServerInfo } from './serverInfo.js';
import { recoverSetup } from '../core/setupTransaction.js';
import { ensureRadarAssets } from '../core/radarAssets.js';
import { installSkinsPlugin, skinsPluginVersion } from '../core/skinsPlugin.js';
import { radarPluginVersion, syncRadarPlugin, writeRadarPluginConfig } from '../core/radarPlugin.js';

/** "mp_maxrounds = 4" (CS2 may add flags/help after the value): the limits found in an RCON answer. */
export function parseRoundLimits(out: string): { maxRounds?: number; otMaxRounds?: number } {
  const max = out.match(/(?:^|\s|")mp_maxrounds"?\s*(?:=|is)\s*"?(\d+)/m);
  const ot = out.match(/mp_overtime_maxrounds"?\s*(?:=|is)\s*"?(\d+)/m);
  return { maxRounds: max ? Number(max[1]) : undefined, otMaxRounds: ot ? Number(ot[1]) : undefined };
}

export interface AppContext {
  settings: SettingsStore;
  bundledManifestPath: string;
  cfgTemplatesDir: string;
  uiDir: string;
  /** Build of plugin/PixelLanRadar shipped with the app (missing in dev clones without `dotnet publish`). */
  radarPluginDir?: string;
  /** Built PixelSkins plugin (pixelskins/plugin). */
  skinsPluginDir?: string;
  /** Live scoreboard server (separate port, LAN-visible). */
  live?: {
    port: number;
    match: MatchState;
    setHooks?: (hooks: PublicHooks) => void;
    /** Drops the cached public stats after the match list changed. */
    refreshStats?: () => void;
    getVeto?: () => VetoState | null;
    recordResult?: (map: string, score: { ct: number; t: number }) => boolean;
    setResult?: (index: number, winner: TeamIndex | null | undefined) => string | null;
    /** Knife round status for the public page, and the side it decided on a series map. */
    setKnife?: (state: KnifeState | null) => void;
    setKnifeStart?: (map: string, startsCt: TeamIndex) => boolean;
    /** Series team on CT / T right now (null without a series for this map). */
    teamNames?: () => { ct: string; t: string } | null;
    /** The map veto, run from the panel's Veto tab (the friends' page only watches it). */
    vetoHost?: {
      view: () => unknown;
      create: (body: unknown) => string | null;
      act: (body: unknown) => string | null;
      clear: () => void;
    };
  };
  /** Public IPv4 of this PC, shown in internet mode so the host can send friends the connect command. */
  publicIp?: () => Promise<string | null>;
  serverInfo?: () => Promise<PublicServerInfo>;
  /** How often to check that the server still runs while a match is live (default 5 s; 0 = never, for tests). */
  liveWatchMs?: number;
  /** Copy new round backups into the match archive every N ms (0/undefined = only on demand). */
  archiveIntervalMs?: number;
}

interface SetupJob {
  running: boolean;
  step: number;
  total: number;
  title: string;
  logs: string[];
  progress: SteamcmdProgress | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Start the server when setup succeeds (Start clicked on an outdated install). */
  startAfter: StartRequest | null;
}

interface StartRequest {
  map: string;
  mode: GameMode;
  network: NetworkMode;
}

/** Warmup on every map load: the host ends it from the panel when everyone is ready. */
export const WARMUP_SECONDS = 3600;
const MAP_SETUP_GUARD_MS = 20_000;
/** Time on the final scoreboard before the next series map loads. */
const NEXT_MAP_DELAY_MS = 15_000;

export function createApp(ctx: AppContext) {
  const app = express();
  const job: SetupJob = { running: false, step: 0, total: 0, title: '', logs: [], progress: null, error: null, startedAt: null, finishedAt: null, startAfter: null };
  let manifestCache: LoadedManifest | null = null;

  const paths = async () => serverPaths((await ctx.settings.load()).serverDir);
  const sendRcon = async (command: string, target: RconTarget) => {
    forgetServerLookup();
    if (!(await findDedicatedServers(await paths())).length) throw new Error('This server instance is not running.');
    return sendRconCommand(command, target);
  };
  const getManifest = async (refresh = false) => {
    if (!manifestCache || refresh) manifestCache = await loadManifest({ bundledPath: ctx.bundledManifestPath });
    return manifestCache;
  };

  // Local peer + configured host + same origin (or a logged-in admin session): authority boundary for the panel.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isPanelRequest(req)) return next();
    res.status(403).json({ success: false, error: 'Forbidden host' });
  });
  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(ctx.uiDir));

  const wrap =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response) =>
      fn(req, res).catch((err: Error) => res.status(500).json({ success: false, error: err.message }));
  let powerBusy = false;
  const powerWrap = (fn: (req: Request, res: Response) => Promise<unknown>) => wrap(async (req, res) => {
    if (powerBusy || job.running) return res.status(409).json({ success: false, error: 'Another server operation is in progress.' });
    powerBusy = true;
    try { return await fn(req, res); } finally { powerBusy = false; }
  });

  app.get('/api/status', wrap(async (_req, res) => {
    const p = await paths();
    const [servers, faceit, cs2, plugins, skinsActive, skins, radar] = await Promise.all([
      findDedicatedServers(p), isFaceitRunning(), readInstalledCs2(p), readInstallMarker(p), isSkinsPluginActive(p),
      skinsPluginVersion(p), radarPluginVersion(p),
    ]);
    const readiness = ctx.serverInfo ? await ctx.serverInfo() : null;
    res.json({ running: servers.length > 0, faceit, cs2, plugins, ownPlugins: { skins, radar }, skinsActive, setupRunning: job.running, readiness });
  }));

  app.get('/api/settings', wrap(async (_req, res) => {
    res.json({ settings: await ctx.settings.toPublic(), gameModes: GAME_MODES });
  }));

  app.put('/api/settings', powerWrap(async (req, res) => {
    const b = req.body ?? {};
    const patch: Record<string, unknown> = {};
    const current = await ctx.settings.load();
    if (b.serverDir && b.serverDir !== current.serverDir && (await findDedicatedServers(serverPaths(current.serverDir))).length) return res.status(409).json({ success: false, error: 'Stop this instance before changing its folder.' });
    if (b.serverDir && b.serverDir !== current.serverDir) {
      if (ctx.live?.getVeto?.()) return res.status(409).json({ success: false, error: 'Clear the current veto before changing its server folder.' });
      await syncArchive();
      cancelMapTimers();
      ctx.live?.match.reset();
    }
    if (typeof b.hostname === 'string' && b.hostname.trim()) patch.hostname = b.hostname.trim().slice(0, 64);
    if (typeof b.skinsEnabled === 'boolean') patch.skinsEnabled = b.skinsEnabled;
    if (typeof b.pluginsEnabled === 'boolean') patch.pluginsEnabled = b.pluginsEnabled;
    if (typeof b.onboarded === 'boolean') patch.onboarded = b.onboarded;
    if (b.network === 'lan' || b.network === 'internet') patch.network = b.network;
    if (b.mode !== undefined && !isGameMode(b.mode)) return res.status(400).json({ success: false, error: 'Invalid game mode.' });
    if (isGameMode(b.mode)) patch.mode = b.mode;
    if (typeof b.eventMode === 'boolean') patch.eventMode = b.eventMode;
    if (b.language === 'en' || b.language === 'pt-BR') patch.language = b.language;
    if (typeof b.publicShowHealthMoney === 'boolean') patch.publicShowHealthMoney = b.publicShowHealthMoney;
    if (typeof b.publicShowRadar === 'boolean') patch.publicShowRadar = b.publicShowRadar;
    if (b.spectatorDelaySeconds !== undefined) patch.spectatorDelaySeconds = b.spectatorDelaySeconds;
    if (b.setupBackupKeepCount !== undefined) patch.setupBackupKeepCount = b.setupBackupKeepCount;
    if (b.setupBackupMaxMB !== undefined) patch.setupBackupMaxMB = b.setupBackupMaxMB;
    // '' turns remote admin off.
    if (typeof b.adminPassword === 'string') {
      const value = b.adminPassword.trim();
      if (value && value.length < ADMIN_PASSWORD_MIN) return res.status(400).json({ success: false, error: ADMIN_PASSWORD_HELP });
      patch.adminPassword = value.slice(0, 128);
    }
    if (b.serverPassword !== undefined) {
      const value = typeof b.serverPassword === 'string' ? b.serverPassword.trim() : null;
      if (value === null || !SERVER_PASSWORD.test(value)) return res.status(400).json({ success: false, error: SERVER_PASSWORD_HELP });
      patch.serverPassword = value;
    }
    if (typeof b.map === 'string') patch.map = b.map;
    if (typeof b.serverDir === 'string' && isAbsoluteServerDir(b.serverDir)) patch.serverDir = b.serverDir;
    const passwordBefore = current.serverPassword; // update() changes `current` in place
    const saved = await ctx.settings.update(patch);
    if (b.gslt !== undefined) await ctx.settings.setGslt(typeof b.gslt === 'string' ? b.gslt : null);
    // A new server password works right away on a running internet server; players already in stay.
    let passwordApplied: boolean | undefined;
    if (saved.serverPassword !== passwordBefore && saved.network === 'internet' && (await findDedicatedServers(await paths())).length > 0) {
      passwordApplied = await sendRcon(`sv_password "${saved.serverPassword}"`, { password: saved.rconPassword, timeoutMs: 3000 }).then(() => true, () => false);
    }
    if (b.publicShowRadar === true && !job.running) prepareRadarImages();
    res.json({ success: true, settings: await ctx.settings.toPublic(), ...(passwordApplied === undefined ? {} : { passwordApplied }) });
  }));

  /** Radar images for this CS2 version, in the background (download + extraction take a minute the first time). */
  const prepareRadarImages = () => {
    void (async () => {
      const p = await paths();
      const installed = await readInstalledCs2(p);
      if (!installed.installed) return;
      await ensureRadarAssets(p, installed.patchVersion, (m) => log(m));
    })().catch((err: Error) => log(`Radar images: ${err.message}`));
  };

  app.get('/api/manifest', wrap(async (req, res) => {
    res.json(await getManifest(req.query.refresh === '1'));
  }));

  const log = (m: string) => {
    job.logs.push(`[${new Date().toLocaleTimeString()}] ${m}`);
    if (job.logs.length > 500) job.logs.splice(0, job.logs.length - 500);
  };

  const doctorInput = async () => {
    const settings = await ctx.settings.load();
    const { manifest } = await getManifest();
    const live = ctx.live ? { exe: process.execPath, port: ctx.live.port } : undefined;
    return { paths: serverPaths(settings.serverDir), settings, hasGslt: Boolean(settings.gsltEncrypted), manifest, live };
  };
  const fixContext = (settings: Settings) => ({
    paths: serverPaths(settings.serverDir),
    settings,
    live: ctx.live ? { exe: process.execPath, port: ctx.live.port } : undefined,
    skinsPluginDir: ctx.skinsPluginDir,
    updateSettings: (patch: Partial<Settings>) => ctx.settings.update(patch),
  });

  /** Runs Setup in the background; the UI polls GET /api/setup. */
  const startSetupJob = async (updateCs2: boolean, startAfter: StartRequest | null = null) => {
    const settings = await ctx.settings.load();
    const { manifest, source } = await getManifest(true);
    Object.assign(job, { running: true, step: 0, total: 8, title: 'Starting', logs: [], progress: null, error: null, startedAt: new Date().toISOString(), finishedAt: null, startAfter });
    log(`Plugin versions from ${source} manifest (verified ${manifest.verifiedAt}).`);
    runSetup(
      { paths: serverPaths(settings.serverDir), manifest, cfgTemplatesDir: ctx.cfgTemplatesDir, skinsPluginDir: ctx.skinsPluginDir },
      { updateCs2, skinsEnabled: settings.skinsEnabled, pluginsEnabled: settings.pluginsEnabled, backupPolicy: { keepCount: settings.setupBackupKeepCount, maxMB: settings.setupBackupMaxMB } },
      {
        log,
        step: (i, total, title) => {
          Object.assign(job, { step: i, total, title });
          log(`[${i}/${total}] ${title}`);
        },
        progress: (p) => (job.progress = p),
      },
    )
      .then(async () => {
        if (!job.startAfter) return;
        log('Setup finished, starting the server...');
        const result = await startServer(job.startAfter);
        log(result.success ? result.message : `ERROR: ${result.message}`);
        result.warnings?.forEach((w) => log(`WARNING: ${w}`));
      })
      .catch((err: Error) => {
        job.error = err.message;
        log(`ERROR: ${err.message}`);
      })
      .finally(() => {
        job.running = false;
        job.finishedAt = new Date().toISOString();
      });
  };

  interface StartResult {
    success: boolean;
    message: string;
    warnings?: string[];
    checks?: CheckResult[];
    setupStarted?: boolean;
  }

  /**
   * Doctor first: safe fixes are applied, an outdated server/plugins triggers Setup
   * (and the server starts when it ends), blocking problems are reported.
   */
  const startServer = async (req: StartRequest, allowSetup = false): Promise<StartResult> => {
    if ((await findDedicatedServers(await paths())).length > 0) return { success: false, message: 'Server is already running.' };
    await recoverSetup(await paths());
    await ctx.settings.update(req);
    let input = await doctorInput();
    let checks = await runDoctor(input);
    const fixed = await applyAutoFixes(checks, fixContext(input.settings));
    if (fixed.length) {
      input = await doctorInput();
      checks = await runDoctor(input);
    }

    const needsCs2 = checks.some((c) => c.status === 'error' && c.fix?.kind === 'setup-cs2');
    const needsPlugins = checks.some((c) => c.status !== 'ok' && c.fix?.kind === 'setup');
    const blocking = checks.filter((c) => c.status === 'error' && c.blocksStart && c.id !== 'cs2-installed');
    if (blocking.length) {
      return { success: false, message: blocking.map((c) => `${c.title}: ${c.message}`).join(' '), checks };
    }
    if (needsCs2 || needsPlugins) {
      if (!allowSetup) return { success: false, message: 'Setup did not leave the server ready. Open the Doctor.', checks };
      await startSetupJob(needsCs2, req);
      return {
        success: true,
        setupStarted: true,
        message: needsCs2
          ? 'The CS2 server needs an update: updating first (see the Setup tab), the server starts right after.'
          : 'New plugin versions: updating first, the server starts right after.',
        warnings: fixed,
        checks,
      };
    }

    const s = input.settings;
    const gslt = await ctx.settings.getGslt();
    const skins = s.skinsEnabled && s.pluginsEnabled;
    // Save the rounds of a crashed match before the new server can overwrite them.
    await syncArchive();
    // New or missing cfgs (presets, server.cfg) reach servers installed by an older version without a Setup run.
    await syncCfgTemplates(ctx.cfgTemplatesDir, input.paths.cfgDir).catch((err: Error) => log(`Server cfgs: ${err.message}`));
    // Our own plugins are kept in step with the app at every start (no Setup needed).
    if (s.pluginsEnabled) {
      await installSkinsPlugin(input.paths, ctx.skinsPluginDir, skins)
        .then((ok) => { if (!ok && skins) log('PixelSkins plugin not bundled with this build: no skins.'); })
        .catch((err: Error) => log(`PixelSkins plugin: ${err.message}`));
    }
    // Live radar plugin: kept in step with the app at every start (no Setup needed). Loads with CounterStrikeSharp.
    if (s.pluginsEnabled && ctx.live && ctx.radarPluginDir) {
      const radarDir = ctx.radarPluginDir;
      const live = ctx.live;
      await (async () => {
        if (!(await syncRadarPlugin(input.paths, radarDir))) return log('Radar plugin not bundled with this build: the live radar stays empty.');
        await writeRadarPluginConfig(input.paths, `http://127.0.0.1:${live.port}/radar/${s.liveToken}`);
      })().catch((err: Error) => log(`Radar plugin: ${err.message}`));
    }
    if (s.publicShowRadar) prepareRadarImages();
    const pid = await launchServer(input.paths, {
      ...req, hostname: s.hostname, rconPassword: s.rconPassword, gslt, serverPassword: activeServerPassword(s), skinsEnabled: skins,
      maxPlayers: req.mode === 'deathmatch' ? 16 : undefined,
      logUrl: ctx.live ? `http://127.0.0.1:${ctx.live.port}/log/${s.liveToken}` : undefined,
    });
    forgetServerLookup();
    await rememberServer(input.paths, pid).catch((err: Error) => log(`Instance marker: ${err.message}`));
    ctx.live?.match.reset(req.map, req.mode);
    const warnings = [...fixed.map((f) => `Fixed: ${f}`), ...checks.filter((c) => c.status === 'warn').map((c) => `${c.title}: ${c.message}`)];
    return {
      success: true,
      message: `Server starting on ${req.map} (${GAME_MODES[req.mode].label}, ${req.network === 'lan' ? 'LAN' : 'Internet'}${s.pluginsEnabled ? '' : ', no plugins'}).`,
      warnings,
      checks,
    };
  };

  app.post('/api/setup', powerWrap(async (req, res) => {
    if (job.running) return res.json({ success: false, message: 'Setup is already running.' });
    cancelMapTimers();
    await syncArchive();
    ctx.live?.match.reset();
    await startSetupJob(req.body?.updateCs2 !== false);
    res.json({ success: true, message: 'Setup started.' });
  }));

  app.get('/api/doctor', wrap(async (_req, res) => {
    res.json({ checks: await runDoctor(await doctorInput()), setupRunning: job.running });
  }));

  /** "Verificar e corrigir": safe fixes now, Setup when the server or plugins are outdated. */
  app.post('/api/doctor/fix-all', powerWrap(async (_req, res) => {
    if (job.running) return res.json({ success: false, message: 'Setup is already running.' });
    const input = await doctorInput();
    const before = await runDoctor(input);
    const messages = await applyAutoFixes(before, fixContext(input.settings));
    const needsCs2 = before.some((c) => c.status !== 'ok' && c.fix?.kind === 'setup-cs2');
    const needsPlugins = before.some((c) => c.status !== 'ok' && c.fix?.kind === 'setup');
    if (needsCs2 || needsPlugins) {
      if ((await findDedicatedServers(await paths())).length > 0) {
        messages.push('Setup is needed but the server is running: stop it and click again.');
      } else {
        await startSetupJob(needsCs2);
        messages.push(needsCs2 ? 'Setup started (CS2 update + plugins).' : 'Setup started (plugins).');
      }
    }
    const manual = before.filter((c) => c.status !== 'ok' && c.status !== 'skip' && (!c.fix || c.fix.kind === 'elevated' || c.fix.kind === 'setting'));
    res.json({ success: true, messages, manual: manual.map((c) => c.id), checks: await runDoctor(await doctorInput()) });
  }));

  app.post('/api/doctor/fix', powerWrap(async (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const input = await doctorInput();
    const check = (await runDoctor(input)).find((c) => c.id === id);
    if (!check?.fix) return res.json({ success: false, message: 'Nothing to fix.' });
    if (check.fix.kind === 'setup' || check.fix.kind === 'setup-cs2') {
      if (job.running) return res.json({ success: false, message: 'Setup is already running.' });
      if ((await findDedicatedServers(await paths())).length > 0) return res.json({ success: false, message: 'Stop the server first.' });
      await startSetupJob(check.fix.kind === 'setup-cs2');
      return res.json({ success: true, message: 'Setup started.', setupStarted: true });
    }
    const message = await applyFix(id, fixContext(input.settings));
    res.json({ success: true, message, checks: await runDoctor(await doctorInput()) });
  }));

  app.get('/api/setup', (_req, res) => res.json(job));

  app.post('/api/start', powerWrap(async (req, res) => {
    if (job.running) return res.json({ success: false, message: 'Wait for Setup to finish.' });
    const s = await ctx.settings.load();
    const map = typeof req.body?.map === 'string' && /^[a-z0-9_]{2,64}$/i.test(req.body.map) ? req.body.map : s.map;
    if (req.body?.mode !== undefined && !isGameMode(req.body.mode)) return res.status(400).json({ success: false, error: 'Invalid game mode.' });
    const mode = isGameMode(req.body?.mode) ? req.body.mode : s.mode;
    const network = (req.body?.network === 'internet' || req.body?.network === 'lan' ? req.body.network : s.network) as NetworkMode;
    res.json(await startServer({ map, mode, network }, true));
  }));

  app.post('/api/stop', powerWrap(async (_req, res) => {
    cancelMapTimers();
    await syncArchive();
    const n = await stopDedicatedServers(await paths());
    // The log stops with the server: nothing would tell the live match it ended.
    ctx.live?.match.reset();
    res.json(n > 0 ? { success: true, message: 'Server stopped.' } : { success: false, message: 'Server is not running.' });
  }));

  app.post('/api/rcon', wrap(async (req, res) => {
    if (job.running || powerBusy) return res.status(409).json({ success: false, error: 'Wait for the server operation to finish.' });
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    if (!command) return res.status(400).json({ success: false, error: 'No command provided' });
    try {
      const response = await sendRcon(command, { password: (await ctx.settings.load()).rconPassword });
      res.json({ success: true, response });
      // mp_maxrounds typed in the console (or a config/mode that sets it): pick up the new match length.
      if (/maxrounds|exec|game_mode|game_type|changelevel|map\s/i.test(command)) setTimeout(() => void refreshRoundLimits(), 1000);
    } catch (err) {
      const status = err instanceof RconCommandError && err.authFailed ? 401 : 502;
      res.status(status).json({ success: false, error: (err as Error).message });
    }
  }));

  app.get('/api/players', wrap(async (_req, res) => {
    try {
      const status = await sendRcon('status', { password: (await ctx.settings.load()).rconPassword, timeoutMs: 2500 });
      res.json({ success: true, players: parseStatusPlayers(status) });
    } catch {
      res.json({ success: false, players: [] });
    }
  }));

  /** Wizard: free space and existing install for a candidate server folder. */
  app.get('/api/system/disk', wrap(async (req, res) => {
    const dir = typeof req.query.dir === 'string' ? req.query.dir : '';
    if (!isAbsoluteServerDir(dir)) return res.status(400).json({ success: false, error: IS_LINUX ? 'Use a full path, e.g. /home/you/cs2server' : 'Use a full Windows path, e.g. C:\\cs2server' });
    const [free, cs2] = await Promise.all([freeDiskBytes(dir), readInstalledCs2(serverPaths(dir))]);
    res.json({ success: true, free, required: FULL_INSTALL_BYTES, installed: cs2.installed, patchVersion: cs2.patchVersion });
  }));

  app.get('/api/connectivity', wrap(async (_req, res) => {
    const input = await doctorInput();
    const checks = await runDoctor(input);
    const readiness = ctx.serverInfo ? await ctx.serverInfo() : null;
    res.json({ readiness, checks: checks.filter((c) => ['port', 'firewall', 'live-firewall', 'gslt', 'cs2-update'].includes(c.id)),
      addresses: ctx.live ? liveUrls(ctx.live.port) : [],
      guidance: input.settings.network === 'internet'
        ? 'Forward game UDP 27015. Do not expose RCON to the internet. Compare router WAN IP to your public IP; a private/CGNAT WAN requires your ISP or a hosting/VPN solution. Reachability from outside is not verified by this local test.'
        : 'Use the IPv4/QR if .local does not resolve. Devices must share the LAN; guest Wi-Fi/client isolation and the Windows firewall can block access.' });
  }));

  app.get('/api/live/info', wrap(async (_req, res) => {
    if (!ctx.live) return res.json({ enabled: false });
    const urls = liveUrls(ctx.live.port);
    const qr = await Promise.all(urls.map((u) => QRCode.toString(u, { type: 'svg', margin: 1, color: { dark: '#e0e5de', light: '#00000000' } })));
    const s = await ctx.settings.load();
    const internet = s.network === 'internet';
    const publicIp = internet && ctx.publicIp ? await ctx.publicIp().catch(() => null) : null;
    // Only here (host panel): the public page says there is a password, never which one.
    const password = activeServerPassword(s);
    const withPassword = (address: string) => `connect ${address}:27015${password ? `; password ${password}` : ''}`;
    res.json({
      enabled: true, port: ctx.live.port, localUrl: `http://127.0.0.1:${ctx.live.port}/`, urls: urls.map((url, i) => ({ url, qr: qr[i] })),
      network: s.network, publicConnect: publicIp ? withPassword(publicIp) : null,
      lanConnect: lanAddresses()[0] ? withPassword(lanAddresses()[0]) : null,
    });
  }));

  // ---------- match history (round backups + demos) ----------
  let archiving: Promise<unknown> = Promise.resolve();
  const syncArchive = () => {
    archiving = archiving.then(async () => syncMatchArchive(await paths())).catch((err: Error) => console.error(`Match archive: ${err.message}`));
    return archiving;
  };
  if (ctx.archiveIntervalMs) setInterval(() => void syncArchive(), ctx.archiveIntervalMs).unref();

  // Matches from the server log: saved at every round end and at game over, so the history does not
  // depend on CS2 writing round backups (it does not during warmup, and sometimes not at all).
  if (ctx.live) {
    const match = ctx.live.match;
    let savedKey = '';
    let lastPhase = match.snapshot().phase;
    let lastMapLoads = match.snapshot().mapLoads;
    let lastLimitsKey = '';
    match.onChange(() => {
      const snap = match.snapshot();
      // A map loaded (server start, changelevel, series): long warmup, no end-of-match vote in a series.
      if (snap.mapLoads !== lastMapLoads) {
        lastMapLoads = snap.mapLoads;
        scheduleMapSetup();
      }
      // Game over: the veto series (if any) records the winner of this map and loads the next one.
      if (snap.phase === 'over' && lastPhase !== 'over' && snap.map && ctx.live?.recordResult?.(snap.map, snap.score)) {
        console.log(`Series: result recorded for ${snap.map} (${snap.score.ct}:${snap.score.t}).`);
        scheduleNextSeriesMap();
      }
      // Each round start (and warmup end) re-reads the round limits: cheap, and catches changes made in-game.
      const limitsKey = `${snap.phase}:${snap.round}`;
      if (snap.phase !== 'idle' && limitsKey !== lastLimitsKey) {
        lastLimitsKey = limitsKey;
        void refreshRoundLimits();
      }
      lastPhase = snap.phase;
      const key = `${snap.startedAt}:${snap.rounds.length}:${snap.phase}`;
      if (key === savedKey || !snap.startedAt || snap.rounds.length === 0) return;
      savedKey = key;
      const stats = match.statsSnapshot();
      archiving = archiving
        .then(async () => {
          const p = await paths();
          await saveLogMatch(p, snap);
          await saveMatchStats(p, stats);
        })
        .catch((err: Error) => console.error(`Match log: ${err.message}`));
    });

    // App restarted while a match was being played: pick it up from its stats file, so it stays one match.
    if (match.snapshot().phase === 'idle') void (async () => {
      const p = await paths();
      if ((await findDedicatedServers(p)).length === 0) return;
      // Still warming up: show it now instead of waiting for the match to start.
      const warmup = process.platform === 'linux' ? await readWarmupMap(p) : null;
      if (warmup) {
        if (match.snapshot().phase === 'idle') match.reset(warmup);
        return;
      }
      const saved = await loadUnfinishedStats(p);
      if (saved) match.offerResume(saved);
    })().catch((err: Error) => console.error(`Match resume: ${err.message}`));

    // Server closed outside the app (console quit, crash): drop the live match once its process is gone.
    if (ctx.liveWatchMs !== 0) {
      setInterval(async () => {
        if (match.snapshot().phase === 'idle') return;
        const running = await findDedicatedServers(await paths()).then((p) => p.length > 0, () => true);
        if (!running) match.reset();
      }, ctx.liveWatchMs ?? 5000).unref();
    }

    // The public page's Stats tab uses the panel's paths; the veto is saved next to the server.
    ctx.live.setHooks?.({
      stats: async (before) => {
        await syncArchive();
        return loadStats(await paths(), before);
      },
      publicDemos: async (before) => listPublicDemos(await paths(), before),
      demoFile: async (name) => findDemo(await paths(), name),
      saveVeto: async (veto) => {
        const file = path.join((await paths()).serverDir, 'lan-host', 'veto.json');
        if (!veto) return void (await fs.rm(file, { force: true }));
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(`${file}.tmp`, JSON.stringify(veto));
        await fs.rename(`${file}.tmp`, file);
      },
      loadVeto: async () => {
        const file = path.join((await paths()).serverDir, 'lan-host', 'veto.json');
        try {
          const v = JSON.parse(await fs.readFile(file, 'utf8')) as SavedVeto;
          return v && v.state && Array.isArray(v.state.series) ? v : null;
        } catch {
          return null;
        }
      },
    });
  }

  /** The series map that comes next (null: no finished veto, or the series is decided). */
  function nextSeriesMap(): { index: number; map: string; names: { ct: string; t: string } | null } | null {
    const veto = ctx.live?.getVeto?.() ?? null;
    if (!veto || veto.status !== 'done') return null;
    const { next } = seriesProgress(veto);
    if (next === null) return null;
    const entry = veto.series[next];
    const names = entry.startsCt === null ? null : { ct: veto.teams[entry.startsCt], t: veto.teams[(1 - entry.startsCt) as TeamIndex] };
    return { index: next, map: entry.map, names };
  }

  /**
   * After a map loads: warmup of WARMUP_SECONDS (the host ends it with "End warmup" when everyone is in),
   * and, while a series is going, no map vote at the end (the app loads the next series map).
   * Our own mp_warmup_start logs another warmup start: the guard ignores it.
   */
  let mapSetupTimer: NodeJS.Timeout | null = null;
  let nextMapTimer: NodeJS.Timeout | null = null;
  /** Match rules of the previous map, to set again once `map` has loaded (changelevel resets them). */
  let carriedRules: { map: string; rules: Record<string, string> } | null = null;
  function cancelMapTimers(): void {
    if (mapSetupTimer) clearTimeout(mapSetupTimer);
    if (nextMapTimer) clearTimeout(nextMapTimer);
    mapSetupTimer = nextMapTimer = null;
    carriedRules = null; // server stopped or restarted: it starts from its cfg files
  }
  let lastMapSetupAt = 0;
  function scheduleMapSetup(): void {
    if (Date.now() - lastMapSetupAt < MAP_SETUP_GUARD_MS) return;
    if (mapSetupTimer) clearTimeout(mapSetupTimer);
    mapSetupTimer = setTimeout(() => {
      mapSetupTimer = null;
      lastMapSetupAt = Date.now();
      void (async () => {
        const password = (await ctx.settings.load()).rconPassword;
        const next = nextSeriesMap();
        if (job.running || matchIsIdle()) return;
        // Server started from Home on the series' next map: the team names were not set by "Load on server".
        const names = next && next.names && next.map === ctx.live?.match.snapshot().map ? `mp_teamname_1 "${next.names.ct}"; mp_teamname_2 "${next.names.t}"; ` : '';
        // mp_logmoney: money changes in the log (scoreboard $). Also on the launch line; set here for servers started before.
        const carried = carriedRules?.map === ctx.live?.match.snapshot().map ? carriedRules : null;
        const cmd = `${names}${matchRulesCommand(carried?.rules ?? {})}mp_logmoney 1; mp_warmuptime ${WARMUP_SECONDS}; mp_warmup_pausetimer 0; mp_warmup_start; mp_endmatch_votenextmap ${next ? 0 : 1}`;
        await sendRcon(cmd, { password, timeoutMs: 3000 });
        if (carried && carriedRules === carried) carriedRules = null;
        await refreshRoundLimits();
      })().catch((err: Error) => console.error(`Map setup: ${err.message}`));
    }, 3000);
  }

  /** Game over on a series map: show the scoreboard for a moment, then load the next map. */
  function scheduleNextSeriesMap(): void {
    if (nextMapTimer) clearTimeout(nextMapTimer);
    const next = nextSeriesMap();
    if (!next) return;
    const vetoId = ctx.live?.getVeto?.()?.id;
    const startedAt = ctx.live?.match.snapshot().startedAt;
    nextMapTimer = setTimeout(() => {
      nextMapTimer = null;
      // Still the same next map (the host may have changed it by hand meanwhile).
      if (job.running || nextSeriesMap()?.index !== next.index || ctx.live?.getVeto?.()?.id !== vetoId || ctx.live?.match.snapshot().phase !== 'over' || ctx.live.match.snapshot().startedAt !== startedAt) return;
      loadMapOnServer(next.map, next.names)
        .then((msg) => console.log(`Series: ${msg}`))
        .catch((err: Error) => console.error(`Series next map: ${err.message}`));
    }, NEXT_MAP_DELAY_MS);
  }
  function matchIsIdle(): boolean { return !ctx.live || ctx.live.match.snapshot().phase === 'idle'; }

  /**
   * Reads mp_maxrounds / mp_overtime_maxrounds from the server, so the round strips, the half-time gap and the
   * series' side math follow a custom match length (e.g. mp_maxrounds 4).
   */
  let roundLimitsBusy = false;
  async function refreshRoundLimits(): Promise<void> {
    if (!ctx.live || roundLimitsBusy || job.running || matchIsIdle()) return;
    roundLimitsBusy = true;
    try {
      const password = (await ctx.settings.load()).rconPassword;
      const out = await sendRcon('mp_maxrounds; mp_overtime_maxrounds', { password, timeoutMs: 3000 });
      ctx.live.match.setRoundLimits(parseRoundLimits(out));
    } catch {
      // Server busy or still loading: next round start tries again.
    } finally {
      roundLimitsBusy = false;
    }
  }

  /** Changes the running server to a map, with the veto's team names on their starting sides. */
  async function loadMapOnServer(map: string, names: { ct: string; t: string } | null): Promise<string> {
    if (!/^[a-z0-9_]{2,64}$/i.test(map)) throw new Error('Invalid map');
    if (job.running) throw new Error('Wait for Setup to finish.');
    if (nextMapTimer) { clearTimeout(nextMapTimer); nextMapTimer = null; }
    await syncArchive();
    const password = (await ctx.settings.load()).rconPassword;
    // Team 1 starts as CT. Names were cleaned by the veto (no quotes or semicolons).
    if (names) await sendRcon(`mp_teamname_1 "${names.ct}"; mp_teamname_2 "${names.t}"`, { password, timeoutMs: 3000 });
    const rules = parseMatchRules(await sendRcon(MATCH_RULE_CVARS.join('; '), { password, timeoutMs: 3000 }).catch(() => ''));
    carriedRules = { map, rules };
    lastMapSetupAt = 0; // the new map always gets its setup, even right after the previous one
    await sendRcon(`changelevel ${map}`, { password, timeoutMs: 5000 });
    return `Changing to ${map}${names ? ` (${names.ct} starts CT)` : ''}.`;
  }

  // ---------- live match page (panel): scoreboard, restore points of this match, veto series ----------
  let liveRecordCache: { key: string; at: number; value: { id: string; map: string; rounds: unknown[]; source: string } | null } | null = null;
  app.get('/api/live/match', wrap(async (_req, res) => {
    const running = (await findDedicatedServers(await paths())).length > 0;
    const snapshot = ctx.live?.match.snapshot() ?? null;
    let record = null;
    if (running && snapshot && snapshot.phase === 'live') {
      // The restore points change once per round: rebuild only then (the page asks every 2 s).
      const key = `${snapshot.startedAt}:${snapshot.rounds.length}`;
      if (!liveRecordCache || liveRecordCache.key !== key || Date.now() - liveRecordCache.at > 30_000) {
        await syncArchive();
        const p = await paths();
        const matches = dropDuplicateLogMatches(await readMatches(p));
        const id = liveMatchId(matches);
        const m = matches.find((x) => x.id === id);
        liveRecordCache = { key, at: Date.now(), value: m ? { id: m.id, map: m.map, rounds: m.rounds, source: m.source ?? 'backup' } : null };
      }
      record = liveRecordCache.value;
    }
    const veto = ctx.live?.getVeto?.() ?? null;
    res.json({
      success: true, running, snapshot, record, teamNames: ctx.live?.teamNames?.() ?? null,
      knife: knife?.state ?? null, knifeSeries: knifeSeriesEntry(),
      readiness: ctx.serverInfo ? await ctx.serverInfo() : null,
      veto: veto && veto.status === 'done' ? { teams: veto.teams, format: veto.format, mode: veto.mode, series: veto.series, progress: seriesProgress(veto) } : null,
    });
  }));

  /** Host fixes a series result: winner 0 / 1, or "clear". */
  app.post('/api/live/series/result', wrap(async (req, res) => {
    const w = req.body?.winner;
    const winner = w === 0 || w === 1 ? w : w === 'clear' ? undefined : null;
    if (winner === null) return res.status(400).json({ success: false, error: 'Winner must be 0, 1 or "clear".' });
    const error = ctx.live?.setResult ? ctx.live.setResult(Number(req.body?.index), winner) : 'No veto.';
    if (!error && ctx.live?.match.snapshot().phase === 'over') scheduleNextSeriesMap();
    res.status(error ? 400 : 200).json(error ? { success: false, error } : { success: true });
  }));

  app.post('/api/live/series/load', wrap(async (req, res) => {
    const veto = ctx.live?.getVeto?.() ?? null;
    const entry = veto?.series[Number(req.body?.index)];
    if (!veto || !entry) return res.status(404).json({ success: false, error: 'Map not found in the series.' });
    const names = entry.startsCt === null ? null : { ct: veto.teams[entry.startsCt], t: veto.teams[(1 - entry.startsCt) as TeamIndex] };
    try {
      res.json({ success: true, message: await loadMapOnServer(entry.map, names) });
    } catch (err) {
      res.status(502).json({ success: false, error: (err as Error).message });
    }
  }));

  // ---------- map veto (Veto tab): the host bans/picks for both teams; friends watch on their page ----------
  const vetoHost = () => ctx.live?.vetoHost;
  app.get('/api/host/veto', (_req, res) => {
    const host = vetoHost();
    if (!host) return res.status(503).json({ success: false, error: 'The friends page is off, so there is no veto.' });
    res.set('Cache-Control', 'no-store').json({ success: true, veto: host.view(), running: !matchIsIdle() });
  });
  app.post('/api/host/veto', (req, res) => {
    const host = vetoHost();
    if (!host) return res.status(503).json({ success: false, error: 'The friends page is off, so there is no veto.' });
    const error = host.create(req.body);
    if (error) return res.status(400).json({ success: false, error });
    if (nextMapTimer) { clearTimeout(nextMapTimer); nextMapTimer = null; }
    res.json({ success: true, veto: host.view() });
  });
  app.post('/api/host/veto/action', (req, res) => {
    const host = vetoHost();
    if (!host) return res.status(503).json({ success: false, error: 'The friends page is off, so there is no veto.' });
    const error = host.act(req.body);
    if (error) return res.status(400).json({ success: false, error });
    res.json({ success: true, veto: host.view() });
  });
  app.delete('/api/host/veto', (_req, res) => {
    const host = vetoHost();
    if (!host) return res.status(503).json({ success: false, error: 'The friends page is off, so there is no veto.' });
    host.clear();
    if (nextMapTimer) { clearTimeout(nextMapTimer); nextMapTimer = null; }
    res.json({ success: true, veto: null });
  });

  // ---------- knife round (host only: the panel answers on this PC alone; the public page just shows it) ----------
  const knife = ctx.live ? new KnifeController({
    rcon: async (command) => sendRcon(command, { password: (await ctx.settings.load()).rconPassword, timeoutMs: 4000 }),
    match: ctx.live.match,
    onState: (s) => ctx.live?.setKnife?.(s),
  }) : null;

  /** The series map being played, when it is a knife map whose sides are not decided yet. */
  function knifeSeriesEntry(): { index: number; teams: [string, string] } | null {
    const veto = ctx.live?.getVeto?.() ?? null;
    const map = ctx.live?.match.snapshot().map;
    if (!veto || veto.status !== 'done' || !map) return null;
    const index = veto.series.findIndex((m) => m.map === map && !m.result && m.startsCt === null);
    return index < 0 ? null : { index, teams: veto.teams };
  }

  /** The knife round's own match records (1-2 rounds, before the real start) would clutter Matches and Stats. */
  function dropKnifeRecords(w: { map: string | null; from: number; to: number; matchStartedAt: number | null }): void {
    if (!w.map) return;
    const run = async () => {
      await syncArchive();
      await archiving;
      const p = await paths();
      const all = await readMatches(p);
      for (const m of all) {
        if (m.map !== w.map || m.startedAt < w.from - 5000 || m.startedAt > w.to || m.rounds.length > 2) continue;
        await deleteStatsFor(p, m, all);
        await deleteMatch(p, m.id);
      }
      if (w.matchStartedAt) await fs.rm(path.join(statsDir(p), `${makeMatchId(w.matchStartedAt, w.map!)}.json`), { force: true });
    };
    // Now, and again once the archive has copied any backup the knife round left behind.
    for (const ms of [500, 30_000, 90_000]) setTimeout(() => void run().catch((err: Error) => console.error(`Knife cleanup: ${err.message}`)), ms).unref();
  }

  app.post('/api/live/knife/start', wrap(async (_req, res) => {
    if (!knife) return res.status(503).json({ success: false, error: 'Live match tracking is off.' });
    if (job.running) return res.status(409).json({ success: false, error: 'Wait for Setup to finish.' });
    try {
      await knife.start();
      res.json({ success: true, message: 'Knife round starting: knives only, the winners pick their side here.' });
    } catch (err) {
      res.status(409).json({ success: false, error: (err as Error).message });
    }
  }));

  app.post('/api/live/knife/choose', wrap(async (req, res) => {
    if (!knife?.state || knife.state.phase !== 'choose' || !knife.state.winner) return res.status(409).json({ success: false, error: 'No knife round is waiting for a choice.' });
    const choice = req.body?.choice as KnifeChoice;
    if (choice !== 'stay' && choice !== 'switch') return res.status(400).json({ success: false, error: 'Choose stay or switch.' });
    // In a series the host also says which team won, so the app knows who starts CT.
    const series = knifeSeriesEntry();
    const team = req.body?.team;
    if (series && team !== 0 && team !== 1) return res.status(400).json({ success: false, error: 'Which team won the knife round?' });
    const onCt = (choice === 'stay') === (knife.state.winner === 'CT');
    const startsCt = series ? ((onCt ? team : 1 - team) as TeamIndex) : null;
    const names = series && startsCt !== null ? { ct: series.teams[startsCt], t: series.teams[(1 - startsCt) as TeamIndex] } : null;
    const map = knife.state.map;
    try {
      const done = await knife.choose(choice, names);
      if (series && startsCt !== null && map) ctx.live?.setKnifeStart?.(map, startsCt);
      dropKnifeRecords(done);
      res.json({ success: true, message: names ? `${names.ct} starts CT, ${names.t} starts T. Match restarting.` : `Winners ${choice === 'stay' ? 'stay' : 'switch'}. Match restarting.` });
    } catch (err) {
      res.status(502).json({ success: false, error: (err as Error).message });
    }
  }));

  app.post('/api/live/knife/cancel', wrap(async (_req, res) => {
    try {
      const done = await knife?.cancel();
      if (done) dropKnifeRecords(done);
      res.json({ success: true, message: 'Knife round cancelled: back to warmup.' });
    } catch (err) {
      res.status(502).json({ success: false, error: (err as Error).message });
    }
  }));

  /** Deletes demo files by name (validated by findDemo). Returns the names that failed, e.g. still recording. */
  const deleteDemoFiles = async (p: Awaited<ReturnType<typeof paths>>, names: string[]): Promise<string[]> => {
    const failed: string[] = [];
    for (const name of names) {
      const file = await findDemo(p, name);
      if (file) await fs.unlink(file).catch(() => failed.push(name));
    }
    return failed;
  };

  /** Id of the history entry for the match being played right now (shown as LIVE). */
  const liveMatchId = (matches: { id: string; map: string; startedAt: number; lastAt: number; rounds: unknown[] }[]): string | null => {
    const snap = ctx.live?.match.snapshot();
    if (!snap || snap.phase !== 'live' || !snap.startedAt || !snap.map) return null;
    const slack = 5 * 60 * 1000;
    const same = matches.filter((m) => m.map === snap.map && m.lastAt >= snap.startedAt! - slack);
    return (same.find((m) => m.rounds.length > 0) ?? same[0])?.id ?? null;
  };

  app.get('/api/matches', wrap(async (_req, res) => {
    await syncArchive();
    const history = await listMatchHistory(await paths());
    const snap = ctx.live?.match.snapshot();
    res.json({
      success: true, ...history, liveId: liveMatchId(history.matches),
      // Live match before its first round ends (nothing saved yet).
      live: snap && snap.phase === 'live' && snap.map ? { map: snap.map, round: snap.round, score: snap.score } : null,
    });
  }));

  app.get('/download/backup/:id/:round', wrap(async (req, res) => {
    const id = String(req.params.id);
    const round = Number(req.params.round);
    const file = await archivedRoundPath(await paths(), id, round);
    if (!file) return res.status(404).send('Backup not found');
    res.download(file, `${id}_round${String(round).padStart(2, '0')}.txt`);
  }));

  /** Loads an archived round on the running server (it must be on the same map). */
  app.post('/api/matches/:id/restore', wrap(async (req, res) => {
    const id = String(req.params.id);
    const round = Number(req.body?.round);
    if (!isMatchId(id)) return res.status(400).json({ success: false, error: 'Invalid match' });
    const password = (await ctx.settings.load()).rconPassword;
    let currentMap: string | null = null;
    try {
      currentMap = parseStatusMap(await sendRcon('status', { password, timeoutMs: 2500 }));
    } catch {
      return res.status(409).json({ success: false, error: 'Start the server first (on the same map as the match).' });
    }
    const p = await paths();
    const archive = (await readMatches(p)).find((m) => m.id === id);
    if (!currentMap || (archive && currentMap !== archive.map)) return res.status(409).json({ success: false, error: 'Change the server to the archived match map first.' });
    const staged = await stageRestore(p, id, round);
    if (!staged) return res.status(404).json({ success: false, error: 'Backup not found' });
    if (currentMap && currentMap !== staged.map) {
      return res.status(409).json({ success: false, error: `The server is on ${currentMap} but this match was on ${staged.map}. Change the map first (Controls > Console: changelevel ${staged.map}).` });
    }
    const response = await sendRcon(`mp_backup_restore_load_file ${RESTORE_FILE}`, { password });
    const backup = parseBackup(await fs.readFile(path.join(p.csgoDir, RESTORE_FILE), 'utf8'));
    if (backup) ctx.live?.match.restoreTo(backup.score.team1 + backup.score.team2);
    res.json({ success: true, message: `Round ${round} restored. Players keep their score and money from that round.`, response });
  }));

  app.get('/api/demos', wrap(async (_req, res) => {
    const demos = await listDemos(await paths(), 10);
    res.json(demos.map((d) => ({ name: d.name, date: new Date(d.mtime).toLocaleString(), sizeMb: +(d.size / 1048576).toFixed(1) })));
  }));

  /** Shows a match on the public page (Matches tab, Stats match picker) or hides it again. */
  app.post('/api/matches/:id/public', wrap(async (req, res) => {
    const id = String(req.params.id);
    const isPublic = req.body?.public;
    if (!isMatchId(id) || typeof isPublic !== 'boolean') return res.status(400).json({ success: false, error: 'Invalid match' });
    const p = await paths();
    const record = dropDuplicateLogMatches(await readMatches(p)).find((m) => m.id === id);
    if (!record) return res.status(404).json({ success: false, error: 'Match not found' });
    await setMatchPublic(p, record, isPublic);
    ctx.live?.refreshStats?.();
    res.json({ success: true, message: isPublic ? 'Match shown on the public page.' : 'Match hidden from the public page.' });
  }));

  /** Deletes a match from the history; with demos: true also its demo files. */
  app.delete('/api/matches/:id', wrap(async (req, res) => {
    const id = String(req.params.id);
    if (!isMatchId(id)) return res.status(400).json({ success: false, error: 'Invalid match' });
    const p = await paths();
    await archiving;
    const all = linkMatchStats(await readMatches(p));
    const record = all.find((m) => m.id === id);
    // The log record of the same match goes with it (deleteMatch): it does not keep the stats alive.
    if (record) await deleteStatsFor(p, record, all.filter((m) => m.id !== record.statsId));
    const demos = req.body?.demos === true ? ((await listMatchHistory(p)).matches.find((m) => m.id === id)?.demos ?? []) : [];
    if (!(await deleteMatch(p, id))) return res.status(404).json({ success: false, error: 'Match not found' });
    ctx.live?.refreshStats?.();
    const failed = await deleteDemoFiles(p, demos.map((d) => d.name));
    res.json({
      success: failed.length === 0,
      message: failed.length ? `Match deleted, but ${failed.join(', ')} could not be removed (still recording?).` : `Match deleted${demos.length ? ` with ${demos.length} demo(s)` : ''}.`,
    });
  }));

  app.delete('/api/demos/:name', wrap(async (req, res) => {
    const p = await paths();
    const name = String(req.params.name);
    if (!(await findDemo(p, name))) return res.status(404).json({ success: false, error: 'Demo not found' });
    const failed = await deleteDemoFiles(p, [name]);
    if (!failed.length) await setDemoValid(p, name, false);
    ctx.live?.refreshStats?.();
    res.json(failed.length ? { success: false, error: 'The demo could not be removed (the server may still be recording it).' } : { success: true, message: 'Demo deleted.' });
  }));

  app.post('/api/demos/:name/valid', wrap(async (req, res) => {
    const p = await paths();
    const name = String(req.params.name);
    if (!(await findDemo(p, name))) return res.status(404).json({ success: false, error: 'Demo not found' });
    const valid = req.body?.valid !== false;
    await setDemoValid(p, name, valid);
    res.json({ success: true, message: valid ? 'Demo marked as a match.' : 'Demo back to the demo list.' });
  }));

  app.get('/download/demo/:name', wrap(async (req, res) => {
    const file = await findDemo(await paths(), String(req.params.name));
    if (!file) return res.status(404).send('Demo not found');
    res.download(file);
  }));

  return app;
}
