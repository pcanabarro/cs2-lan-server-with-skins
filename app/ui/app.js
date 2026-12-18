'use strict';

const $ = (id) => document.getElementById(id);
let state = { running: false, setupRunning: false, installed: true };

// ---------- helpers ----------
async function api(method, url, body) {
    const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    return res.json();
}

function log(message, type = 'info', target = $('terminalLog')) {
    const p = document.createElement('p');
    p.className = type;
    p.textContent = `[${new Date().toLocaleTimeString(I18N.locale())}] ${I18N.t(String(message))}`;
    // Server activity also shows under the live match's console.
    const targets = target === $('terminalLog') ? [target, $('liveLog')] : [target];
    targets.forEach((t, i) => {
        t.appendChild(i === 0 ? p : p.cloneNode(true));
        t.scrollTop = t.scrollHeight;
    });
    // The logs live in two tabs: anywhere else, a result has to show up where the host is looking.
    if (type !== 'info' && !targets.some((t) => t.offsetParent)) toast(I18N.t(String(message)), type);
}

function toast(text, type) {
    const box = $('toasts');
    const item = el('button', text, `toast ${type}`);
    item.type = 'button';
    item.title = I18N.t('Close');
    item.onclick = () => item.remove();
    box.append(item);
    while (box.childElementCount > 4) box.firstElementChild.remove();
    setTimeout(() => item.remove(), type === 'error' ? 12000 : 5000);
}

function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

// ---------- status ----------
async function refreshStatus() {
    try {
        const s = await api('GET', '/api/status');
        state.running = s.running;
        state.setupRunning = s.setupRunning;
        state.installed = s.cs2.installed;

        const statusLabel = s.readiness?.state ? s.readiness.state.toUpperCase() : s.running ? 'STARTING' : 'OFFLINE';
        $('statusBadge').textContent = s.setupRunning ? 'UPDATING' : statusLabel;
        $('statusBadge').className = 'status-badge' + (s.running ? ' online' : '');
        $('btnStart').disabled = s.running || s.setupRunning;
        $('btnStop').disabled = !s.running;
        renderHomeState(s);
        $('btnSetup').disabled = s.setupRunning;

        $('infoCs2').textContent = s.cs2.installed ? `${s.cs2.patchVersion ?? '?'} (${s.cs2.versionDate ?? '?'})` : 'not installed';
        $('infoPlugins').textContent = s.plugins
            ? [
                `CSS ${s.plugins.counterstrikesharp}`, `MM ${s.plugins.metamod}`,
                s.ownPlugins?.skins && `PixelSkins ${s.ownPlugins.skins}`,
                s.ownPlugins?.radar && `Radar ${s.ownPlugins.radar}`,
            ].filter(Boolean).join(' · ')
            : 'not installed by the app yet';
        $('infoSkins').textContent = s.skinsActive ? 'ON' : 'OFF';
        $('installAlert').classList.toggle('show', !s.cs2.installed);
    } catch {
        $('statusBadge').textContent = 'DISCONNECTED';
        $('btnStart').disabled = true;
        $('btnStop').disabled = true;
    }
}

/** Home hero: start form when offline; current map + "Open live match" when the server runs. */
function renderHomeState(s) {
    $('homeState').className = 'state-pill' + (s.setupRunning ? ' busy' : s.running ? ' on' : '');
    $('homeStateText').textContent = s.setupRunning ? 'Updating' : (({ offline: 'Server offline', starting: 'Starting process…', loading: 'Loading map…', ready: 'Ready to join', warmup: 'Ready · warmup', live: 'Match live', over: 'Match over' })[s.readiness?.state] ?? (s.running ? 'Starting…' : 'Server offline'));
    $('homeStart').hidden = s.running;
    $('homeHero').classList.toggle('running', s.running);
    $('homeServer').hidden = !s.running;
    $('btnStart').hidden = s.running;
    $('btnOpenMatch').hidden = !s.running;
    $('btnStop').hidden = !s.running;
    if (!s.running) {
        $('homeTitle').textContent = 'Start a match';
        $('homeMeta').textContent = 'Pick the map, the mode and who plays. Friends join from the public page.';
    } else {
        renderHomeOnline();
    }
    // Home and Live match share one place: Home (start a match) while the server is off, Live match while it runs.
    // Starting the server goes straight to the live match; stopping it goes back to Home.
    const wasRunning = !$('liveNav').hidden;
    $('liveNav').hidden = !s.running;
    $('homeNav').hidden = s.running;
    if (s.running && !wasRunning && $('tab-server').classList.contains('active')) openTab('tab-match');
    if (!s.running && $('tab-match').classList.contains('active')) openTab('tab-server');
}

/** Server on: its name, the map being played, mode · network · players. */
let homePlayers = { humans: 0, bots: 0 };
function renderHomeOnline() {
    if (!state.running) return;
    const snap = typeof liveMatch !== 'undefined' && liveMatch ? liveMatch.snapshot : null;
    const map = snap?.map ?? $('mapSelect').value;
    const opt = (id) => $(id).selectedOptions[0]?.textContent ?? '';
    $('homeServer').textContent = $('hostnameInput').value || 'PixelLan Server';
    $('homeTitle').textContent = mapName(map);
    const people = `${homePlayers.humans} player${homePlayers.humans === 1 ? '' : 's'}${homePlayers.bots ? ` + ${homePlayers.bots} bot${homePlayers.bots === 1 ? '' : 's'}` : ''}`;
    const phase = snap && snap.phase !== 'idle' ? ({ warmup: 'Warmup', live: `Live · round ${snap.round}`, over: 'Match over' })[snap.phase] : null;
    $('homeMeta').textContent = [opt('modeSelect'), opt('networkSelect'), people, phase].filter(Boolean).join(' · ');
}

async function refreshPlayers() {
    const list = $('playerList');
    if (!state.running) {
        list.replaceChildren(el('li', 'Server offline', 'muted'));
        $('playerCount').textContent = '0';
        return;
    }
    const data = await api('GET', '/api/players').catch(() => ({ players: [] }));
    $('playerCount').textContent = String(data.players.length);
    homePlayers = { humans: data.players.filter((p) => !p.bot).length, bots: data.players.filter((p) => p.bot).length };
    renderHomeOnline();
    if (data.players.length === 0) {
        list.replaceChildren(el('li', 'No players online', 'muted'));
        return;
    }
    // textContent only: player names are attacker-controlled.
    list.replaceChildren(...data.players.map((p) => {
        const li = el('li');
        const name = el('span', p.name);
        const ping = el('span', p.bot ? 'BOT' : `${p.ping} ms`, 'muted');
        li.append(name, ping);
        return li;
    }));
}

// ---------- power ----------
async function startServer() {
    log('Starting server...');
    $('btnStart').disabled = true;
    try {
        const data = await api('POST', '/api/start', {
            map: $('mapSelect').value,
            mode: $('modeSelect').value,
            network: $('networkSelect').value,
        });
        log(data.message ?? data.error, data.success ? 'success' : 'error');
        (data.warnings ?? []).forEach((w) => log(`WARNING: ${w}`, 'error'));
        if (data.checks) renderDoctor(data.checks);
        if (data.setupStarted) {
            openSetup();
            $('setupLog').replaceChildren();
            setupLogCount = 0;
            pollSetup();
        } else if (data.success) log('The map takes ~30s to load before commands work.');
    } catch {
        log('Error connecting to backend', 'error');
    }
    refreshStatus();
}

async function stopServer() {
    log('Stopping server...');
    $('btnStop').disabled = true;
    const data = await api('POST', '/api/stop').catch(() => ({ message: 'Error connecting to backend' }));
    log(data.message, data.success ? 'success' : 'error');
    refreshStatus();
}

async function sendRcon(command) {
    log(`> ${command}`);
    try {
        const data = await api('POST', '/api/rcon', { command });
        if (data.success) log(data.response && data.response.trim() ? data.response : 'Command executed successfully', 'success');
        else log(data.error ?? 'Command failed', 'error');
    } catch {
        log('Connection error', 'error');
    }
}

// ---------- setup ----------
let setupTimer = null;
let setupLogCount = 0;
let wasSetupRunning = false;

async function startSetup() {
    if (state.running && !confirm('The server is running and will be stopped. Continue?')) return;
    $('setupLog').replaceChildren();
    setupLogCount = 0;
    const data = await api('POST', '/api/setup', { updateCs2: $('setupUpdateCs2').checked });
    if (!data.success) log(data.message ?? data.error, 'error', $('setupLog'));
    pollSetup();
}

async function pollSetup() {
    clearTimeout(setupTimer);
    const job = await api('GET', '/api/setup').catch(() => null);
    if (!job) return;
    const target = $('setupLog');
    for (const line of job.logs.slice(setupLogCount)) {
        const p = el('p', line, /ERROR/.test(line) ? 'error' : /Done|Installed|Success/.test(line) ? 'success' : '');
        target.appendChild(p);
    }
    if (job.logs.length !== setupLogCount) target.scrollTop = target.scrollHeight;
    setupLogCount = job.logs.length;

    const stepPct = job.total ? ((job.step - 1) / job.total) * 100 : 0;
    const inSteam = job.running && job.step === 2 && job.progress;
    $('setupTitle').textContent = job.running
        ? `[${job.step}/${job.total}] ${job.title}${inSteam ? ` - ${job.progress.state} ${job.progress.percent.toFixed(1)}%` : ''}`
        : job.error ? `Failed: ${job.error}` : job.finishedAt ? 'Finished successfully' : 'Idle';
    $('setupProgress').style.width = `${job.running ? stepPct + (inSteam ? job.progress.percent / job.total : 0) : job.finishedAt && !job.error ? 100 : 0}%`;
    $('btnSetup').disabled = job.running;
    if (job.running) setupTimer = setTimeout(pollSetup, 1000);
    else {
        refreshStatus();
        if (wasSetupRunning) refreshDoctor();
    }
    wasSetupRunning = job.running;
}

async function loadManifestInfo() {
    const m = await api('GET', '/api/manifest').catch(() => null);
    if (!m || !m.manifest) return;
    $('manifestInfo').textContent =
        `Plugin versions (${m.source === 'remote' ? 'from GitHub' : 'bundled with the app'}, verified ${m.manifest.verifiedAt}` +
        `${m.manifest.cs2PatchVersion ? ` for CS2 ${m.manifest.cs2PatchVersion}` : ''}): ` +
        `MetaMod ${m.manifest.metamod}, CounterStrikeSharp ${m.manifest.counterstrikesharp}. PixelSkins comes with the app.`;
}

// ---------- settings ----------
async function loadSettings() {
    const { settings } = await api('GET', '/api/settings');
    $('hostnameInput').value = settings.hostname;
    $('skinsToggle').checked = settings.skinsEnabled;
    $('pluginsToggle').checked = settings.pluginsEnabled;
    $('eventModeToggle').checked = settings.eventMode;
    $('spectatorDelayInput').value = settings.spectatorDelaySeconds;
    $('publicHealthMoney').checked = settings.publicShowHealthMoney;
    $('publicRadar').checked = settings.publicShowRadar === true;
    $('languageSelect').value = settings.language;
    $('wzLanguage').value = settings.language;
    I18N.setLang(settings.language);
    $('backupKeepInput').value = settings.setupBackupKeepCount;
    $('backupBudgetInput').value = settings.setupBackupMaxMB;
    $('serverDirInput').value = settings.serverDir;
    $('mapSelect').value = settings.map;
    // A series in progress wins over the last map used: its next map is preselected.
    if (typeof syncHomeSeries === 'function') syncHomeSeries(true);
    $('modeSelect').value = settings.mode;
    $('networkSelect').value = settings.network;
    $('serverPasswordInput').value = settings.serverPassword ?? '';
    state.serverPassword = settings.serverPassword ?? '';
    renderHomePassword();
    $('gsltState').textContent = settings.hasGslt ? '(saved ✔)' : '(not set)';
    $('gsltInput').value = '';
    $('adminPasswordInput').value = '';
    $('adminPasswordState').textContent = settings.hasAdminPassword ? '(on ✔)' : '(off: only this PC)';
    $('adminPasswordOff').hidden = !settings.hasAdminPassword;
}

/** Home, internet mode: says whether friends need a password (strangers find open servers fast). */
function renderHomePassword() {
    const open = !state.serverPassword;
    $('homePassword').hidden = $('networkSelect').value !== 'internet';
    $('homePassword').classList.toggle('warn-text', open);
    $('homePasswordText').textContent = open ? 'No server password: anyone on the internet can join.' : 'Friends need the server password to join.';
    $('homePasswordSet').textContent = open ? 'Set a password' : 'Change password';
}
$('adminPasswordOff').addEventListener('click', () => saveSettings({ adminPassword: '' }));
$('networkSelect').addEventListener('change', renderHomePassword);
$('homePasswordSet').addEventListener('click', () => { openTab('tab-settings'); $('serverPasswordInput').focus(); });

async function saveSettings(extra = {}) {
    const body = {
        hostname: $('hostnameInput').value,
        skinsEnabled: $('skinsToggle').checked,
        pluginsEnabled: $('pluginsToggle').checked,
        serverDir: $('serverDirInput').value,
        eventMode: $('eventModeToggle').checked,
        spectatorDelaySeconds: Number($('spectatorDelayInput').value),
        setupBackupKeepCount: Number($('backupKeepInput').value),
        setupBackupMaxMB: Number($('backupBudgetInput').value),
        language: $('languageSelect').value,
        serverPassword: $('serverPasswordInput').value.trim(),
        ...extra,
    };
    const adminPassword = $('adminPasswordInput').value.trim();
    if (adminPassword && body.adminPassword === undefined) body.adminPassword = adminPassword;
    const token = $('gsltInput').value.trim();
    if (token && body.gslt === undefined) body.gslt = token;
    const data = await api('PUT', '/api/settings', body);
    if (data.success) {
        log('Settings saved.', 'success');
        if (data.passwordApplied === true) log('Server password changed on the running server.', 'success');
        if (data.passwordApplied === false) log('The server did not answer: the new password applies on the next start.', 'error');
        await loadSettings();
        loadLiveInfo();
        refreshDoctor();
    } else {
        log(data.error ?? 'Could not save settings', 'error');
    }
}

// ---------- doctor ----------
let doctorBusy = false;

const STATUS_ORDER = { error: 0, warn: 1, ok: 2, skip: 3 };

function renderDoctor(checks) {
    const problems = checks.filter((c) => c.status === 'error' || c.status === 'warn');
    const errors = problems.filter((c) => c.status === 'error').length;
    const warns = problems.length - errors;
    $('doctorSummary').textContent = problems.length === 0
        ? `All ${checks.length} checks passed.`
        : `${errors} problem(s), ${warns} warning(s).`;
    $('doctorSummary').className = 'doctor-summary' + (errors ? ' text-danger' : '');

    // Top bar chip + sidebar badge.
    const level = errors ? 'error' : warns ? 'warn' : 'ok';
    $('healthChip').className = `health-chip ${level}`;
    $('healthText').textContent = errors ? `${errors} problem${errors > 1 ? 's' : ''}` : warns ? `${warns} warning${warns > 1 ? 's' : ''}` : 'All good';
    $('healthBadge').hidden = problems.length === 0;
    $('healthBadge').textContent = String(problems.length);
    $('healthBadge').className = 'nav-badge' + (errors ? '' : ' warn');

    // textContent only (messages include file and process names).
    const sorted = [...checks].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
    $('doctorList').replaceChildren(...sorted.map((c) => {
        const li = el('li', undefined, c.status);
        li.append(el('span', undefined, 'dot'), el('strong', c.title), el('span', c.message));
        if (c.fix && c.status !== 'ok' && c.status !== 'skip') {
            const b = el('button', c.fix.label, `btn btn-sm ${c.fix.kind === 'elevated' ? 'btn-warning' : 'btn-secondary'}`);
            b.addEventListener('click', () => fixOne(c, b));
            li.append(b);
        } else {
            li.append(el('span'));
        }
        return li;
    }));
}

async function refreshDoctor() {
    if (doctorBusy) return;
    doctorBusy = true;
    $('doctorSummary').textContent = 'Checking...';
    $('healthText').textContent = 'Checking...';
    try {
        const data = await api('GET', '/api/doctor');
        if (data.checks) renderDoctor(data.checks);
        else $('doctorSummary').textContent = data.error ?? 'Doctor failed';
    } catch {
        $('doctorSummary').textContent = 'Backend not reachable';
    } finally {
        doctorBusy = false;
    }
}

async function fixAll() {
    $('btnDoctorFix').disabled = true;
    $('doctorSummary').textContent = 'Fixing...';
    try {
        const data = await api('POST', '/api/doctor/fix-all');
        if (!data.success) log(data.message ?? data.error, 'error');
        (data.messages ?? []).forEach((m) => log(m, 'success'));
        if ((data.manual ?? []).length) log('Some items need your click (admin prompt or a setting): see the Doctor list.', 'error');
        if (data.checks) renderDoctor(data.checks);
        if ((data.messages ?? []).some((m) => m.startsWith('Setup started'))) {
            openSetup();
            $('setupLog').replaceChildren();
            setupLogCount = 0;
            pollSetup();
        }
    } finally {
        $('btnDoctorFix').disabled = false;
    }
}

async function fixOne(check, button) {
    if (check.fix.kind === 'elevated') log(`${check.fix.label}: confirm the administrator prompt.`);
    if (check.fix.kind === 'setting' && !confirm(`${check.fix.label}?`)) return;
    button.disabled = true;
    try {
        const data = await api('POST', '/api/doctor/fix', { id: check.id });
        log(data.message ?? data.error, data.success ? 'success' : 'error');
        if (data.setupStarted) {
            openSetup();
            $('setupLog').replaceChildren();
            setupLogCount = 0;
            pollSetup();
        }
        if (data.checks) renderDoctor(data.checks);
        else refreshDoctor();
        if (check.fix.kind === 'setting') loadSettings();
    } finally {
        button.disabled = false;
    }
}

const tabLoaders = {};

/** Setup lives at the bottom of Health & updates. */
function openSetup() {
    openTab('tab-health');
    $('setupCard').scrollIntoView({ block: 'start' });
}

function openTab(id) {
    document.querySelectorAll('.tab-content').forEach((t) => t.classList.toggle('active', t.id === id));
    document.querySelectorAll('.tab-btn').forEach((t) => {
        t.classList.toggle('active', t.dataset.tab === id);
        if (t.dataset.tab === id) $('pageTitle').textContent = t.dataset.title;
    });
    document.querySelector('.app').scrollTop = 0;
    tabLoaders[id]?.();
}

// ---------- Public page tab: the friends' page embedded, Share drawer ----------
let liveInfo = null;
let liveSelected = 0;
let inviteEdited = false;
/** Panel opened at http://<host>/config: the public page is this same address without /config. Null on the host's own panel port. */
const sameOriginPublicPage = /^\/config\/?$/.test(location.pathname) ? `${location.origin}/` : null;

async function loadLiveInfo() {
    const info = await api('GET', '/api/live/info').catch(() => null);
    $('liveOff').hidden = Boolean(info && info.enabled);
    $('liveOn').hidden = !(info && info.enabled);
    if (!info || !info.enabled) return;
    const first = !liveInfo;
    // The address this browser already reaches comes first (<pc>.local may not resolve here).
    info.urls.sort((a, b) => (b.url === sameOriginPublicPage) - (a.url === sameOriginPublicPage));
    liveInfo = info;
    liveSelected = Math.min(liveSelected, info.urls.length - 1);
    renderShare();
    if (first) setPreview();
    $('homeLiveUrl').textContent = info.urls[0].url;
    $('homeLiveUrl').href = info.urls[0].url;
}

function renderShare() {
    const { url, qr } = liveInfo.urls[liveSelected];
    $('liveUrl').textContent = url;
    $('liveUrl').href = url;
    $('liveOpen').href = url;
    $('previewOpen').href = sameOriginPublicPage ?? url;
    $('publicUrl').textContent = url.replace(/^http:\/\//, '').replace(/\/$/, '');
    $('publicUrl').href = url;
    // The SVG is generated by our own backend from the URL (qrcode library), not user input.
    $('liveQr').src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`;
    $('liveAlt').replaceChildren(...(liveInfo.urls.length > 1 ? [el('span', 'Also works:', 'hint')] : []),
        ...liveInfo.urls.map((u, i) => {
            if (i === liveSelected) return document.createTextNode('');
            const b = el('button', u.url.replace(/^http:\/\//, '').replace(/\/$/, ''), 'chip-btn');
            b.type = 'button';
            b.title = 'Show this address and its QR code';
            b.onclick = () => { liveSelected = i; renderShare(); if (!inviteEdited) renderInvite(); };
            return b;
        }));
    $('liveInternet').hidden = liveInfo.network !== 'internet';
    if (!inviteEdited) renderInvite();
}

function renderInvite() {
    const url = liveInfo.urls[liveSelected].url;
    const connect = liveInfo.network === 'internet' ? liveInfo.publicConnect : liveInfo.lanConnect;
    // Over the internet the page address (http://<pc>.local) opens for nobody: the connect command comes first.
    const lines = liveInfo.network === 'internet'
        ? ["Let's play CS2!", ...(connect ? ['In CS2, open the console (~), paste this and press Enter:', connect] : []), `Live scoreboard, only on my home network: ${url}`]
        : ["Let's play CS2!", `Join + live scoreboard: ${url}`, ...(connect ? [`Or paste in the CS2 console (~): ${connect}`] : [])];
    $('inviteText').value = lines.map((l) => I18N.t(l)).join('\n');
    $('inviteNoIp').hidden = liveInfo.network !== 'internet' || Boolean(connect);
    updateWhatsapp();
}

function updateWhatsapp() {
    $('inviteWhatsapp').href = `https://wa.me/?text=${encodeURIComponent($('inviteText').value)}`;
}

function flash(button, text) {
    const old = button.dataset.label ?? button.textContent;
    button.dataset.label = old;
    button.textContent = text;
    setTimeout(() => (button.textContent = old), 1800);
}

function copyTo(button, text) {
    navigator.clipboard.writeText(text).then(() => flash(button, 'Copied!'), () => flash(button, 'Select & copy'));
}

/** Embedded public page (scoreboard, stats, veto); ?embed hides its Join card, which the host does not need. */
function setPreview() {
    if (!liveInfo) return;
    // localUrl is 127.0.0.1: from another PC that would be the visitor's own machine.
    const url = new URL(sameOriginPublicPage ?? liveInfo.localUrl);
    url.searchParams.set('embed', '1');
    $('previewFrame').src = url.href;
}

// Wizard's language picker: saved right away (the page reloads in that language).
$('wzLanguage').addEventListener('change', async (e) => {
    const data = await api('PUT', '/api/settings', { language: e.target.value }).catch(() => ({ success: false }));
    if (data.success) I18N.setLang(e.target.value);
});

// Public page option (saved right away): health bars and money column on the public scoreboard.
$('publicHealthMoney').addEventListener('change', async (e) => {
    const on = e.target.checked;
    const data = await api('PUT', '/api/settings', { publicShowHealthMoney: on }).catch(() => ({ success: false }));
    if (data.success) log(on ? 'Public page: health and money shown.' : 'Public page: health and money hidden.', 'success');
    else { e.target.checked = !on; log(data.error ?? 'Could not save the option', 'error'); }
});

// Live radar on the public page (needs the PixelLanRadar plugin; map images come from the CS2 install).
$('publicRadar').addEventListener('change', async (e) => {
    const on = e.target.checked;
    const data = await api('PUT', '/api/settings', { publicShowRadar: on }).catch(() => ({ success: false }));
    if (data.success) log(on ? 'Public page: live radar shown.' : 'Public page: live radar hidden.', 'success');
    else { e.target.checked = !on; log(data.error ?? 'Could not save the option', 'error'); }
});

function openShare(open) {
    $('shareDrawer').classList.toggle('open', open);
    $('shareDrawer').setAttribute('aria-hidden', String(!open));
    $('shareBackdrop').hidden = !open;
    if (open) $('liveCopyLink').focus();
}
$('shareOpen').addEventListener('click', () => openShare(true));
$('shareClose').addEventListener('click', () => openShare(false));
$('shareBackdrop').addEventListener('click', () => openShare(false));
document.addEventListener('keydown', (e) => e.key === 'Escape' && $('shareDrawer').classList.contains('open') && openShare(false));

$('previewReload').addEventListener('click', () => { $('previewFrame').src = 'about:blank'; setTimeout(setPreview, 50); });
$('liveCopyLink').addEventListener('click', () => copyTo($('liveCopyLink'), $('liveUrl').textContent));
$('inviteCopy').addEventListener('click', () => copyTo($('inviteCopy'), $('inviteText').value));
$('inviteText').addEventListener('input', () => { inviteEdited = true; updateWhatsapp(); });

// ---------- wiring ----------
$('btnStart').addEventListener('click', startServer);
$('btnOpenMatch').addEventListener('click', () => openTab('tab-match'));
$('homeOpenFriends').addEventListener('click', () => openTab('tab-live'));
$('homeCopyLink').addEventListener('click', () => copyTo($('homeCopyLink'), $('homeLiveUrl').textContent));
$('btnConnectivity').addEventListener('click', async () => {
    const help = $('connectivityHelp'); help.hidden = false; help.textContent = 'Checking local readiness and network configuration…';
    const result = await api('GET', '/api/connectivity').catch(() => null);
    help.textContent = result ? [result.guidance, ...(result.checks ?? []).filter((c) => c.status !== 'ok').map((c) => `${c.title}: ${c.message}`)].join(' ') : 'Could not run diagnostics.';
});
$('btnStop').addEventListener('click', stopServer);
$('btnSetup').addEventListener('click', startSetup);
$('btnDoctorFix').addEventListener('click', fixAll);
$('btnDoctorRefresh').addEventListener('click', refreshDoctor);
$('healthChip').addEventListener('click', () => openTab('tab-health'));
$('btnSaveSettings').addEventListener('click', () => saveSettings());
$('btnClearGslt').addEventListener('click', () => confirm('Remove the saved Steam token?') && saveSettings({ gslt: null }));
$('btnRcon').addEventListener('click', () => {
    const cmd = $('rconInput').value.trim();
    if (cmd) sendRcon(cmd);
    $('rconInput').value = '';
});
$('rconInput').addEventListener('keydown', (e) => e.key === 'Enter' && $('btnRcon').click());
document.querySelectorAll('[data-rcon]').forEach((b) => b.addEventListener('click', () => (!b.dataset.confirm || confirm(b.dataset.confirm)) && sendRcon(b.dataset.rcon)));
document.querySelectorAll('.tab-btn').forEach((b) =>
    b.addEventListener('click', () => {
        openTab(b.dataset.tab);
    }),
);

// The first activity line is static HTML (the log box is never auto-translated: it shows server output).
$('terminalLog').firstElementChild.textContent = I18N.t('System ready.');
loadSettings();
loadManifestInfo();
loadLiveInfo();
refreshDoctor();
refreshStatus().then(refreshPlayers);
pollSetup();
// Hidden window (tray / minimized): no polling; catch up as soon as it shows again.
setInterval(() => !document.hidden && refreshStatus().then(refreshPlayers), 5000);
document.addEventListener('visibilitychange', () => !document.hidden && refreshStatus().then(refreshPlayers));
setInterval(() => !state.setupRunning && refreshDoctor(), 60000);
// Deep links: index.html#matches opens that page.
// Runs after every script (matches.js registers its loader) has loaded.
window.addEventListener('DOMContentLoaded', () => {
    // http://localhost/config (friends-page address, host PC only) opens straight on Settings.
    const alias = { setup: 'health', controls: 'match', friends: 'live', public: 'live', home: 'server' };
    const want = alias[location.hash.slice(1)] ?? location.hash.slice(1);
    if (location.pathname === '/config') {
        openTab('tab-settings');
        // Another PC that logged in with the admin password: a way back to the scoreboard and out.
        fetch('/api/admin/session', { cache: 'no-store' }).then((r) => r.json()).then((s) => { $('adminFoot').hidden = !s.admin || s.host; }).catch(() => {});
        $('logoutBtn').addEventListener('click', () => fetch('/api/admin/logout', { method: 'POST' }).finally(() => location.replace('/')));
    }
    else if (want && $(`tab-${want}`) && want !== 'match') openTab(`tab-${want}`);
});
