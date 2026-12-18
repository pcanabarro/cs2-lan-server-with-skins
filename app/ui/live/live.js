'use strict';
// Live scoreboard (Server-Sent Events). Uses helpers from common.js.

const PHASES = { idle: 'Waiting', warmup: 'Warmup', live: 'Live', over: 'Match over' };
const REASON_ICONS = { 'bomb exploded': '✹', 'bomb defused': '✂', elimination: '☠', 'time ran out': '⏱' };

let lastVersion = -1;
let lastSnapshot = null;

let shownKills = new Set();
const killKey = (k) => `${k.round}|${k.at}|${k.attacker}|${k.victim}|${k.weapon}`;

function render(s) {
    if (typeof setRadarEnabled === 'function') setRadarEnabled(s.showRadar === true && s.phase !== 'idle');
    const key = `${s.version}:${s.spectatorDelaySeconds ?? 0}:${s.showHealthMoney}:${s.showRadar}:${JSON.stringify(s.teamNames ?? null)}:${JSON.stringify(s.knife ?? null)}`;
    if (key === lastVersion) return;
    lastVersion = key;
    lastSnapshot = s;
    document.body.classList.toggle('hide-econ', !s.showHealthMoney);
    $('connText').textContent = s.spectatorDelaySeconds ? `Connected · ${s.spectatorDelaySeconds}s spectator delay` : 'Connected';

    $('map').textContent = s.map ? mapName(s.map) : 'Waiting for the server...';
    if (s.map) paintMap($('scoreTop'), s.map);
    $('scoreCt').textContent = s.score.ct;
    $('scoreT').textContent = s.score.t;
    $('round').textContent = s.phase === 'idle' ? '-' : s.phase === 'over' ? 'Final' : `Round ${s.round}`;
    $('phase').textContent = PHASES[s.phase] ?? s.phase;
    $('phase').className = 'phase ' + s.phase;
    if (s.knife) {
        // Knife round: the host enters the winners' choice in the app; this page only shows it.
        $('round').textContent = s.knife.phase === 'choose' ? `${s.knife.winner} won the knife` : 'Knife round';
        $('phase').textContent = s.knife.phase === 'choose' ? 'Choosing side' : 'Knives only';
        $('phase').className = 'phase knife';
    }
    $('bomb').hidden = !s.bomb.planted;
    $('bomb').textContent = s.bomb.site ? `Bomb planted · ${s.bomb.site}` : 'Bomb planted';

    renderSideNames(s.teamNames);
    renderRounds(s);
    renderAlive($('aliveCt'), s.players.filter((p) => p.team === 'CT' && p.connected));
    renderAlive($('aliveT'), s.players.filter((p) => p.team === 'T' && p.connected));
    renderTeam($('ctBody'), s.players.filter((p) => p.team === 'CT'), s.phase === 'live');
    renderTeam($('tBody'), s.players.filter((p) => p.team === 'T'), s.phase === 'live');

    // Only kills not shown before slide in (the whole list is rebuilt on every update).
    const seen = shownKills;
    shownKills = new Set(s.killFeed.map(killKey));
    const feedItems = [];
    let lastRound;
    for (const k of s.killFeed) {
        if (k.round !== lastRound && k.round !== undefined) {
            const header = el('li', undefined, 'feed-round');
            header.append(el('h3', k.round === null ? 'Warmup' : `Round ${k.round}`));
            feedItems.push(header);
        }
        lastRound = k.round;
        const li = el('li', undefined, seen.has(killKey(k)) || !seen.size ? '' : 'new');
        const attacker = el('span', undefined, 'kill-attacker');
        if (k.flags.includes('attackerinair')) attacker.append(killModifier('attackerinair'));
        attacker.append(el('span', k.attacker, 'who ' + teamClass(k.attackerTeam)));
        li.append(attacker, killDetails(k), el('span', k.victim, 'who ' + teamClass(k.victimTeam)));
        feedItems.push(li);
    }
    $('feed').replaceChildren(...(feedItems.length ? feedItems : [el('li', 'No kills yet', 'muted')]));

    const tf = $('topFragger');
    tf.replaceChildren();
    if (s.topFragger) tf.append(el('span', 'Top fragger', 'label'), el('strong', s.topFragger));
    if (typeof renderSeriesStrip === 'function') renderSeriesStrip();
    // The join card lists bots from this snapshot.
    if (typeof joinInfo !== 'undefined' && joinInfo) renderJoin(joinInfo);
}

/** Series team names on each side ("Pedro" over CT), or the plain side names without a series. */
function renderSideNames(names) {
    for (const [side, full] of [['ct', 'Counter-Terrorists'], ['t', 'Terrorists']]) {
        const key = side === 'ct' ? 'Ct' : 'T';
        const head = $(`sideName${key}`);
        const board = $(`boardName${key}`);
        if (names && names[side]) {
            head.replaceChildren(el('span', names[side], 'team-name'), el('span', side.toUpperCase(), 'side-tag'));
            board.replaceChildren(el('span', names[side], 'team-name'), el('span', side.toUpperCase(), 'side-tag'));
        } else {
            head.textContent = full;
            board.textContent = full;
        }
    }
}

/** One slot per round of regulation (mp_maxrounds, 24 by default), more in overtime; a gap marks the half. */
function renderRounds(s) {
    const played = new Map(s.rounds.map((r) => [r.round, r]));
    const max = s.maxRounds || 24;
    const regulation = Math.max(1, Math.floor(max / 2)) * 2;
    const total = Math.max(regulation, s.rounds.length + (s.phase === 'live' ? 1 : 0));
    const slots = [];
    for (let i = 1; i <= total; i++) {
        const r = played.get(i);
        const slot = el('span', r ? REASON_ICONS[r.reason] ?? '•' : '', 'slot' + (r ? ' ' + teamClass(r.winner) : '') + (i === s.round && s.phase === 'live' ? ' now' : ''));
        slot.title = r ? `Round ${i}: ${r.winner} (${r.reason})` : `Round ${i}`;
        slots.push(slot);
        if (roundGap(i, total, max, s.otMaxRounds || 6)) slots.push(el('span', undefined, i >= regulation ? 'half ot' : 'half'));
    }
    $('rounds').replaceChildren(...slots);
}

function renderAlive(node, players) {
    node.replaceChildren(...players.map((p) => {
        const pip = el('span', undefined, 'pip' + (p.alive ? '' : ' down'));
        pip.title = p.name;
        return pip;
    }));
}

function renderTeam(tbody, players, live) {
    if (!players.length) {
        const tr = el('tr', undefined, 'empty');
        const td = el('td', 'No players');
        td.colSpan = 9;
        tr.append(td);
        tbody.replaceChildren(tr);
        return;
    }
    tbody.replaceChildren(...players.map((p, index) => {
        const tr = el('tr', undefined, p.alive || !live ? '' : 'dead');
        const name = el('td', undefined, 'name');
        const line = el('div', undefined, 'pname');
        const avatar = el('span', undefined, `player-avatar ${teamClass(p.team)} avatar-${index % 5 + 1}`);
        avatar.setAttribute('aria-hidden', 'true');
        line.append(avatar, el('span', p.name, 'n'));
        if (p.bot) line.append(el('span', 'BOT', 'bot'));
        name.append(line);
        if (live && p.health !== null && p.health !== undefined) {
            const hp = el('div', undefined, 'hp');
            const bar = el('i');
            bar.style.width = `${Math.max(0, Math.min(100, p.health ?? 100))}%`;
            if ((p.health ?? 100) < 35) bar.className = 'low';
            hp.append(bar);
            name.append(hp);
        }
        const diff = p.kills - p.deaths;
        tr.append(
            name,
            el('td', p.kills, 'k'),
            el('td', p.deaths),
            el('td', p.assists),
            el('td', diff > 0 ? `+${diff}` : diff, 'opt ' + (diff > 0 ? 'pos' : diff < 0 ? 'neg' : '')),
            el('td', p.adr),
            el('td', `${p.hsPercent}%`, 'opt'),
            el('td', Number.isFinite(p.lanRating) ? p.lanRating.toFixed(2) : '-', 'lan-rating ' + (p.rounds >= 2 ? ratingClass(p.lanRating) : '')),
            el('td', p.money === null || p.money === undefined ? '-' : `$${p.money}`, 'money'),
        );
        return tr;
    }));
}

const ratingClass = (r) => (r === null || r === undefined ? '' : r >= 1.15 ? 'pos' : r < 0.85 ? 'neg' : '');

function setConnected(on) {
    $('conn').className = 'dot' + (on ? ' on' : '');
    $('connText').textContent = on ? 'Connected' : 'Reconnecting...';
}

// Server-Sent Events, with polling as a fallback (some TV browsers lack EventSource).
function connect() {
    if (!('EventSource' in window)) return poll();
    const es = new EventSource('/api/live/stream');
    es.onopen = () => setConnected(true);
    es.onmessage = (e) => render(JSON.parse(e.data));
    // Live radar frames (only sent while the host has the radar on).
    es.addEventListener('radar', (e) => { if (typeof renderRadarFrame === 'function') renderRadarFrame(JSON.parse(e.data)); });
    es.onerror = () => {
        setConnected(false);
        // EventSource reconnects by itself, except after a refusal (too many open pages): poll, then try again.
        if (es.readyState === EventSource.CLOSED) poll(20);
    };
}

/** Reads the scoreboard every 1.5 s: for good, or `times` times before going back to the stream. */
async function poll(times = Infinity) {
    try {
        const res = await fetch('/api/live', { cache: 'no-store' });
        const snapshot = await res.json();
        render(snapshot);
        if (typeof pollRadar === 'function') snapshot.showRadar ? pollRadar() : renderRadarFrame(null);
        setConnected(true);
    } catch {
        setConnected(false);
    }
    setTimeout(() => (times > 1 ? poll(times - 1) : connect()), 1500);
}

connect();
