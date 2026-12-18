'use strict';
// First-run wizard: folder + disk space, server name, LAN/internet, skins, Steam token, install.
// Uses $, api, el, openTab, pollSetup, loadSettings, refreshDoctor, refreshStatus from app.js.

const wz = {
    step: 0,
    total: 5,
    disk: null, // { free, required, installed, patchVersion }
};
const GB = 1024 ** 3;

function wzNetwork() {
    return document.querySelector('input[name="wzNetwork"]:checked').value;
}

function wzShow(step) {
    wz.step = step;
    document.querySelectorAll('.wizard-page').forEach((p) => p.classList.toggle('active', Number(p.dataset.step) === step));
    $('wizardSteps').replaceChildren(...Array.from({ length: wz.total }, (_, i) => el('span', undefined, i <= step ? 'done' : '')));
    $('wzBack').style.visibility = step === 0 ? 'hidden' : 'visible';
    $('wzError').textContent = '';
    const last = step === wz.total - 1;
    $('wzLater').hidden = !last || (wz.disk && wz.disk.installed);
    $('wzNext').textContent = last ? (wz.disk && wz.disk.installed ? 'FINISH' : 'INSTALL NOW') : 'Next';
    if (step === 1) wzCheckDisk();
    if (step === 3) {
        $('wzTokenIntro').replaceChildren();
        if (wzNetwork() === 'internet') {
            $('wzTokenIntro').append('You chose ', el('strong', 'internet'), ': without a token, players outside your network are rejected.');
        } else {
            $('wzTokenIntro').append('Only needed for ', el('strong', 'internet'), ' mode. On LAN you can skip this.');
        }
    }
    if (last) wzSummary();
}

async function wzCheckDisk() {
    const hint = $('wzDisk');
    hint.className = 'hint';
    hint.textContent = 'Checking free space...';
    const data = await api('GET', `/api/system/disk?dir=${encodeURIComponent($('wzDir').value.trim())}`).catch(() => null);
    if (!data || !data.success) {
        wz.disk = null;
        hint.className = 'hint bad';
        hint.textContent = data?.error ?? 'Could not check this folder.';
        return;
    }
    wz.disk = data;
    const free = data.free === null ? null : Math.floor(data.free / GB);
    if (data.installed) {
        hint.className = 'hint ok';
        hint.textContent = `CS2 server already installed here (${data.patchVersion ?? 'unknown version'}). ${free ?? '?'} GB free.`;
    } else if (data.free !== null && data.free < data.required) {
        hint.className = 'hint bad';
        hint.textContent = `Only ${free} GB free on this drive: the server needs about ${Math.round(data.required / GB)} GB. Pick another drive.`;
    } else {
        hint.className = 'hint ok';
        hint.textContent = `${free ?? '?'} GB free. The server will be downloaded here.`;
    }
}

function wzUpdateSkinsHint() {
    const internet = wzNetwork() === 'internet';
    $('wzSkinsHint').textContent = internet && $('wzSkins').checked
        ? 'Warning: skins break Valve server guidelines. On the internet Valve may ban your Steam token. Safer: skins OFF for internet.'
        : internet ? 'Skins OFF: your server follows Valve guidelines.' : 'Fine on LAN.';
    $('wzSkinsHint').className = 'hint' + (internet && $('wzSkins').checked ? ' bad' : '');
}

function wzSummary() {
    const items = [
        `Server folder: ${$('wzDir').value.trim()}${wz.disk?.installed ? ' (already installed)' : ''}`,
        `Name: ${$('wzHostname').value.trim() || 'PixelLan Server'}`,
        `Mode: ${wzNetwork() === 'lan' ? 'LAN' : 'Internet'} · Skins ${$('wzSkins').checked ? 'ON' : 'OFF'}`,
        `Steam token: ${$('wzToken').value.trim() ? 'provided' : 'none'}`,
    ];
    $('wzSummary').replaceChildren(...items.map((t) => el('li', t)));
    $('wzInstallHint').textContent = wz.disk?.installed
        ? 'The app will check plugins and fix anything missing when you start the server.'
        : 'INSTALL NOW downloads the CS2 server (~70 GB, needs 80 GB free) and the plugins. It can take a while: progress shows in the Setup tab and you can keep using the PC.';
}

function wzValidate() {
    if (wz.step === 1) {
        const dir = $('wzDir').value.trim();
        if (!/^[a-z]:\\/i.test(dir) && !dir.startsWith('/')) return 'Use a full path, e.g. C:\\cs2server or /home/you/cs2server';
        if (wz.disk && !wz.disk.installed && wz.disk.free !== null && wz.disk.free < wz.disk.required) return 'Not enough free space on this drive.';
    }
    if (wz.step === 3) {
        const token = $('wzToken').value.trim();
        if (token && !/^[A-F0-9]{32}$/i.test(token)) return 'The token has 32 characters (0-9, A-F).';
    }
    return '';
}

async function wzFinish(install) {
    $('wzNext').disabled = true;
    $('wzLater').disabled = true;
    try {
        const body = {
            serverDir: $('wzDir').value.trim(),
            hostname: $('wzHostname').value.trim() || 'PixelLan Server',
            network: wzNetwork(),
            skinsEnabled: $('wzSkins').checked,
            onboarded: true,
        };
        const token = $('wzToken').value.trim();
        if (token) body.gslt = token;
        const saved = await api('PUT', '/api/settings', body);
        if (!saved.success) throw new Error(saved.error ?? 'Could not save settings');
        $('wizard').hidden = true;
        await loadSettings();
        refreshStatus();
        if (install) {
            const r = await api('POST', '/api/setup', { updateCs2: true });
            log(r.message ?? r.error, r.success ? 'success' : 'error');
            openSetup();
            $('setupLog').replaceChildren();
            setupLogCount = 0;
            pollSetup();
        } else {
            log('Setup wizard finished.', 'success');
        }
        refreshDoctor();
    } catch (err) {
        $('wzError').textContent = err.message;
    } finally {
        $('wzNext').disabled = false;
        $('wzLater').disabled = false;
    }
}

async function openWizard() {
    const { settings } = await api('GET', '/api/settings');
    $('wzDir').value = settings.serverDir;
    $('wzHostname').value = settings.hostname;
    $('wzSkins').checked = settings.skinsEnabled;
    document.querySelector(`input[name="wzNetwork"][value="${settings.network}"]`).checked = true;
    $('wzToken').value = '';
    wz.disk = null;
    wzUpdateSkinsHint();
    // Reopened from Settings: the host can leave without changing anything.
    $('wzCancel').hidden = !settings.onboarded;
    $('wizard').hidden = false;
    wzShow(0);
}

$('wzNext').addEventListener('click', () => {
    const error = wzValidate();
    if (error) {
        $('wzError').textContent = error;
        return;
    }
    if (wz.step < wz.total - 1) wzShow(wz.step + 1);
    else wzFinish(!(wz.disk && wz.disk.installed));
});
$('wzBack').addEventListener('click', () => wz.step > 0 && wzShow(wz.step - 1));
$('wzLater').addEventListener('click', () => wzFinish(false));
$('wzCancel').addEventListener('click', () => ($('wizard').hidden = true));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('wizard').hidden && !$('wzCancel').hidden) $('wizard').hidden = true; });
$('wzDir').addEventListener('change', wzCheckDisk);
$('wzSkins').addEventListener('change', wzUpdateSkinsHint);
document.querySelectorAll('input[name="wzNetwork"]').forEach((r) => r.addEventListener('change', () => {
    // Suggest skins OFF when switching to internet; the user can still turn them on.
    if (wzNetwork() === 'internet') $('wzSkins').checked = false;
    wzUpdateSkinsHint();
}));
$('btnWizard').addEventListener('click', openWizard);

// Desktop-only extras (preload): native folder picker, version, updates.
if (window.cs2host) {
    $('wzBrowse').hidden = false;
    $('wzBrowse').addEventListener('click', async () => {
        const dir = await window.cs2host.pickFolder();
        if (dir) {
            $('wzDir').value = dir;
            wzCheckDisk();
        }
    });
    window.cs2host.version().then((v) => ($('appVersion').textContent = `PixelLan Host ${v}`));
    $('btnUpdates').hidden = false;
    $('btnUpdates').addEventListener('click', async () => log(await window.cs2host.checkForUpdates()));
}

api('GET', '/api/settings').then(({ settings }) => {
    if (!settings.onboarded) openWizard();
});
