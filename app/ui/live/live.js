'use strict';

// Every value from the server (player names!) goes through textContent: names are attacker-controlled.
const $ = (id) => document.getElementById(id);
const el = (tag, text, className) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (className) n.className = className;
    return n;
};
const teamClass = (team) => (team === 'CT' ? 'ct' : team === 'T' ? 't' : '');
const PHASES = { idle: 'Waiting', warmup: 'Warmup', live: 'Live', over: 'Match over' };

let lastVersion = -1;

function render(s) {
    if (s.version === lastVersion) return;
    lastVersion = s.version;

    $('map').textContent = s.map ? s.map.replace(/^de_/, '') : 'Waiting for the server...';
    $('scoreCt').textContent = s.score.ct;
    $('scoreT').textContent = s.score.t;
    $('round').textContent = s.phase === 'idle' ? '-' : `Round ${s.round}`;
    $('phase').textContent = PHASES[s.phase] ?? s.phase;
    $('phase').className = 'phase' + (s.phase === 'live' ? ' live' : '');
    $('bomb').hidden = !s.bomb.planted;
    $('bomb').textContent = s.bomb.site ? `💣 Bomb planted at ${s.bomb.site}` : '💣 Bomb planted';
    $('rounds').replaceChildren(...s.rounds.map((r) => {
        const d = el('span', undefined, teamClass(r.winner));
        d.title = `Round ${r.round}: ${r.winner} (${r.reason})`;
        return d;
    }));

    renderTeam($('ctBody'), s.players.filter((p) => p.team === 'CT'));
    renderTeam($('tBody'), s.players.filter((p) => p.team === 'T'));

    $('feed').replaceChildren(...(s.killFeed.length ? s.killFeed.map((k) => {
        const li = el('li');
        li.append(el('span', k.attacker, teamClass(k.attackerTeam)), el('span', k.weapon, 'weapon'));
        if (k.headshot) li.append(el('span', 'HS', 'hs'));
        li.append(el('span', k.victim, teamClass(k.victimTeam)));
        return li;
    }) : [el('li', 'No kills yet', 'muted')]));

    const tf = $('topFragger');
    tf.replaceChildren();
    if (s.topFragger) tf.append('Top fragger: ', el('strong', s.topFragger));
}

function renderTeam(tbody, players) {
    if (!players.length) {
        const tr = el('tr', undefined, 'empty');
        const td = el('td', 'No players');
        td.colSpan = 7;
        tr.append(td);
        tbody.replaceChildren(tr);
        return;
    }
    tbody.replaceChildren(...players.map((p) => {
        const tr = el('tr', undefined, p.alive ? '' : 'dead');
        const name = el('td', p.name, 'name');
        if (p.bot) name.append(el('span', 'BOT', 'bot'));
        tr.append(
            name,
            el('td', p.kills, 'k'),
            el('td', p.deaths),
            el('td', p.assists),
            el('td', p.adr),
            el('td', `${p.hsPercent}%`),
            el('td', p.money === null ? '-' : `$${p.money}`, 'money'),
        );
        return tr;
    }));
}

function setConnected(on) {
    $('conn').className = 'dot' + (on ? ' on' : '');
    $('connText').textContent = on ? 'Live' : 'Reconnecting...';
}

// Server-Sent Events, with polling as a fallback (some TV browsers lack EventSource).
function connect() {
    if (!('EventSource' in window)) return poll();
    const es = new EventSource('/api/live/stream');
    es.onopen = () => setConnected(true);
    es.onmessage = (e) => render(JSON.parse(e.data));
    es.onerror = () => setConnected(false); // EventSource reconnects by itself
}

async function poll() {
    try {
        const res = await fetch('/api/live', { cache: 'no-store' });
        render(await res.json());
        setConnected(true);
    } catch {
        setConnected(false);
    }
    setTimeout(poll, 1500);
}

connect();
