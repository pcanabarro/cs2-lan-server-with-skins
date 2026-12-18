'use strict';
// Live match page: everything about the match being played (score, controls, restore, series).
// Shown in the sidebar only while the server runs. Uses $, el, api, log, openTab from app.js and
// mapName, restoreRound from matches.js. Player names go through textContent only.

const MAP_HUES = { de_ancient: 140, de_anubis: 38, de_dust2: 32, de_inferno: 12, de_mirage: 45, de_nuke: 200, de_overpass: 160, de_train: 220, de_vertigo: 190, de_cbble: 75, de_cache: 90 };
const mapHue = (map) => MAP_HUES[map] ?? [...String(map)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const paintHostMap = (node, map) => {
    node.style.setProperty('--h', String(mapHue(map)));
    if (map) node.dataset.map = map;
    else delete node.dataset.map;
};
const PHASE_LABELS = { idle: 'Waiting for the map', warmup: 'Warmup', live: 'Live', over: 'Match over' };
const REASON_ICONS = { 'bomb exploded': '✹', 'bomb defused': '✂', elimination: '☠', 'time ran out': '⏱' };

let liveMatch = null;
let liveMatchKey = '';
/** Map on the server right now (for the Veto tab), or null. */
const liveMatchMap = () => (liveMatch?.running && liveMatch.snapshot?.phase !== 'idle' ? liveMatch.snapshot?.map ?? null : null);

async function loadLiveMatch() {
    const data = await api('GET', '/api/live/match').catch(() => null);
    if (!data || !data.success) return;
    liveMatch = data;
    renderLiveNav(data);
    renderHomeOnline();
    if (!$('tab-match').classList.contains('active')) return;
    // Re-render only what changed (the confirm bar and open panels stay).
    const key = JSON.stringify([data.snapshot?.version, data.record?.rounds.length, data.veto, data.running, data.teamNames, data.knife, data.knifeSeries, data.readiness?.state]);
    if (key === liveMatchKey) return;
    liveMatchKey = key;
    renderLiveMatch(data);
}

function renderLiveNav(data) {
    const snap = data.snapshot;
    $('liveNavMap').textContent = snap?.map ? mapName(snap.map) : 'Live match';
    $('liveNavPhase').textContent = snap ? PHASE_LABELS[snap.phase] ?? snap.phase : 'Server on';
    $('liveNav').classList.toggle('is-live', snap?.phase === 'live');
}

function renderLiveMatch(data) {
    const snap = data.snapshot ?? { map: null, phase: 'idle', round: 0, score: { ct: 0, t: 0 }, players: [], rounds: [] };
    const hero = $('mhHero');
    paintHostMap(hero, snap.map);
    $('mhMap').textContent = snap.map ? mapName(snap.map) : 'Loading the map...';
    $('mhPhase').textContent = PHASE_LABELS[snap.phase] ?? snap.phase;
    $('mhPhase').className = `phase-pill ${snap.phase}`;
    $('mhRound').textContent = snap.phase === 'live' ? `Round ${snap.round}` : snap.phase === 'warmup' ? 'Nothing counts until the warmup ends' : '';
    $('mhCt').textContent = snap.score.ct;
    $('mhT').textContent = snap.score.t;
    renderActions(data, snap);
    if (data.knife) $('mhRound').textContent = data.knife.phase === 'choose' ? 'Knife round over' : 'Knife round';
    renderKnife(data);
    for (const id of ['mhEndWarmup', 'mhKnife', 'mhPause', 'mhResume', 'mhRestart']) $(id).disabled = data.readiness?.rconAvailable === false;
    // Before the map answers there is no phase yet: say what the server is doing instead of "Waiting for the map".
    if (!data.snapshot || snap.phase === 'idle') {
        const loading = ({ starting: 'Starting process…', loading: 'Loading map…' })[data.readiness?.state];
        if (loading) $('mhPhase').textContent = loading;
        if (!snap.map) $('mhRound').textContent = 'The map takes ~30s to load. Its messages are in Controls, under Console.';
    }
    $('pageTitle').textContent = snap.map ? `Live match · ${mapName(snap.map)}` : 'Live match';

    renderRoundStrip(snap);
    renderTeams(snap);
    renderRestore(data);
    renderSeries(data);
}

/** Action bar under the score: warmup = how to start; live = pause/resume and restart; over = play again. */
function renderActions(data, snap) {
    // During a knife round its own bar has the choices.
    const phase = data.knife ? 'knife' : snap.phase;
    const warmup = phase === 'warmup';
    $('mhBar').hidden = !['warmup', 'live', 'over'].includes(phase);
    $('mhEndWarmup').hidden = !warmup;
    $('mhKnife').hidden = !warmup;
    $('mhPausePair').hidden = phase !== 'live';
    $('mhRestart').hidden = phase !== 'live' && phase !== 'over';
    if (phase !== 'live' && phase !== 'over') $('mhConfirm').hidden = true;
    // The knife round is the main action when this series map was set to "knife round" in the veto.
    $('mhKnife').className = `btn ${data.knifeSeries ? 'btn-primary' : 'btn-secondary'}`;
    $('mhEndWarmup').className = `btn ${data.knifeSeries ? 'btn-secondary' : 'btn-primary'}`;
    $('mhHint').textContent = warmup
        ? (data.knifeSeries ? 'This map starts with a knife round to decide the sides.' : 'Everyone in? Start the match, or play a knife round for the sides first.')
        : phase === 'live' ? 'A pause starts at the next freeze time.' : 'Match over. Restart plays this map again from 0:0.';
}

function renderRoundStrip(snap) {
    const played = new Map(snap.rounds.map((r) => [r.round, r]));
    // Match length from the server (mp_maxrounds / mp_overtime_maxrounds), MR12 by default.
    const half = Math.max(1, Math.floor((snap.maxRounds || 24) / 2));
    const otHalf = Math.max(1, Math.floor((snap.otMaxRounds || 6) / 2));
    const total = Math.max(half * 2, snap.rounds.length + (snap.phase === 'live' ? 1 : 0));
    const slots = [];
    for (let i = 1; i <= total; i++) {
        const r = played.get(i);
        const s = el('span', r ? REASON_ICONS[r.reason] ?? '•' : '', 'slot' + (r ? (r.winner === 'CT' ? ' ct' : r.winner === 'T' ? ' t' : '') : '') + (snap.phase === 'live' && i === snap.round ? ' now' : ''));
        s.title = r ? `Round ${i}: ${r.winner} (${r.reason})` : `Round ${i}`;
        slots.push(s);
        if (i < total && (i === half || (i >= half * 2 && (i - half * 2) % otHalf === 0))) slots.push(el('span', undefined, i >= half * 2 ? 'half ot' : 'half'));
    }
    $('mhRounds').replaceChildren(...slots);
}

function renderTeams(snap) {
    // Series team names on their current side (from the veto), else the plain side names.
    const names = liveMatch?.teamNames;
    $('mhNameCt').textContent = names ? `${names.ct} · CT` : 'Counter-Terrorists';
    $('mhNameT').textContent = names ? `${names.t} · T` : 'Terrorists';
    for (const [team, body] of [['CT', 'mhCtBody'], ['T', 'mhTBody']]) {
        const players = snap.players.filter((p) => p.team === team && p.connected);
        $(body).replaceChildren(...(players.length ? players.map((p) => {
            const tr = el('tr', undefined, p.alive || snap.phase !== 'live' ? '' : 'dead');
            const name = el('td', p.name, 'name');
            if (p.bot) name.append(el('span', 'BOT', 'bot-tag'));
            tr.append(name, el('td', String(p.kills), 'k'), el('td', String(p.deaths)), el('td', String(p.assists)), el('td', String(p.adr)), el('td', `${p.hsPercent}%`));
            tr.append(el('td', Number.isFinite(p.lanRating) ? p.lanRating.toFixed(2) : '-', 'lan-rating'));
            return tr;
        }) : [(() => {
            const tr = el('tr', undefined, 'empty');
            const td = el('td', 'No players');
            td.colSpan = 7;
            tr.append(td);
            return tr;
        })()]));
    }
}

function renderRestore(data) {
    const grid = $('mhRestoreGrid');
    const rec = data.record;
    if (!rec || !rec.rounds.length) {
        const why = data.snapshot?.phase === 'warmup' ? 'Restore points start after the warmup: CS2 does not save rounds during warmup.'
            : rec && rec.source === 'log' ? 'CS2 wrote no round backups for this match, so there is nothing to restore.'
            : 'The first restore point is saved when the first round ends.';
        grid.replaceChildren(el('p', why, 'muted'));
        return;
    }
    grid.replaceChildren(...[...rec.rounds].reverse().map((r, i) => {
        const item = el('div', undefined, 'round' + (i === 0 ? ' last' : ''));
        item.append(el('strong', `R${r.round + 1}`), el('span', `${r.score ? `${r.score.team1}:${r.score.team2} · ` : ''}${fmtTime(r.time)}`, 'muted'));
        const restore = el('button', 'Restore', 'btn btn-secondary btn-sm');
        restore.addEventListener('click', () => restoreRound(rec, r));
        item.append(restore);
        return item;
    }));
}

const teamName = (v, i) => v.teams[i];

/** Series: score, map results, what comes next. The host can fix any result. */
function renderSeries(data) {
    const box = $('mhSeries');
    const v = data.veto;
    renderSeriesBanner(data);
    if (!v) {
        const p = el('p', 'No finished veto. Run one in the Veto tab: you ban and pick for both teams, friends follow it on their page, and the series shows up here.', 'muted');
        const go = el('button', 'Open the veto', 'btn btn-secondary btn-sm');
        go.addEventListener('click', () => openTab('tab-veto'));
        box.replaceChildren(p, go);
        return;
    }
    const pr = v.progress;
    const current = data.snapshot?.map;
    const head = el('div', undefined, 'series-head');
    const score = el('div', undefined, 'series-score');
    score.append(el('span', teamName(v, 0), 'sa'), el('strong', `${pr.wins[0]} – ${pr.wins[1]}`), el('span', teamName(v, 1), 'sb'));
    const won = seriesWinnerText(v, pr);
    const played = v.series.filter((s) => s.result).length;
    head.append(score, el('span', won ?? (v.format === 'selected' ? `Selected · ${played} of ${v.series.length} played` : `${vetoFormatLabel(v.format)} · first to ${pr.needed}`), won ? 'series-won' : 'muted'));

    const list = el('ol', undefined, 'series-list');
    v.series.forEach((s, i) => list.append(seriesRow(v, s, i, current)));
    box.replaceChildren(head, list);
}

/** "Team A pick", or how a map without a pick got in the series (decider, drawn, selected in order). */
function seriesPickLabel(v, s, lower) {
    const text = s.pickedBy !== null ? `${teamName(v, s.pickedBy)} pick` : v.mode === 'ordered' ? 'In order' : v.mode === 'random' ? 'Drawn' : 'Decider';
    return lower && s.pickedBy === null ? text.toLowerCase() : text;
}

/** Series result line: "Team A wins the series"; with Selected, who won more maps (or a tie) once all are played. */
function seriesWinnerText(v, pr) {
    if (v.format !== 'selected') return pr.winner !== null ? `${teamName(v, pr.winner)} wins the series` : null;
    if (!pr.complete) return null;
    return pr.winner !== null ? `${teamName(v, pr.winner)} won more maps` : `All maps played · tie ${pr.wins[0]} – ${pr.wins[1]}`;
}

function seriesRow(v, s, i, current) {
    const pr = v.progress;
    const r = s.result;
    const playing = !r && s.map === current;
    // Selected plays every map: nothing is ever "not needed".
    const state = r ? 'done' : playing ? 'playing' : pr.winner !== null && v.format !== 'selected' ? 'skip' : i === pr.next ? 'next' : 'later';
    const li = el('li', undefined, `series-row ${state}`);
    paintHostMap(li, s.map);
    const info = el('div');
    const side = s.startsCt !== null ? `${teamName(v, s.startsCt)} starts CT${s.knife ? ' (knife)' : ''}` : s.knife ? 'knife round for sides' : 'side to be chosen';
    info.append(el('span', `Map ${i + 1}`, 'series-n'), el('strong', mapName(s.map)),
        el('span', `${seriesPickLabel(v, s)} · ${side}`, 'muted'));
    li.append(info);
    const right = el('div', undefined, 'series-right');
    if (r && r.winner !== null) {
        const res = el('div', undefined, 'series-result');
        res.append(el('strong', `${teamName(v, r.winner)} won`), el('span', `${r.score[r.winner]} – ${r.score[1 - r.winner]}${r.source === 'manual' ? ' · set by host' : ''}`, 'muted'));
        right.append(res, fixMenu(v, i, li));
    } else if (r) {
        const ask = el('div', undefined, 'series-result');
        ask.append(el('strong', 'Who won?'), el('span', `Ended ${r.score[0]}–${r.score[1]} (CT–T): sides came from a knife round`, 'muted'));
        right.append(ask, resultButtons(v, i));
    } else if (playing) {
        right.append(el('span', 'Playing', 'live-tag'), fixMenu(v, i, li));
    } else if (state === 'skip') {
        right.append(el('span', 'Not needed', 'muted'));
    } else {
        if (state === 'next') right.append(el('span', 'Up next', 'next-tag'));
        right.append(loadButton(i, state === 'next'), fixMenu(v, i, li));
    }
    li.append(right);
    return li;
}

function loadButton(i, primary) {
    const load = el('button', 'Load on server', `btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}`);
    load.title = 'Sets the team names and changes the server to this map';
    load.addEventListener('click', async () => {
        load.disabled = true;
        const r = await api('POST', '/api/live/series/load', { index: i }).catch(() => ({ error: 'Backend not reachable' }));
        log(r.message ?? r.error, r.success ? 'success' : 'error');
        load.textContent = r.success ? 'Loading...' : 'Failed';
        setTimeout(() => { load.disabled = false; load.textContent = 'Load on server'; }, 4000);
    });
    return load;
}

function resultButtons(v, i, withClear) {
    const box = el('div', undefined, 'result-btns');
    const opts = [[0, `${teamName(v, 0)} won`], [1, `${teamName(v, 1)} won`]];
    if (withClear) opts.push(['clear', 'Clear']);
    for (const [winner, label] of opts) {
        const b = el('button', label, 'btn btn-secondary btn-sm');
        b.addEventListener('click', async () => {
            const r = await api('POST', '/api/live/series/result', { index: i, winner }).catch(() => ({ error: 'Backend not reachable' }));
            if (!r.success) log(r.error ?? 'Could not save the result', 'error');
            liveMatchKey = '';
            loadLiveMatch();
            if (typeof loadVeto === 'function') loadVeto();
        });
        box.append(b);
    }
    return box;
}

/** Small "Set result" toggle: opens the winner buttons inside the row. */
function fixMenu(v, i, li) {
    const b = el('button', v.series[i].result ? 'Fix' : 'Set result', 'btn btn-ghost btn-sm');
    b.title = 'Set or fix the result by hand';
    b.addEventListener('click', () => {
        const open = li.querySelector('.result-btns');
        if (open) return open.remove();
        li.append(resultButtons(v, i, Boolean(v.series[i].result)));
    });
    return b;
}

/** Above the tabs: series score and the next map once the current one is over. */
function renderSeriesBanner(data) {
    const banner = $('mhSeriesBanner');
    const v = data.veto;
    if (!v) return (banner.hidden = true);
    const pr = v.progress;
    banner.hidden = false;
    const parts = [el('span', `${teamName(v, 0)} ${pr.wins[0]} – ${pr.wins[1]} ${teamName(v, 1)}`, 'sb-score')];
    const won = v.format === 'selected' ? seriesWinnerText(v, pr) : pr.winner !== null ? `${teamName(v, pr.winner)} wins the ${vetoFormatLabel(v.format)}` : null;
    if (won) {
        parts.push(el('span', won, 'series-won'));
    } else if (pr.next !== null) {
        const next = v.series[pr.next];
        if (next.map !== data.snapshot?.map) {
            parts.push(el('span', `Up next: Map ${pr.next + 1} · ${mapName(next.map)}`), loadButton(pr.next, true));
        } else {
            parts.push(el('span', `Playing Map ${pr.next + 1} · ${mapName(next.map)}`, 'muted'));
        }
    }
    const open = el('button', 'Series', 'btn btn-ghost btn-sm');
    open.addEventListener('click', () => document.querySelector('#mhNav [data-v=series]').click());
    parts.push(el('span', undefined, 'spacer'), open);
    banner.replaceChildren(...parts);
}

// ---------- knife round (the choice exists only here: the panel answers on the host PC alone) ----------
let knifePick = { team: null, choice: null };

function renderKnife(data) {
    const bar = $('mhKnifeBar');
    const k = data.knife;
    if (!k) {
        knifePick = { team: null, choice: null };
        bar.hidden = true;
        return;
    }
    bar.hidden = false;
    const cancel = el('button', 'Cancel', 'btn btn-ghost btn-sm');
    cancel.title = 'Back to warmup with the normal settings';
    cancel.addEventListener('click', () => knifeCall('/api/live/knife/cancel'));
    if (k.phase !== 'choose') {
        bar.className = 'knife-bar running';
        bar.replaceChildren(el('strong', 'Knife round'), el('span', k.phase === 'starting' ? 'Starting… knives only, no money.' : 'In progress: when it ends the server pauses and the winners choose their side here.', 'muted'), el('span', undefined, 'spacer'), cancel);
        return;
    }
    const series = data.knifeSeries;
    const side = k.winner;
    const other = side === 'CT' ? 'T' : 'CT';
    bar.className = 'knife-bar choose';
    const rows = [];
    const head = el('div', undefined, 'kb-head');
    head.append(el('strong', `${side} won the knife round`), el('span', 'The server is paused. Ask the winners, then confirm.', 'muted'), el('span', undefined, 'spacer'), cancel);
    rows.push(head);
    const pickRow = (label, options, key) => {
        const row = el('div', undefined, 'kb-row');
        row.append(el('span', label, 'kb-label'));
        for (const [value, text] of options) {
            const b = el('button', text, 'btn btn-sm ' + (knifePick[key] === value ? 'btn-primary' : 'btn-secondary'));
            b.addEventListener('click', () => { knifePick[key] = value; renderKnife(data); });
            row.append(b);
        }
        return row;
    };
    if (series) rows.push(pickRow(`Who was on ${side}?`, [[0, series.teams[0]], [1, series.teams[1]]], 'team'));
    rows.push(pickRow('They choose', [['stay', `Stay ${side}`], ['switch', `Switch to ${other}`]], 'choice'));
    const ready = knifePick.choice && (!series || knifePick.team !== null);
    const confirm = el('button', 'Confirm · start the match', 'btn btn-primary btn-sm');
    confirm.disabled = !ready;
    if (ready) {
        const winner = series ? series.teams[knifePick.team] : `The ${side} team`;
        const ends = knifePick.choice === 'stay' ? side : other;
        rows.push(el('p', `${winner} starts ${ends}${series ? `, ${series.teams[1 - knifePick.team]} starts ${ends === 'CT' ? 'T' : 'CT'}` : ''}. The match restarts from 0:0.`, 'kb-summary'));
    }
    confirm.addEventListener('click', () => knifeCall('/api/live/knife/choose', { choice: knifePick.choice, team: knifePick.team }));
    const foot = el('div', undefined, 'kb-row');
    foot.append(confirm);
    rows.push(foot);
    bar.replaceChildren(...rows);
}

async function knifeCall(url, body) {
    const r = await api('POST', url, body ?? {}).catch(() => ({ error: 'Backend not reachable' }));
    log(r.message ?? r.error ?? 'Done', r.success ? 'success' : 'error');
    liveMatchKey = '';
    setTimeout(loadLiveMatch, 600);
}

$('mhKnife').addEventListener('click', () => knifeCall('/api/live/knife/start'));
$('ctlKnife').addEventListener('click', () => knifeCall('/api/live/knife/start'));

// ---------- actions ----------
async function liveCommand(button, command, done) {
    const label = button.textContent;
    button.disabled = true;
    log(`> ${command}`);
    const r = await api('POST', '/api/rcon', { command }).catch(() => ({ error: 'Backend not reachable' }));
    log(r.success ? (r.response?.trim() || 'Command executed successfully') : r.error ?? 'Command failed', r.success ? 'success' : 'error');
    button.textContent = r.success ? done : 'Failed';
    setTimeout(() => { button.textContent = label; button.disabled = false; }, 2500);
    setTimeout(loadLiveMatch, 1500);
}

$('mhPause').addEventListener('click', () => liveCommand($('mhPause'), 'mp_pause_match', 'Pausing at freeze time'));
$('mhResume').addEventListener('click', () => liveCommand($('mhResume'), 'mp_unpause_match', 'Resumed'));
$('mhEndWarmup').addEventListener('click', () => liveCommand($('mhEndWarmup'), 'mp_warmup_end', 'Starting...'));
let restartTimer = null;
$('mhRestart').addEventListener('click', () => {
    $('mhConfirm').hidden = false;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => ($('mhConfirm').hidden = true), 10000);
});
$('mhRestartNo').addEventListener('click', () => ($('mhConfirm').hidden = true));
$('mhRestartYes').addEventListener('click', () => {
    $('mhConfirm').hidden = true;
    liveCommand($('mhRestart'), 'mp_restartgame 1', 'Restarting');
});
document.querySelectorAll('#mhNav button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#mhNav button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.mh-panel').forEach((p) => (p.hidden = p.dataset.panel !== b.dataset.v));
}));

tabLoaders['tab-match'] = () => {
    liveMatchKey = '';
    loadLiveMatch();
};
// Fast while the page is open, slow otherwise (keeps the sidebar label current).
let liveTick = 0;
setInterval(() => {
    liveTick++;
    if (document.hidden) return;
    if ($('tab-match').classList.contains('active') || (!$('liveNav').hidden && liveTick % 3 === 0)) loadLiveMatch();
}, 2000);
loadLiveMatch();

// Stop server: straight away outside a match, with a confirmation while one is being played.
$('mhStop').addEventListener('click', () => {
    if (liveMatch?.snapshot?.phase === 'live') $('mhStopConfirm').hidden = false;
    else stopServer();
});
$('mhStopYes').addEventListener('click', () => { $('mhStopConfirm').hidden = true; stopServer(); });
$('mhStopNo').addEventListener('click', () => { $('mhStopConfirm').hidden = true; });
