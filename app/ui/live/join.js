'use strict';
// Join card: server status + "Join" (steam://connect) + copyable console command.
// Uses $ and el from live.js. Names come from the game: textContent only.

let joinInfo = null;

function renderJoin(info) {
    joinInfo = info;
    const online = Boolean(info && info.available && info.online);
    $('srvState').className = 'srv-state' + (online ? ' on' : '');
    $('srvStateText').textContent = !info || !info.available ? 'Unavailable' : online ? 'Online' : 'Offline';
    if (info && info.available) {
        $('srvName').textContent = info.hostname;
        document.title = `${info.hostname} · CS2 LAN`;
    }
    const meta = [];
    if (online) {
        if (info.map) meta.push(info.map.replace(/^[a-z]+_/, '').replace(/^\w/, (c) => c.toUpperCase()));
        meta.push(info.mode);
        meta.push(`${info.players} player${info.players === 1 ? '' : 's'}${info.bots ? ` + ${info.bots} bot${info.bots === 1 ? '' : 's'}` : ''}`);
    } else if (info && info.available) {
        meta.push('The host has not started the server yet. This page updates by itself.');
    }
    $('srvMeta').textContent = meta.join(' · ');
    $('srvPlayers').replaceChildren(...(online ? info.names.map((n) => el('span', n)) : []));

    const btn = $('joinBtn');
    btn.classList.toggle('disabled', !online);
    btn.setAttribute('aria-disabled', String(!online));
    btn.href = online ? info.steamUrl : '#';
    $('copyBtn').hidden = !online;
    if (online) $('connectCmd').textContent = info.console;
    $('joinHint').hidden = !online;
    $('joinLan').hidden = !(online && info.lanAddress);
    $('joinLanCmd').textContent = online && info.lanAddress ? `connect ${info.lanAddress}` : '';
    $('joinPublicWarn').hidden = !(online && info.publicUnavailable);
}

// Scoreboard only makes sense while the server runs.
function syncScoreboard() {
    const online = Boolean(joinInfo && joinInfo.online);
    $('scoreTop').hidden = !online;
    $('scoreGrid').hidden = !online;
    $('idleNote').hidden = online;
}

async function pollServer() {
    try {
        const res = await fetch('/api/server', { cache: 'no-store' });
        renderJoin(await res.json());
    } catch {
        renderJoin(null);
    }
    syncScoreboard();
    setTimeout(pollServer, 5000);
}

// http://<pc>.local is not a "secure context", so navigator.clipboard may be missing: fall back to execCommand.
function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
}

$('copyBtn').addEventListener('click', () => {
    copyText($('connectCmd').textContent)
        .then(() => ($('copyLabel').textContent = 'Copied!'))
        .catch(() => ($('copyLabel').textContent = 'Select & copy'))
        .finally(() => setTimeout(() => ($('copyLabel').textContent = 'Copy'), 2000));
});

pollServer();
