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
    p.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    target.appendChild(p);
    target.scrollTop = target.scrollHeight;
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

        $('statusBadge').textContent = s.setupRunning ? 'UPDATING' : s.running ? 'ONLINE' : 'OFFLINE';
        $('statusBadge').className = 'status-badge' + (s.running ? ' online' : '');
        $('btnStart').disabled = s.running || s.setupRunning;
        $('btnStop').disabled = !s.running;
        $('btnSetup').disabled = s.setupRunning;

        $('infoCs2').textContent = s.cs2.installed ? `${s.cs2.patchVersion ?? '?'} (${s.cs2.versionDate ?? '?'})` : 'not installed';
        $('infoPlugins').textContent = s.plugins
            ? `CSS ${s.plugins.counterstrikesharp} · MM ${s.plugins.metamod} · InvSim ${s.plugins.inventorySimulator}`
            : 'not installed by the app yet';
        $('infoSkins').textContent = s.skinsActive ? 'ON' : 'OFF';
        $('installAlert').classList.toggle('show', !s.cs2.installed);
    } catch {
        $('statusBadge').textContent = 'DISCONNECTED';
        $('btnStart').disabled = true;
        $('btnStop').disabled = true;
    }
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
    if (data.players.length === 0) {
        list.replaceChildren(el('li', 'No players online', 'muted'));
        return;
    }
    // textContent only: player names are attacker-controlled.
    list.replaceChildren(...data.players.map((p) => {
        const li = el('li');
        const name = el('strong', `${p.bot ? '🤖' : '👤'} ${p.name}`);
        const ping = el('span', p.bot ? 'BOT' : `${p.ping}ms`, 'muted');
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
            openTab('tab-setup');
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

// ---------- demos ----------
async function loadDemos() {
    const list = $('demoList');
    const demos = await api('GET', '/api/demos').catch(() => []);
    if (!Array.isArray(demos) || demos.length === 0) {
        list.replaceChildren(el('li', 'No demos found'));
        return;
    }
    list.replaceChildren(...demos.map((d) => {
        const li = el('li');
        const label = el('span', `${d.name} `);
        label.append(el('small', `${d.date} · ${d.sizeMb} MB`, 'muted'));
        const a = el('a', 'Download');
        a.href = `/download/demo/${encodeURIComponent(d.name)}`;
        li.append(label, a);
        return li;
    }));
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
        `MetaMod ${m.manifest.metamod}, CounterStrikeSharp ${m.manifest.counterstrikesharp}, Inventory Simulator ${m.manifest.inventorySimulator}.`;
}

// ---------- settings ----------
async function loadSettings() {
    const { settings } = await api('GET', '/api/settings');
    $('hostnameInput').value = settings.hostname;
    $('skinsToggle').checked = settings.skinsEnabled;
    $('pluginsToggle').checked = settings.pluginsEnabled;
    $('serverDirInput').value = settings.serverDir;
    $('mapSelect').value = settings.map;
    $('modeSelect').value = settings.mode;
    $('networkSelect').value = settings.network;
    $('gsltState').textContent = settings.hasGslt ? '(saved ✔)' : '(not set)';
    $('gsltInput').value = '';
}

async function saveSettings(extra = {}) {
    const body = {
        hostname: $('hostnameInput').value,
        skinsEnabled: $('skinsToggle').checked,
        pluginsEnabled: $('pluginsToggle').checked,
        serverDir: $('serverDirInput').value,
        ...extra,
    };
    const token = $('gsltInput').value.trim();
    if (token && body.gslt === undefined) body.gslt = token;
    const data = await api('PUT', '/api/settings', body);
    if (data.success) {
        log('Settings saved.', 'success');
        await loadSettings();
        refreshDoctor();
    } else {
        log(data.error ?? 'Could not save settings', 'error');
    }
}

// ---------- doctor ----------
let doctorBusy = false;

function renderDoctor(checks) {
    const problems = checks.filter((c) => c.status === 'error' || c.status === 'warn');
    const errors = problems.filter((c) => c.status === 'error').length;
    $('doctorSummary').textContent = problems.length === 0
        ? `All ${checks.length} checks passed.`
        : `${errors} problem(s), ${problems.length - errors} warning(s).`;
    $('doctorSummary').className = 'doctor-summary' + (errors ? ' text-danger' : '');
    // textContent only (messages include file and process names).
    $('doctorList').replaceChildren(...checks.map((c) => {
        const li = el('li', undefined, c.status);
        li.append(el('span', undefined, 'dot'), el('strong', c.title), el('span', c.message));
        if (c.fix && c.status !== 'ok' && c.status !== 'skip') {
            const b = el('button', c.fix.label, `btn ${c.fix.kind === 'elevated' ? 'btn-warning' : 'btn-secondary'}`);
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
            openTab('tab-setup');
            $('setupLog').replaceChildren();
            setupLogCount = 0;
            pollSetup();
        }
    } finally {
        $('btnDoctorFix').disabled = false;
    }
}

async function fixOne(check, button) {
    if (check.fix.kind === 'elevated') log(`${check.fix.label}: confirm the Windows administrator prompt.`);
    if (check.fix.kind === 'setting' && !confirm(`${check.fix.label}?`)) return;
    button.disabled = true;
    try {
        const data = await api('POST', '/api/doctor/fix', { id: check.id });
        log(data.message ?? data.error, data.success ? 'success' : 'error');
        if (data.setupStarted) {
            openTab('tab-setup');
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

function openTab(id) {
    document.querySelectorAll('.tab-content').forEach((t) => t.classList.toggle('active', t.id === id));
    document.querySelectorAll('.tab-btn').forEach((t) => t.classList.toggle('active', t.dataset.tab === id));
}

// ---------- live ----------
async function loadLiveInfo() {
    const info = await api('GET', '/api/live/info').catch(() => null);
    const box = $('liveLinks');
    if (!info || !info.enabled) {
        $('liveHint').textContent = 'Live scoreboard is disabled: port 3001 is in use by another program.';
        return;
    }
    box.replaceChildren(...info.urls.map(({ url, qr }) => {
        const item = el('div', undefined, 'live-link');
        // The SVG is generated by our own backend from the URL (qrcode library), not user input.
        const img = el('img');
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`;
        img.alt = `QR code for ${url}`;
        const a = el('a', url);
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        item.append(img, a);
        return item;
    }));
    if (!$('liveFrame').src) $('liveFrame').src = info.localUrl;
}

// ---------- wiring ----------
$('btnStart').addEventListener('click', startServer);
$('btnStop').addEventListener('click', stopServer);
$('btnSetup').addEventListener('click', startSetup);
$('btnDoctorFix').addEventListener('click', fixAll);
$('btnDoctorRefresh').addEventListener('click', refreshDoctor);
$('doctorToggle').addEventListener('click', () => {
    const all = $('doctorCard').classList.toggle('show-all');
    $('doctorToggle').textContent = all ? 'Show problems only' : 'Show all checks';
});
$('btnSaveSettings').addEventListener('click', () => saveSettings());
$('btnClearGslt').addEventListener('click', () => confirm('Remove the saved Steam token?') && saveSettings({ gslt: null }));
$('btnRcon').addEventListener('click', () => {
    const cmd = $('rconInput').value.trim();
    if (cmd) sendRcon(cmd);
    $('rconInput').value = '';
});
$('rconInput').addEventListener('keydown', (e) => e.key === 'Enter' && $('btnRcon').click());
document.querySelectorAll('[data-rcon]').forEach((b) => b.addEventListener('click', () => sendRcon(b.dataset.rcon)));
document.querySelectorAll('.tab-btn').forEach((b) =>
    b.addEventListener('click', () => {
        openTab(b.dataset.tab);
    }),
);

loadSettings();
loadManifestInfo();
loadLiveInfo();
refreshDoctor();
refreshStatus().then(refreshPlayers);
pollSetup();
loadDemos();
setInterval(() => refreshStatus().then(refreshPlayers), 5000);
setInterval(loadDemos, 15000);
setInterval(() => !state.setupRunning && refreshDoctor(), 60000);
