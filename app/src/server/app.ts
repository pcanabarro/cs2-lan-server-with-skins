import express, { type NextFunction, type Request, type Response } from 'express';
import QRCode from 'qrcode';
import type { MatchState } from '../core/live/match.js';
import { findDemo, listDemos } from '../core/demos.js';
import { applyAutoFixes, applyFix, runDoctor, type CheckResult } from '../core/doctor.js';
import { GAME_MODES, launchServer, type GameMode, type NetworkMode } from '../core/launcher.js';
import { loadManifest, type LoadedManifest } from '../core/manifest.js';
import { serverPaths } from '../core/paths.js';
import { isSkinsPluginActive, readInstallMarker } from '../core/plugins.js';
import { findDedicatedServers, isFaceitRunning, stopDedicatedServers } from '../core/processes.js';
import { parseStatusPlayers, RconCommandError, sendRcon } from '../core/rcon.js';
import { runSetup } from '../core/setup.js';
import type { Settings, SettingsStore } from '../core/settings.js';
import { readInstalledCs2, type SteamcmdProgress } from '../core/steamcmd.js';
import { liveUrls } from './live.js';

export interface AppContext {
  settings: SettingsStore;
  bundledManifestPath: string;
  cfgTemplatesDir: string;
  uiDir: string;
  /** Live scoreboard server (separate port, LAN-visible). */
  live?: { port: number; match: MatchState };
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

export function createApp(ctx: AppContext) {
  const app = express();
  const job: SetupJob = { running: false, step: 0, total: 0, title: '', logs: [], progress: null, error: null, startedAt: null, finishedAt: null, startAfter: null };
  let manifestCache: LoadedManifest | null = null;

  const paths = async () => serverPaths((await ctx.settings.load()).serverDir);
  const getManifest = async (refresh = false) => {
    if (!manifestCache || refresh) manifestCache = await loadManifest({ bundledPath: ctx.bundledManifestPath });
    return manifestCache;
  };

  // Only answer requests addressed to localhost: blocks DNS-rebinding pages
  // from driving RCON / setup through the user's browser.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (host === 'localhost' || host === '127.0.0.1') return next();
    res.status(403).json({ success: false, error: 'Forbidden host' });
  });
  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(ctx.uiDir));

  const wrap =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response) =>
      fn(req, res).catch((err: Error) => res.status(500).json({ success: false, error: err.message }));

  app.get('/api/status', wrap(async (_req, res) => {
    const p = await paths();
    const [servers, faceit, cs2, plugins, skinsActive] = await Promise.all([
      findDedicatedServers(), isFaceitRunning(), readInstalledCs2(p), readInstallMarker(p), isSkinsPluginActive(p),
    ]);
    res.json({ running: servers.length > 0, faceit, cs2, plugins, skinsActive, setupRunning: job.running });
  }));

  app.get('/api/settings', wrap(async (_req, res) => {
    res.json({ settings: await ctx.settings.toPublic(), gameModes: GAME_MODES });
  }));

  app.put('/api/settings', wrap(async (req, res) => {
    const b = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (typeof b.hostname === 'string' && b.hostname.trim()) patch.hostname = b.hostname.trim().slice(0, 64);
    if (typeof b.skinsEnabled === 'boolean') patch.skinsEnabled = b.skinsEnabled;
    if (typeof b.pluginsEnabled === 'boolean') patch.pluginsEnabled = b.pluginsEnabled;
    if (b.network === 'lan' || b.network === 'internet') patch.network = b.network;
    if (typeof b.mode === 'string' && b.mode in GAME_MODES) patch.mode = b.mode;
    if (typeof b.map === 'string') patch.map = b.map;
    if (typeof b.serverDir === 'string' && /^[a-z]:\\/i.test(b.serverDir)) patch.serverDir = b.serverDir;
    await ctx.settings.update(patch);
    if (b.gslt !== undefined) await ctx.settings.setGslt(typeof b.gslt === 'string' ? b.gslt : null);
    res.json({ success: true, settings: await ctx.settings.toPublic() });
  }));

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
    updateSettings: (patch: Partial<Settings>) => ctx.settings.update(patch),
  });

  /** Runs Setup in the background; the UI polls GET /api/setup. */
  const startSetupJob = async (updateCs2: boolean, startAfter: StartRequest | null = null) => {
    const settings = await ctx.settings.load();
    const { manifest, source } = await getManifest(true);
    Object.assign(job, { running: true, step: 0, total: 8, title: 'Starting', logs: [], progress: null, error: null, startedAt: new Date().toISOString(), finishedAt: null, startAfter });
    log(`Plugin versions from ${source} manifest (verified ${manifest.verifiedAt}).`);
    runSetup(
      { paths: serverPaths(settings.serverDir), manifest, cfgTemplatesDir: ctx.cfgTemplatesDir },
      { updateCs2, skinsEnabled: settings.skinsEnabled, pluginsEnabled: settings.pluginsEnabled },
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
    if ((await findDedicatedServers()).length > 0) return { success: false, message: 'Server is already running.' };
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
    await launchServer(input.paths, {
      ...req, hostname: s.hostname, rconPassword: s.rconPassword, gslt, skinsEnabled: skins,
      maxPlayers: req.mode === 'deathmatch' ? 16 : undefined,
      logUrl: ctx.live ? `http://127.0.0.1:${ctx.live.port}/log/${s.liveToken}` : undefined,
    });
    ctx.live?.match.reset(req.map);
    const warnings = [...fixed.map((f) => `Fixed: ${f}`), ...checks.filter((c) => c.status === 'warn').map((c) => `${c.title}: ${c.message}`)];
    return {
      success: true,
      message: `Server starting on ${req.map} (${GAME_MODES[req.mode].label}, ${req.network === 'lan' ? 'LAN' : 'Internet'}${s.pluginsEnabled ? '' : ', no plugins'}).`,
      warnings,
      checks,
    };
  };

  app.post('/api/setup', wrap(async (req, res) => {
    if (job.running) return res.json({ success: false, message: 'Setup is already running.' });
    await startSetupJob(req.body?.updateCs2 !== false);
    res.json({ success: true, message: 'Setup started.' });
  }));

  app.get('/api/doctor', wrap(async (_req, res) => {
    res.json({ checks: await runDoctor(await doctorInput()), setupRunning: job.running });
  }));

  /** "Verificar e corrigir": safe fixes now, Setup when the server or plugins are outdated. */
  app.post('/api/doctor/fix-all', wrap(async (_req, res) => {
    if (job.running) return res.json({ success: false, message: 'Setup is already running.' });
    const input = await doctorInput();
    const before = await runDoctor(input);
    const messages = await applyAutoFixes(before, fixContext(input.settings));
    const needsCs2 = before.some((c) => c.status !== 'ok' && c.fix?.kind === 'setup-cs2');
    const needsPlugins = before.some((c) => c.status !== 'ok' && c.fix?.kind === 'setup');
    if (needsCs2 || needsPlugins) {
      if ((await findDedicatedServers()).length > 0) {
        messages.push('Setup is needed but the server is running: stop it and click again.');
      } else {
        await startSetupJob(needsCs2);
        messages.push(needsCs2 ? 'Setup started (CS2 update + plugins).' : 'Setup started (plugins).');
      }
    }
    const manual = before.filter((c) => c.status !== 'ok' && c.status !== 'skip' && (!c.fix || c.fix.kind === 'elevated' || c.fix.kind === 'setting'));
    res.json({ success: true, messages, manual: manual.map((c) => c.id), checks: await runDoctor(await doctorInput()) });
  }));

  app.post('/api/doctor/fix', wrap(async (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const input = await doctorInput();
    const check = (await runDoctor(input)).find((c) => c.id === id);
    if (!check?.fix) return res.json({ success: false, message: 'Nothing to fix.' });
    if (check.fix.kind === 'setup' || check.fix.kind === 'setup-cs2') {
      if (job.running) return res.json({ success: false, message: 'Setup is already running.' });
      if ((await findDedicatedServers()).length > 0) return res.json({ success: false, message: 'Stop the server first.' });
      await startSetupJob(check.fix.kind === 'setup-cs2');
      return res.json({ success: true, message: 'Setup started.', setupStarted: true });
    }
    const message = await applyFix(id, fixContext(input.settings));
    res.json({ success: true, message, checks: await runDoctor(await doctorInput()) });
  }));

  app.get('/api/setup', (_req, res) => res.json(job));

  app.post('/api/start', wrap(async (req, res) => {
    if (job.running) return res.json({ success: false, message: 'Wait for Setup to finish.' });
    const s = await ctx.settings.load();
    const map = typeof req.body?.map === 'string' && /^[a-z0-9_]{2,64}$/i.test(req.body.map) ? req.body.map : s.map;
    const mode = (typeof req.body?.mode === 'string' && req.body.mode in GAME_MODES ? req.body.mode : s.mode) as GameMode;
    const network = (req.body?.network === 'internet' || req.body?.network === 'lan' ? req.body.network : s.network) as NetworkMode;
    res.json(await startServer({ map, mode, network }, true));
  }));

  app.post('/api/stop', wrap(async (_req, res) => {
    const n = await stopDedicatedServers();
    res.json(n > 0 ? { success: true, message: 'Server stopped.' } : { success: false, message: 'Server is not running.' });
  }));

  app.post('/api/rcon', wrap(async (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    if (!command) return res.status(400).json({ success: false, error: 'No command provided' });
    try {
      const response = await sendRcon(command, { password: (await ctx.settings.load()).rconPassword });
      res.json({ success: true, response });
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

  app.get('/api/live/info', wrap(async (_req, res) => {
    if (!ctx.live) return res.json({ enabled: false });
    const urls = liveUrls(ctx.live.port);
    const qr = await Promise.all(urls.map((u) => QRCode.toString(u, { type: 'svg', margin: 1, color: { dark: '#e0e5de', light: '#00000000' } })));
    res.json({ enabled: true, port: ctx.live.port, localUrl: `http://127.0.0.1:${ctx.live.port}/live`, urls: urls.map((url, i) => ({ url, qr: qr[i] })) });
  }));

  app.get('/api/demos', wrap(async (_req, res) => {
    const demos = await listDemos(await paths(), 10);
    res.json(demos.map((d) => ({ name: d.name, date: new Date(d.mtime).toLocaleString(), sizeMb: +(d.size / 1048576).toFixed(1) })));
  }));

  app.get('/download/demo/:name', wrap(async (req, res) => {
    const file = await findDemo(await paths(), String(req.params.name));
    if (!file) return res.status(404).send('Demo not found');
    res.download(file);
  }));

  return app;
}
