#!/usr/bin/env node
/**
 * cs2lan: control PixelLan Host from a terminal (e.g. over SSH). It talks to the panel API on
 * 127.0.0.1:3000 (the same one the GUI uses) and runs the headless app as a systemd user service
 * ("cs2lan install"), or as a detached process when no service is installed.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { CONFIG_KEYS, formatDuration, isSecretKey, newLogLines, parseArgs, renderUnit, settingPatch, type ParsedArgs } from './args.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..'); // app/
const repoRoot = path.resolve(appRoot, '..');
const PORT = Number(process.env.CS2_LAN_HOST_PORT || process.env.PORT || 3000);
const API = `http://127.0.0.1:${PORT}`;
const UNIT = 'cs2-lan-host';
const unitFile = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd', 'user', `${UNIT}.service`);
const stateDir = path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'cs2-lan-host');
const pidFile = path.join(stateDir, 'panel.pid');
const panelLog = path.join(stateDir, 'panel.log');

const tty = process.stdout.isTTY;
const c = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = c('1'), dim = c('2'), red = c('31'), green = c('32'), yellow = c('33'), cyan = c('36');

class CliError extends Error {}
const fail = (msg: string): never => { throw new CliError(msg); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- API

class AppDown extends CliError {}

async function api<T = any>(method: string, route: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API + route, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AppDown(`The app is not running on port ${PORT}. Start it with: cs2lan app start`);
  }
  const text = await res.text();
  let data: any;
  try { data = JSON.parse(text); } catch { data = { success: false, error: text.slice(0, 200) }; }
  if (!res.ok && res.status !== 409 && res.status !== 400) fail(data?.error ?? `HTTP ${res.status}`);
  return data as T;
}

async function appUp(): Promise<boolean> {
  try { await fetch(`${API}/api/settings`, { signal: AbortSignal.timeout(2000) }); return true; } catch { return false; }
}

/** Prints the panel's { success, message | error } answer; false when it failed. */
function report(r: { success?: boolean; message?: string; error?: string; warnings?: string[] }, okText = 'Done.'): boolean {
  const ok = r.success !== false;
  const text = r.message ?? r.error ?? okText;
  console.log(ok ? green(text) : red(text));
  for (const w of r.warnings ?? []) console.log(yellow(`  ! ${w}`));
  if (!ok) process.exitCode = 1;
  return ok;
}

// ---------------------------------------------------------------- the app (panel) itself

const hasUnit = () => fs.existsSync(unitFile);
const systemctl = (...args: string[]) => spawnSync('systemctl', ['--user', ...args], { stdio: 'inherit' }).status === 0;

function detachedPid(): number | null {
  try {
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    if (!pid) return null;
    const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    return cmd.includes('standalone.js') ? pid : null;
  } catch { return null; }
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return true;
    await sleep(500);
  }
  return false;
}

async function appStart(): Promise<void> {
  if (await appUp()) { console.log(green(`App already running (panel on 127.0.0.1:${PORT}).`)); return; }
  if (!fs.existsSync(path.join(appRoot, 'dist', 'server', 'standalone.js'))) fail('App not built: run "npm run build" in app/.');
  if (hasUnit()) {
    if (!systemctl('start', UNIT)) fail('systemctl --user start failed (see: cs2lan app logs).');
  } else {
    fs.mkdirSync(stateDir, { recursive: true });
    const out = fs.openSync(panelLog, 'a');
    const child = spawn(process.execPath, ['dist/server/standalone.js'], {
      cwd: appRoot, detached: true, stdio: ['ignore', out, out], env: { ...process.env, PORT: String(PORT) },
    });
    child.unref();
    fs.writeFileSync(pidFile, String(child.pid));
    console.log(dim(`No systemd service installed ("cs2lan install" adds one); started in the background, log: ${panelLog}`));
  }
  process.stdout.write('Waiting for the panel...');
  if (!(await waitFor(appUp, 30_000))) { console.log(''); fail('The app did not answer in 30 s. See: cs2lan app logs'); }
  console.log(green(' up.'));
}

async function appStop(serverStopped = false): Promise<void> {
  if (hasUnit() && spawnSync('systemctl', ['--user', 'is-active', '--quiet', UNIT]).status === 0) {
    systemctl('stop', UNIT);
  } else {
    const pid = detachedPid();
    if (pid) process.kill(pid, 'SIGTERM');
    else if (await appUp()) fail(`Something else runs the panel on port ${PORT} (the desktop app?). Close it there.`);
    else { console.log('App is not running.'); return; }
  }
  await waitFor(async () => !(await appUp()), 10_000);
  console.log(green('App stopped.') + (serverStopped ? '' : dim(' A running CS2 server keeps running: "cs2lan stop" stops it.')));
}

function appLogs(a: ParsedArgs): void {
  const follow = Boolean(a.flags.f || a.flags.follow);
  const lines = String(a.flags.n ?? a.flags.lines ?? 100);
  if (hasUnit()) {
    spawnSync('journalctl', ['--user', '-u', UNIT, '-n', lines, '--no-pager', ...(follow ? ['-f'] : [])], { stdio: 'inherit' });
  } else if (fs.existsSync(panelLog)) {
    spawnSync('tail', ['-n', lines, ...(follow ? ['-F'] : []), panelLog], { stdio: 'inherit' });
  } else console.log('No app log yet.');
}

async function appCommand(a: ParsedArgs): Promise<void> {
  const sub = a.positional[1] ?? 'status';
  switch (sub) {
    case 'start': return appStart();
    case 'stop': return appStop();
    case 'restart': await appStop(); return appStart();
    case 'logs': return appLogs(a);
    case 'status': {
      const up = await appUp();
      console.log(`App: ${up ? green('running') : red('stopped')} ${dim(`(panel 127.0.0.1:${PORT})`)}`);
      if (hasUnit()) {
        const enabled = spawnSync('systemctl', ['--user', 'is-enabled', UNIT], { encoding: 'utf8' }).stdout.trim();
        console.log(`Service: ${UNIT} (${enabled === 'enabled' ? 'starts on boot' : 'not on boot'})`);
      } else console.log(dim('Service: not installed (cs2lan install)'));
      return;
    }
    case 'enable': case 'disable':
      if (!hasUnit()) fail('Install the service first: cs2lan install');
      if (systemctl(sub, UNIT)) console.log(green(sub === 'enable' ? 'The app starts on boot.' : 'The app no longer starts on boot.'));
      return;
    default: fail(`Unknown: app ${sub}. Use start, stop, restart, status, logs, enable, disable.`);
  }
}

async function install(a: ParsedArgs): Promise<void> {
  if (process.platform !== 'linux') fail('install is for Linux (systemd).');
  fs.mkdirSync(path.dirname(unitFile), { recursive: true });
  // The node on PATH (e.g. linuxbrew's bin/node link) survives upgrades; execPath may be a versioned folder.
  const onPath = spawnSync('sh', ['-c', 'command -v node'], { encoding: 'utf8' }).stdout?.trim();
  fs.writeFileSync(unitFile, renderUnit(appRoot, onPath && path.isAbsolute(onPath) ? onPath : process.execPath, PORT));
  console.log(`Service written: ${unitFile}`);
  const bin = path.join(os.homedir(), '.local', 'bin', 'cs2lan');
  const target = path.join(repoRoot, 'scripts', 'linux', 'cs2lan');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  try { fs.unlinkSync(bin); } catch { /* not there */ }
  fs.symlinkSync(target, bin);
  console.log(`Command linked: ${bin} -> ${target}`);
  systemctl('daemon-reload');
  if (!a.flags['no-enable']) systemctl('enable', UNIT);
  const linger = spawnSync('loginctl', ['show-user', os.userInfo().username, '-p', 'Linger'], { encoding: 'utf8' }).stdout ?? '';
  if (!linger.includes('Linger=yes')) console.log(yellow(`To keep the app running after you log out of SSH: sudo loginctl enable-linger ${os.userInfo().username}`));
  if (!(process.env.PATH ?? '').split(':').includes(path.dirname(bin))) console.log(yellow(`${path.dirname(bin)} is not in PATH: add it to ~/.profile.`));
  console.log(green('Installed.') + ' Now: cs2lan app start');
}

// ---------------------------------------------------------------- the CS2 server

async function status(): Promise<void> {
  if (!(await appUp())) {
    console.log(`App:    ${red('stopped')}  ${dim('(cs2lan app start)')}`);
    return;
  }
  const [st, { settings: s }, live, info] = await Promise.all([
    api('GET', '/api/status'), api('GET', '/api/settings'), api('GET', '/api/live/match'), api('GET', '/api/live/info'),
  ]);
  const r = st.readiness;
  const state = st.setupRunning ? 'updating' : r?.state ?? (st.running ? 'starting' : 'offline');
  const color = state === 'offline' ? red : ['ready', 'warmup', 'live', 'over'].includes(state) ? green : yellow;
  console.log(`App:     ${green('running')}  ${dim(`panel 127.0.0.1:${PORT}`)}`);
  console.log(`Server:  ${color(state.toUpperCase())}${r?.online ? `  ${r.map ?? '?'} · ${r.mode} · ${r.players} players${r.bots ? ` + ${r.bots} bots` : ''}` : ''}`);
  if (r?.names?.length) console.log(`         ${dim(r.names.join(', '))}`);
  const snap = live.snapshot;
  if (snap && (snap.phase === 'live' || snap.phase === 'over')) {
    const names = live.teamNames;
    console.log(`Match:   ${names?.ct ?? 'CT'} ${bold(`${snap.score.ct} : ${snap.score.t}`)} ${names?.t ?? 'T'}  ${dim(`round ${snap.round} · ${snap.phase}`)}`);
  }
  if (live.knife) console.log(`Knife:   ${live.knife.phase}${live.knife.winner ? ` (won by ${live.knife.winner}: cs2lan knife stay|switch)` : ''}`);
  console.log(`Config:  ${s.hostname} · ${s.map} · ${s.mode} · ${s.network}${s.pluginsEnabled ? (s.skinsEnabled ? ' · skins' : ' · no skins') : ' · no plugins'}`);
  console.log(`Install: CS2 ${st.cs2?.installed ? `${st.cs2.patchVersion ?? 'installed'}` : red('not installed (cs2lan setup)')} · plugins ${st.plugins ? 'installed' : red('missing')}  ${dim(s.serverDir)}`);
  if (info.enabled) {
    console.log(`Friends: ${info.urls.map((u: { url: string }) => u.url).join('  ')}`);
    const connect = info.publicConnect ?? info.lanConnect;
    if (connect) console.log(`Join:    ${cyan(connect)}${info.publicConnect && info.lanConnect ? dim(`  (LAN: ${info.lanConnect})`) : ''}`);
  }
}

async function followSetup(): Promise<boolean> {
  let last: string | null = null, printed = 0, progressShown = false;
  for (;;) {
    const job = await api('GET', '/api/setup');
    const lines = newLogLines(job.logs, last, printed);
    if (lines.length) {
      if (progressShown && tty) process.stdout.write('\r\x1b[K');
      progressShown = false;
      lines.forEach((l) => console.log(l.includes('ERROR') ? red(l) : l));
      last = job.logs[job.logs.length - 1] ?? last;
      printed = job.logs.length;
    }
    if (job.progress && tty && job.running) {
      process.stdout.write(`\r\x1b[K  ${job.progress.state} ${job.progress.percent.toFixed(1)}%`);
      progressShown = true;
    }
    if (!job.running) {
      if (progressShown && tty) process.stdout.write('\r\x1b[K');
      if (job.error) { console.log(red(`Setup failed: ${job.error}`)); process.exitCode = 1; return false; }
      if (job.startedAt && job.finishedAt) console.log(green(`Setup finished in ${formatDuration(Date.parse(job.finishedAt) - Date.parse(job.startedAt))}.`));
      return true;
    }
    await sleep(1000);
  }
}

/** Waits until players can join (or the server died). */
async function waitReady(timeoutMs = 180_000): Promise<void> {
  const start = Date.now();
  let shown = '';
  while (Date.now() - start < timeoutMs) {
    const st = await api('GET', '/api/status');
    const state: string = st.readiness?.state ?? (st.running ? 'starting' : 'offline');
    if (state !== shown && tty) { process.stdout.write(`\r\x1b[K${dim(`Server: ${state}...`)}`); shown = state; }
    if (['ready', 'warmup', 'live'].includes(state)) {
      if (tty) process.stdout.write('\r\x1b[K');
      console.log(green(`Server ready (${state}).`));
      return;
    }
    if (state === 'offline' && Date.now() - start > 15_000) {
      if (tty) process.stdout.write('\r\x1b[K');
      fail('The server stopped while starting. See: cs2lan logs');
    }
    await sleep(2000);
  }
  if (tty) process.stdout.write('\r\x1b[K');
  console.log(yellow('Still loading; check with: cs2lan status'));
}

async function start(a: ParsedArgs): Promise<void> {
  const body: Record<string, string> = {};
  const map = a.positional[1] ?? a.flags.map;
  if (typeof map === 'string') body.map = map;
  if (typeof a.flags.mode === 'string') body.mode = a.flags.mode;
  if (typeof a.flags.network === 'string') body.network = a.flags.network;
  if (a.flags.lan) body.network = 'lan';
  if (a.flags.internet) body.network = 'internet';
  console.log(dim('Checking the install (doctor) and starting...'));
  const r = await api('POST', '/api/start', body);
  if (!report(r)) {
    for (const ch of (r.checks ?? []).filter((x: any) => x.status === 'error')) console.log(red(`  x ${ch.title}: ${ch.message}`));
    return;
  }
  if (a.flags['no-wait']) return;
  if (r.setupStarted && !(await followSetup())) return;
  await waitReady();
}

async function stop(): Promise<void> {
  report(await api('POST', '/api/stop'));
}

async function setup(a: ParsedArgs): Promise<void> {
  const sub = a.positional[1];
  if (sub === 'log' || sub === 'status') {
    const job = await api('GET', '/api/setup');
    job.logs.forEach((l: string) => console.log(l));
    console.log(job.running ? yellow(`Running: [${job.step}/${job.total}] ${job.title}`) : job.error ? red(`Last setup failed: ${job.error}`) : dim('No setup running.'));
    if (job.running && sub === 'log') await followSetup();
    return;
  }
  const r = await api('POST', '/api/setup', { updateCs2: !a.flags['no-cs2-update'] });
  if (!report(r)) return;
  if (!a.flags['no-wait']) await followSetup();
}

function printChecks(checks: any[]): void {
  const icon: Record<string, string> = { ok: green('ok  '), warn: yellow('warn'), error: red('FAIL'), skip: dim('skip') };
  for (const ch of checks) {
    console.log(`${icon[ch.status] ?? ch.status} ${ch.title}${ch.status === 'ok' && !ch.info ? '' : `: ${ch.message}`}${ch.fix && ch.status !== 'ok' ? dim(`  [fix: cs2lan doctor fix ${ch.id}]`) : ''}`);
  }
}

async function doctor(a: ParsedArgs): Promise<void> {
  if (a.positional[1] !== 'fix') {
    const r = await api('GET', '/api/doctor');
    printChecks(r.checks);
    if (r.checks.some((x: any) => x.status === 'error')) process.exitCode = 1;
    return;
  }
  const id = a.positional[2] ?? 'all';
  if (id === 'all') {
    const r = await api('POST', '/api/doctor/fix-all');
    if (!report({ ...r, message: r.messages?.length ? r.messages.join('\n') : 'Nothing to fix automatically.' })) return;
    if (r.manual?.length) console.log(yellow(`Needs you: ${r.manual.join(', ')}`));
    if (r.messages?.some((m: string) => m.startsWith('Setup started'))) await followSetup();
    return;
  }
  const r = await api('POST', '/api/doctor/fix', { id });
  if (report(r) && r.setupStarted) await followSetup();
}

async function askHidden(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf8').split('\n')[0];
  }
  process.stdout.write(prompt);
  return new Promise((resolve) => {
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(value);
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (ch === '\u007f') value = value.slice(0, -1);
        else value += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

async function config(a: ParsedArgs): Promise<void> {
  const sub = a.positional[1] ?? 'show';
  if (sub === 'show' || sub === 'get') {
    const { settings: s } = await api('GET', '/api/settings');
    const key = a.positional[2];
    const rows = Object.entries(CONFIG_KEYS).map(([k, spec]) => {
      const v = spec.kind === 'secret' ? (k === 'gslt' ? (s.hasGslt ? '(set)' : '(none)') : '(hidden)') : s[spec.field];
      return [k, typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v), spec.help] as const;
    });
    if (key) {
      const row = rows.find((r) => r[0] === key) ?? fail(`Unknown setting "${key}".`);
      console.log(row[1]);
      return;
    }
    const w = Math.max(...rows.map((r) => r[0].length));
    for (const [k, v, help] of rows) console.log(`${k.padEnd(w)}  ${bold(v)}  ${dim(help)}`);
    return;
  }
  if (sub !== 'set') fail('Use: cs2lan config [show|get <key>|set <key> <value> [<key> <value>...]]');
  const pairs = a.positional.slice(2);
  if (!pairs.length) fail('Use: cs2lan config set <key> <value>');
  const patch: Record<string, unknown> = {};
  for (let i = 0; i < pairs.length; i += 2) {
    const key = pairs[i];
    let value = pairs[i + 1];
    if (value === undefined) {
      if (!isSecretKey(key)) fail(`Missing value for ${key}.`);
      value = await askHidden(`${key}: `);
    }
    Object.assign(patch, settingPatch(key, value));
  }
  const r = await api('PUT', '/api/settings', patch);
  if (!report(r, 'Saved.')) return;
  const st = await api('GET', '/api/status');
  if (st.running && Object.keys(patch).some((k) => ['hostname', 'skinsEnabled', 'pluginsEnabled', 'gslt', 'network'].includes(k))) {
    console.log(yellow('The server is running: restart it to apply (cs2lan restart).'));
  }
}

async function rcon(command: string): Promise<boolean> {
  const r = await api('POST', '/api/rcon', { command });
  if (!r.success) { console.log(red(r.error ?? 'RCON failed.')); process.exitCode = 1; return false; }
  const out = String(r.response ?? '').trimEnd();
  if (out) console.log(out);
  return true;
}

async function rconShell(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: cyan('rcon> ') });
  console.log(dim('Server console. "exit" or Ctrl+D to leave.'));
  rl.prompt();
  for await (const line of rl) {
    const cmd = line.trim();
    if (cmd === 'exit' || cmd === 'quit') break;
    if (cmd) await rcon(cmd).catch((err: Error) => console.log(red(err.message)));
    rl.prompt();
  }
  rl.close();
  process.exitCode = 0;
}

async function players(): Promise<void> {
  const r = await api('GET', '/api/players');
  if (!r.success) fail('Server is not answering (offline?).');
  if (!r.players.length) { console.log('No players.'); return; }
  for (const p of r.players) console.log(`${String(p.name).padEnd(24)} ${dim(p.bot ? 'bot' : `${p.ping} ms · ${p.time}`)}`);
}

function printLive(live: any): void {
  const snap = live.snapshot;
  if (!live.running) { console.log('Server offline.'); return; }
  if (!snap || snap.phase === 'idle') { console.log(`No match yet${live.readiness?.map ? ` on ${live.readiness.map}` : ''}.`); return; }
  const names = live.teamNames;
  console.log(`${bold(snap.map ?? '?')}  ${snap.phase.toUpperCase()}  round ${snap.round}${snap.bomb?.planted ? red(`  BOMB ${snap.bomb.site ?? ''}`) : ''}`);
  console.log(`${cyan(names?.ct ?? 'CT')} ${bold(`${snap.score.ct} : ${snap.score.t}`)} ${yellow(names?.t ?? 'T')}`);
  for (const team of ['CT', 'T']) {
    const list = snap.players.filter((p: any) => p.team === team);
    if (!list.length) continue;
    console.log(dim(`  ${'name'.padEnd(20)}   K   D   A  ADR  HS%  rating`));
    for (const p of list) {
      const name = `${p.alive ? '' : '✝ '}${p.name}`.slice(0, 20).padEnd(20);
      console.log(`${team === 'CT' ? cyan('▌') : yellow('▌')} ${name} ${String(p.kills).padStart(3)} ${String(p.deaths).padStart(3)} ${String(p.assists).padStart(3)} ${String(p.adr).padStart(4)} ${String(p.hsPercent).padStart(4)}  ${Number(p.rating).toFixed(2)}`);
    }
  }
}

async function liveCommand(a: ParsedArgs): Promise<void> {
  if (!a.flags.watch && !a.flags.w) { printLive(await api('GET', '/api/live/match')); return; }
  for (;;) {
    const live = await api('GET', '/api/live/match');
    if (tty) process.stdout.write('\x1b[2J\x1b[H');
    printLive(live);
    console.log(dim('\nCtrl+C to leave.'));
    await sleep(2000);
  }
}

async function knife(a: ParsedArgs): Promise<void> {
  const sub = a.positional[1];
  if (sub === 'start') return void report(await api('POST', '/api/live/knife/start'));
  if (sub === 'cancel') return void report(await api('POST', '/api/live/knife/cancel'));
  if (sub === 'stay' || sub === 'switch') {
    const body: Record<string, unknown> = { choice: sub };
    if (a.flags.team !== undefined) body.team = Number(a.flags.team) - 1; // 1/2 for people, 0/1 for the API
    return void report(await api('POST', '/api/live/knife/choose', body));
  }
  fail('Use: cs2lan knife start | stay | switch [--team 1|2] | cancel   (--team: series team that won the knife)');
}

async function matches(): Promise<void> {
  const r = await api('GET', '/api/matches');
  if (r.live) console.log(green(`LIVE  ${r.live.map}  round ${r.live.round}  ${r.live.score.ct}:${r.live.score.t}`));
  if (!r.matches.length) { console.log('No matches saved.'); return; }
  for (const m of r.matches.slice(0, 20)) {
    const when = new Date(m.startedAt).toLocaleString();
    console.log(`${when.padEnd(22)} ${String(m.map).padEnd(14)} ${m.score.team1}:${m.score.team2}  ${dim(`${m.rounds.length} rounds · ${m.players.length} players · ${m.demos.length} demo(s)`)}`);
  }
}

async function serverLogs(a: ParsedArgs): Promise<void> {
  const { settings: s } = await api('GET', '/api/settings');
  const file = path.join(s.serverDir, 'lan-host', 'cs2-console.log');
  if (!fs.existsSync(file)) fail(`No server log yet (${file}).`);
  const lines = String(a.flags.n ?? a.flags.lines ?? 100);
  spawnSync('tail', ['-n', lines, ...(a.flags.f || a.flags.follow ? ['-F'] : []), file], { stdio: 'inherit' });
}

// ---------------------------------------------------------------- shortcuts and help

/** One word → RCON command (same buttons as the panel's Controls tab). */
const SHORTCUTS: Record<string, { cmd: string; help: string }> = {
  'warmup-end': { cmd: 'mp_warmup_end', help: 'end warmup, the match goes live' },
  'warmup-start': { cmd: 'mp_warmup_start', help: 'back to warmup' },
  pause: { cmd: 'mp_pause_match', help: 'pause at the next freeze time' },
  unpause: { cmd: 'mp_unpause_match', help: 'resume the match' },
  'restart-match': { cmd: 'mp_restartgame 1', help: 'restart the match (score 0:0)' },
  'bot-add': { cmd: 'bot_add', help: 'add a bot' },
  'bot-kick': { cmd: 'bot_kick', help: 'kick all bots' },
};

const HELP = `${bold('cs2lan')}: control PixelLan Host from the terminal (works over SSH)

${bold('App')} (the panel that runs and watches the CS2 server)
  install                    systemd user service + "cs2lan" in ~/.local/bin (once)
  app start|stop|restart     start/stop the app (a running CS2 server is not stopped)
  app status|logs [-f]       is it running; its log
  app enable|disable         start the app on boot or not
  up [map] / down            app + server on / server + app off

${bold('Server')}
  status                     everything at a glance (default)
  start [map] [--mode m] [--lan|--internet] [--no-wait]
                             doctor, update if needed, start, wait until joinable
  stop / restart             stop / stop and start again with the current settings
  setup [--no-cs2-update]    install/update CS2 + plugins (follows the progress)
  setup log                  last setup log
  doctor                     check the install
  doctor fix [id|all]        apply the fixes (all = the panel's "Check & Fix")
  logs [-f] [-n 200]         CS2 server console

${bold('Settings')}
  config                     show the settings
  config set <key> <value> [<key> <value>...]
                             keys: ${Object.keys(CONFIG_KEYS).join(', ')}
                             admin-password / gslt without a value are asked (hidden)

${bold('Match')}
  live [--watch]             scoreboard
  players                    who is on the server
  map <name>                 change the map now
  exec <cfg>                 run a config (lan, nades, warmup...)
  ${Object.entries(SHORTCUTS).map(([k, v]) => `${k.padEnd(27)}${v.help}`).join('\n  ')}
  knife start|stay|switch|cancel [--team 1|2]
  matches                    saved matches
  rcon <command...>          one console command
  console                    interactive server console

Panel port: CS2_LAN_HOST_PORT (default 3000). Full panel in a browser: ssh -L 3000:127.0.0.1:3000 <this pc>,
then open http://localhost:3000. Version ${readVersion()}.`;

function readVersion(): string {
  try { return JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8')).version; } catch { return '?'; }
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const cmd = a.positional[0] ?? 'status';
  if (a.flags.help || a.flags.h || cmd === 'help') { console.log(HELP); return; }
  if (a.flags.version || cmd === 'version') { console.log(readVersion()); return; }
  const rest = a.positional.slice(1).join(' ');
  switch (cmd) {
    case 'install': return install(a);
    case 'app': return appCommand(a);
    case 'status': return status();
    case 'start': return start(a);
    case 'stop': return stop();
    case 'restart': {
      const st = await api('GET', '/api/status');
      if (st.running) await stop();
      return start(a);
    }
    case 'up':
      await appStart();
      return start(a);
    case 'down':
      if (await appUp()) {
        const st = await api('GET', '/api/status');
        if (st.running) await stop();
      }
      return appStop(true);
    case 'setup': return setup(a);
    case 'doctor': return doctor(a);
    case 'config': return config(a);
    case 'rcon':
      if (!rest) fail('Use: cs2lan rcon <command>');
      await rcon(rest); return;
    case 'console': return rconShell();
    case 'players': return players();
    case 'live': return liveCommand(a);
    case 'knife': return knife(a);
    case 'matches': return matches();
    case 'logs': return serverLogs(a);
    case 'map':
      if (!/^[a-z0-9_]{2,64}$/i.test(rest)) fail('Use: cs2lan map <name>, e.g. de_inferno');
      await rcon(`changelevel ${rest}`); return;
    case 'exec':
      if (!/^[a-z0-9_.-]{1,64}$/i.test(rest)) fail('Use: cs2lan exec <cfg>, e.g. lan');
      await rcon(`exec ${rest}`); return;
    default: {
      const short = SHORTCUTS[cmd];
      if (short) { await rcon(short.cmd); return; }
      fail(`Unknown command "${cmd}". See: cs2lan help`);
    }
  }
}

main().catch((err: Error) => {
  console.error(red(err.message));
  process.exit(1);
});
