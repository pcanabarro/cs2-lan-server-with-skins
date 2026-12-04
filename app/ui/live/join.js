'use strict';
// Join card: server status + "Join" (steam://connect) + copyable console command. Uses common.js.

let joinInfo = null;

function renderJoin(info) {
    joinInfo = info;
    const online = Boolean(info && info.available && info.online && info.ready !== false);
    $('srvState').className = 'srv-state' + (online ? ' on' : '');
    $('srvStateText').textContent = !info || !info.available ? 'Unavailable' : online ? 'Ready' : info.online ? 'Loading' : 'Offline';
    if (info && info.available) {
        $('srvName').textContent = info.hostname;
        $('cardName').textContent = info.hostname;
        document.title = `${info.hostname} · CS2 LAN`;
    }
    // RCON status can miss bots (map still loading): the live scoreboard knows them from the log.
    const liveBots = online && lastSnapshot ? lastSnapshot.players.filter((p) => p.bot && p.connected && (p.team === 'CT' || p.team === 'T')).map((p) => p.name) : [];
    const bots = online ? Math.max(info.bots, liveBots.length) : 0;
    const meta = [];
    if (online) {
        if (info.map) meta.push(mapName(info.map));
        meta.push(info.mode);
        meta.push(`${info.players} player${info.players === 1 ? '' : 's'}${bots ? ` + ${bots} bot${bots === 1 ? '' : 's'}` : ''}`);
    } else if (info && info.available) {
        meta.push(info.online ? 'The process is running; waiting for the map to answer. This page updates by itself.' : 'The host has not started the server yet. This page updates by itself.');
    }
    $('srvMeta').textContent = meta.join(' · ');
    const chips = online ? info.names.map((n) => el('span', n)) : [];
    for (const name of liveBots) {
        const chip = el('span', name, 'is-bot');
        chip.append(el('em', 'BOT'));
        chips.push(chip);
    }
    if (online && !chips.length) chips.push(el('span', 'Nobody connected yet: be the first!', 'nobody'));
    $('srvPlayers').replaceChildren(...chips);

    for (const btn of [$('joinBtn'), $('miniJoin')]) {
        btn.classList.toggle('disabled', !online);
        btn.setAttribute('aria-disabled', String(!online));
        btn.href = online ? info.steamUrl : '#';
    }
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

$('copyBtn').addEventListener('click', () => {
    copyText($('connectCmd').textContent)
        .then(() => ($('copyLabel').textContent = 'Copied!'))
        .catch(() => ($('copyLabel').textContent = 'Select & copy'))
        .finally(() => setTimeout(() => ($('copyLabel').textContent = 'Copy'), 2000));
});
for (const btn of [$('joinBtn'), $('miniJoin')]) {
    btn.addEventListener('click', (e) => { if (btn.classList.contains('disabled')) e.preventDefault(); });
}

pollServer();
