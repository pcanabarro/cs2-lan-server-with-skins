'use strict';
// Matches tab: archived matches (round backups) with their demos. Uses $, api, el, log, tabLoaders from app.js.
// Everything is rendered with textContent: player names come from the game.

const MAP_NAMES = {
    de_mirage: 'Mirage', de_inferno: 'Inferno', de_dust2: 'Dust II', de_nuke: 'Nuke', de_overpass: 'Overpass',
    de_vertigo: 'Vertigo', de_ancient: 'Ancient', de_anubis: 'Anubis', de_train: 'Train',
};
const openMatches = new Set();

function mapName(map) {
    return MAP_NAMES[map] ?? map.replace(/^[a-z]+_/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function fmtDate(ms) {
    return new Date(ms).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function fmtTime(ms) {
    return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function fmtSize(bytes) {
    return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

function fmtDuration(sec) {
    return sec >= 3600 ? `${Math.floor(sec / 3600)}h${String(Math.round((sec % 3600) / 60)).padStart(2, '0')}` : `${Math.max(1, Math.round(sec / 60))} min`;
}

// ---------- filters ----------
const filters = { player: '', map: '', period: 'all', from: '', to: '', withDemo: false, showTests: false };

function dayStart(value) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
}

/** [from, to) in ms for the selected period, or null for any date. */
function periodRange() {
    if (filters.period === 'custom') {
        const from = filters.from ? dayStart(filters.from) : -Infinity;
        const to = filters.to ? dayStart(filters.to) + 86400000 : Infinity;
        return [from, to];
    }
    if (filters.period === 'all') return null;
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    return [start - (Number(filters.period) - 1) * 86400000, Infinity];
}

function inPeriod(time) {
    const range = periodRange();
    return !range || (time >= range[0] && time < range[1]);
}

function matchPasses(m) {
    if (filters.map && m.map !== filters.map) return false;
    if (!inPeriod(m.startedAt)) return false;
    if (filters.withDemo && m.demos.length === 0) return false;
    if (filters.player && !m.players.some((p) => p.name.toLowerCase().includes(filters.player))) return false;
    return true;
}

function demoPasses(d) {
    if (!filters.showTests && d.test) return false;
    if (filters.map && d.map !== filters.map) return false;
    return inPeriod(d.time);
}

function filtersActive() {
    return Boolean(filters.player || filters.map || filters.period !== 'all' || filters.withDemo || filters.showTests);
}

function readFilters() {
    filters.player = $('fPlayer').value.trim().toLowerCase();
    filters.map = $('fMap').value;
    filters.period = $('fPeriod').value;
    filters.from = $('fFrom').value;
    filters.to = $('fTo').value;
    filters.withDemo = $('fWithDemo').checked;
    filters.showTests = $('fShowTests').checked;
    $('fDates').hidden = filters.period !== 'custom';
    $('fClear').hidden = !filtersActive();
    renderMatches();
}

function clearFilters() {
    $('fPlayer').value = '';
    $('fMap').value = '';
    $('fPeriod').value = 'all';
    $('fFrom').value = '';
    $('fTo').value = '';
    $('fWithDemo').checked = false;
    $('fShowTests').checked = false;
    readFilters();
}

function fillMapFilter(data) {
    const maps = new Set([...data.matches.map((m) => m.map), ...data.otherDemos.map((d) => d.map).filter(Boolean)]);
    const current = $('fMap').value;
    $('fMap').replaceChildren(el('option', 'All maps'), ...[...maps].sort((a, b) => mapName(a).localeCompare(mapName(b))).map((m) => {
        const o = el('option', mapName(m));
        o.value = m;
        return o;
    }));
    $('fMap').firstChild.value = '';
    $('fMap').value = maps.has(current) ? current : '';
}

function teamTable(players) {
    const table = el('table');
    const head = el('tr');
    ['Player', 'K', 'D', 'A'].forEach((h) => head.append(el('th', h)));
    table.append(head);
    [...players].sort((a, b) => b.kills - a.kills).forEach((p) => {
        const tr = el('tr', undefined, filters.player && p.name.toLowerCase().includes(filters.player) ? 'hit' : '');
        tr.append(el('td', p.name), el('td', String(p.kills)), el('td', String(p.deaths)), el('td', String(p.assists)));
        table.append(tr);
    });
    return table;
}

/** "28 min · 218 MB", or "218 MB" when the recording was cut (no duration in the file). */
function demoDetails(d) {
    return d.durationSec !== null ? `${fmtDuration(d.durationSec)} · ${fmtSize(d.size)}` : fmtSize(d.size);
}

function demoTags(d) {
    const tags = [];
    if (d.test) tags.push(el('span', 'TEST', 'demo-tag test'));
    if (!d.complete) {
        const cut = el('span', 'CUT', 'demo-tag cut');
        cut.title = 'The recording was not closed: the server stopped or crashed (or is still recording). It still plays up to that point.';
        tags.push(cut);
    }
    return tags;
}

function demoLink(d, label) {
    const a = el('a', label ?? `Demo ${fmtTime(d.time)} · ${demoDetails(d)}`, 'btn btn-secondary btn-sm');
    a.href = `/download/demo/${encodeURIComponent(d.name)}`;
    a.title = d.name;
    a.append(...demoTags(d).filter((t) => !t.classList.contains('test')));
    return a;
}

async function restoreRound(match, round) {
    const ok = confirm(
        `Restore ${mapName(match.map)} at round ${round.round + 1} (score ${round.score?.team1 ?? '?'}:${round.score?.team2 ?? '?'})?\n\n` +
        `The server must be running on ${match.map}. The current round is replaced for everyone.`,
    );
    if (!ok) return;
    const r = await api('POST', `/api/matches/${encodeURIComponent(match.id)}/restore`, { round: round.round }).catch(() => ({ error: 'Backend not reachable' }));
    log(r.message ?? r.error, r.success ? 'success' : 'error');
    alert(r.message ?? r.error);
}

// ---------- delete (two steps: the trash opens a confirm bar, the bar deletes) ----------

function trashIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v8h2v-8h-2zm4 0v8h2v-8h-2z');
    path.setAttribute('fill', 'currentColor');
    svg.append(path);
    return svg;
}

/**
 * Trash button for a card. Clicking it only opens a confirm bar inside the card; the bar's buttons
 * do the deleting. The bar closes by itself after 10 s.
 * options: [{ label, danger, run }]
 */
function trashButton(card, question, options) {
    const btn = el('button', undefined, 'icon-btn trash');
    btn.type = 'button';
    btn.title = 'Delete';
    btn.setAttribute('aria-label', 'Delete');
    btn.append(trashIcon());
    btn.addEventListener('click', () => openConfirm(card, question, options));
    return btn;
}

/**
 * Confirm bar: the options run only from here, and it closes by itself after 10 s.
 * In a match card it sits above the action bar (where the trash is); for a demo row (<li>) it is
 * a new row right below it.
 */
function openConfirm(card, question, options) {
    if (card.classList.contains('confirming')) return;
    const isRow = card.tagName === 'LI';
    const bar = el(isRow ? 'li' : 'div', undefined, 'confirm-bar' + (isRow ? ' row' : ''));
    bar.append(el('span', question));
    let timer = null;
    const close = () => {
        clearTimeout(timer);
        bar.remove();
        card.classList.remove('confirming');
    };
    for (const o of options) {
        const b = el('button', o.label, 'btn btn-sm ' + (o.danger ? 'btn-danger' : 'btn-secondary'));
        b.type = 'button';
        b.addEventListener('click', async () => {
            bar.querySelectorAll('button').forEach((x) => (x.disabled = true));
            await o.run();
            close();
        });
        bar.append(b);
    }
    const cancel = el('button', 'Cancel', 'btn btn-secondary btn-sm');
    cancel.type = 'button';
    cancel.addEventListener('click', close);
    bar.append(cancel);
    card.classList.add('confirming');
    const actions = card.querySelector(':scope > .match-actions');
    if (isRow) card.after(bar);
    else if (actions) actions.before(bar);
    else card.querySelector('.match-head').after(bar);
    timer = setTimeout(close, 10000);
}

// ---------- live match controls ----------

async function matchCommand(button, command, done) {
    const label = button.textContent;
    button.disabled = true;
    const r = await api('POST', '/api/rcon', { command }).catch(() => ({ error: 'Backend not reachable' }));
    log(`> ${command}`);
    log(r.success ? (r.response?.trim() || 'Command executed successfully') : r.error ?? 'Command failed', r.success ? 'success' : 'error');
    button.textContent = r.success ? done : 'Failed';
    setTimeout(() => {
        button.textContent = label;
        button.disabled = false;
    }, 2500);
    if (!r.success) alert(r.error ?? 'Command failed');
}

/** Pause / resume / restart, shown on the card of the match being played. */
function liveControls(card) {
    const bar = el('div', undefined, 'live-controls');
    bar.append(el('span', 'Match controls', 'muted'));
    const pause = el('button', 'Pause', 'btn btn-secondary btn-sm');
    pause.title = 'Pauses at the next freeze time (mp_pause_match)';
    pause.addEventListener('click', () => matchCommand(pause, 'mp_pause_match', 'Pausing at freeze time'));
    const resume = el('button', 'Resume', 'btn btn-secondary btn-sm');
    resume.title = 'mp_unpause_match';
    resume.addEventListener('click', () => matchCommand(resume, 'mp_unpause_match', 'Resumed'));
    const restart = el('button', 'Restart match', 'btn btn-secondary btn-sm');
    restart.title = 'mp_restartgame 1: score, money and stats go back to zero';
    restart.addEventListener('click', () => openConfirm(card, 'Restart the match for everyone? Score, money and stats go back to 0:0.', [
        { label: 'Restart match', danger: true, run: () => matchCommand(restart, 'mp_restartgame 1', 'Restarting') },
    ]));
    bar.append(pause, resume, restart);
    return bar;
}

async function deleteMatch(m, withDemos) {
    const r = await api('DELETE', `/api/matches/${encodeURIComponent(m.id)}`, { demos: withDemos }).catch(() => ({ error: 'Backend not reachable' }));
    log(r.message ?? r.error, r.success ? 'success' : 'error');
    if (!r.success) alert(r.message ?? r.error);
    openMatches.delete(m.id);
    await loadMatches();
}

async function deleteDemo(d) {
    const r = await api('DELETE', `/api/demos/${encodeURIComponent(d.name)}`).catch(() => ({ error: 'Backend not reachable' }));
    log(r.message ?? r.error, r.success ? 'success' : 'error');
    if (!r.success) alert(r.message ?? r.error);
    await loadMatches();
}

async function setDemoValid(d, valid) {
    const r = await api('POST', `/api/demos/${encodeURIComponent(d.name)}/valid`, { valid }).catch(() => ({ error: 'Backend not reachable' }));
    log(r.message ?? r.error, r.success ? 'success' : 'error');
    await loadMatches();
}

/** A demo the host marked as a real match: no stats (no backups, no log), just map, time and the demo. */
function renderDemoMatch(d) {
    const card = el('article', undefined, 'match');
    const head = el('div', undefined, 'match-head');
    const map = d.map ?? parseMapFromDemo(d.name);
    head.append(el('div', mapName(map).slice(0, 2).toUpperCase(), 'map-icon'));
    const info = el('div');
    info.append(el('div', mapName(map), 'match-title'));
    const meta = el('div', `${fmtDate(d.time)}${d.durationSec !== null ? ` · ${fmtDuration(d.durationSec)}` : ''} · from the demo only (no stats, no restore points)`, 'match-meta');
    info.append(meta);
    head.append(info);
    card.append(head);
    const actions = el('div', undefined, 'match-actions');
    actions.append(demoLink(d, `Download demo · ${demoDetails(d)}`), el('span', undefined, 'spacer'));
    const unmark = el('button', 'Not a match', 'btn btn-secondary btn-sm');
    unmark.title = 'Move it back to the demo list';
    unmark.addEventListener('click', () => setDemoValid(d, false));
    actions.append(unmark, trashButton(card, `Delete the demo file (${fmtSize(d.size)})? This cannot be undone.`, [
        { label: 'Delete demo', danger: true, run: () => deleteDemo(d) },
    ]));
    card.append(actions);
    return card;
}

/** Live match before its first round ends: nothing saved yet. */
function renderPendingLive(live) {
    const card = el('article', undefined, 'match is-live');
    const head = el('div', undefined, 'match-head');
    head.append(el('div', mapName(live.map).slice(0, 2).toUpperCase(), 'map-icon'));
    const info = el('div');
    const title = el('div', mapName(live.map), 'match-title');
    title.append(el('span', 'LIVE', 'live-tag'));
    info.append(title, el('div', `Round ${live.round} · saved here when the round ends`, 'match-meta'));
    const score = el('div', `${live.score.ct} : ${live.score.t}`, 'match-score');
    score.append(el('small', 'CT · T'));
    head.append(info, score);
    card.append(head, liveControls(card));
    return card;
}

function renderMatch(m) {
    const isLive = matchData.liveId === m.id;
    const fromLog = m.source === 'log';
    const [labelA, labelB] = m.teamLabels ?? ['Team A', 'Team B'];
    const card = el('article', undefined, 'match' + (openMatches.has(m.id) ? ' open' : '') + (isLive ? ' is-live' : ''));
    const last = m.rounds[m.rounds.length - 1];
    const played = last ? last.round : 0;
    const minutes = Math.max(1, Math.round((m.lastAt - m.startedAt) / 60000));

    // Header: map, date, score.
    const head = el('div', undefined, 'match-head');
    head.append(el('div', mapName(m.map).slice(0, 2).toUpperCase(), 'map-icon'));
    const info = el('div');
    const title = el('div', mapName(m.map), 'match-title');
    if (isLive) title.append(el('span', 'LIVE', 'live-tag'));
    info.append(title);
    const first = m.rounds[0]?.round ?? 0;
    const roundsPlayed = fromLog ? m.score.team1 + m.score.team2 : played;
    const meta = el('div', `${fmtDate(m.startedAt)} · ${roundsPlayed} rounds · ${minutes} min`, 'match-meta');
    if (fromLog) {
        const note = el('span', ' · no restore points', 'muted');
        note.title = 'CS2 wrote no round backups for this match, so the stats come from the server log and there is nothing to restore.';
        meta.append(note);
    }
    // Rounds played before the app was archiving are gone: say which ones were saved.
    if (first > 0) meta.append(` · restore points R${first + 1}-R${played + 1} only`);
    // Rounds take ~2 min: a long pause between two saved rounds usually means the server went down.
    if (m.rounds.some((r, i) => i > 1 && r.time - m.rounds[i - 1].time > 8 * 60000)) {
        meta.append(' · ', el('span', 'interrupted (crash or long pause)', 'crash'));
    }
    info.append(meta);
    const score = el('div', `${m.score.team1} : ${m.score.team2}`, 'match-score');
    score.append(el('small', `${labelA} · ${labelB}`));
    const demoBytes = m.demos.reduce((sum, d) => sum + d.size, 0);
    const options = [{ label: m.demos.length ? 'Delete match, keep demo' : 'Delete match', danger: true, run: () => deleteMatch(m, false) }];
    if (m.demos.length) options.push({ label: `Delete match + demo (${fmtSize(demoBytes)})`, danger: true, run: () => deleteMatch(m, true) });
    const question = isLive ? 'This match is being played: delete what was saved so far? It will not be saved again.' : 'Delete this match from the history? This cannot be undone.';
    head.append(info, score);
    const trash = trashButton(card, question, options);
    card.append(head);
    if (isLive) card.append(liveControls(card));

    // Players per team (from the last backup).
    if (m.players.length) {
        const teams = el('div', undefined, 'match-teams');
        for (const [team, label] of [[1, labelA], [2, labelB]]) {
            const box = el('div', undefined, 'match-team');
            box.append(el('h3', label), teamTable(m.players.filter((p) => p.team === team)));
            teams.append(box);
        }
        card.append(teams);
    }

    // Actions: demos + rounds toggle.
    const actions = el('div', undefined, 'match-actions');
    if (m.demos.length === 0) actions.append(el('span', 'No demo for this match', 'muted'));
    m.demos.forEach((d) => actions.append(demoLink(d, m.demos.length === 1 ? `Download demo · ${demoDetails(d)}` : undefined)));
    actions.append(el('span', undefined, 'spacer'), trash);
    if (m.rounds.length === 0) {
        card.append(actions);
        return card;
    }
    const toggle = el('button', openMatches.has(m.id) ? 'Hide rounds' : `Rounds (${m.rounds.length})`, 'btn btn-secondary btn-sm');
    toggle.addEventListener('click', () => {
        const open = card.classList.toggle('open');
        if (open) openMatches.add(m.id);
        else openMatches.delete(m.id);
        toggle.textContent = open ? 'Hide rounds' : `Rounds (${m.rounds.length})`;
    });
    actions.append(toggle);
    card.append(actions);

    // Round backups: restore resumes at round + 1.
    const rounds = el('div', undefined, 'rounds');
    rounds.append(el('p', 'Restoring a backup resumes the match at the start of that round, with the money and score players had.', 'hint'));
    const grid = el('div', undefined, 'round-grid');
    grid.style.marginTop = '10px';
    [...m.rounds].reverse().forEach((r, i) => {
        const item = el('div', undefined, 'round' + (i === 0 ? ' last' : ''));
        item.append(el('strong', `R${r.round + 1}`));
        item.append(el('span', `${r.score ? `${r.score.team1}:${r.score.team2} · ` : ''}${fmtTime(r.time)}`, 'muted'));
        const restore = el('button', 'Restore', 'btn btn-secondary btn-sm');
        restore.addEventListener('click', () => restoreRound(m, r));
        const dl = el('a', '⬇', 'btn btn-secondary btn-sm');
        dl.href = `/download/backup/${encodeURIComponent(m.id)}/${r.round}`;
        dl.title = 'Download backup file';
        item.append(restore, dl);
        grid.append(item);
    });
    rounds.append(grid);
    card.append(rounds);
    return card;
}

let matchesLoading = false;
let showAllDemos = false;
const OTHER_DEMOS_PREVIEW = 8;

let matchData = null;

function renderMatches() {
    if (!matchData) return;
    const list = $('matchList');
    const matches = matchData.matches.filter(matchPasses);
    const validDemos = matchData.otherDemos.filter((d) => d.valid);
    const demoMatches = filters.player ? [] : validDemos.filter(demoPasses);
    const demos = matchData.otherDemos.filter((d) => !d.valid && demoPasses(d));
    const total = matchData.matches.length + validDemos.length;
    const shownCount = matches.length + demoMatches.length;
    const pendingLive = matchData.live && !matchData.liveId ? matchData.live : null;
    const hiddenTests = matchData.otherDemos.filter((d) => d.test && !d.valid).length;
    $('fCount').textContent = filtersActive() ? `${shownCount} of ${total} matches` : `${total} matches`;

    const cards = [
        ...matches.map((m) => ({ time: m.startedAt, node: () => renderMatch(m) })),
        ...demoMatches.map((d) => ({ time: d.time, node: () => renderDemoMatch(d) })),
    ].sort((a, b) => b.time - a.time).map((c) => c.node());
    if (pendingLive) cards.unshift(renderPendingLive(pendingLive));
    if (cards.length) {
        list.replaceChildren(...cards);
    } else if (total === 0) {
        list.replaceChildren(el('p', 'No matches yet. Competitive and wingman matches show up here after the first round.', 'muted'));
    } else {
        list.replaceChildren(el('p', 'No match fits these filters.', 'muted'));
    }

    // Other demos: no players to filter by, so a player search hides them.
    $('otherDemosCard').hidden = Boolean(filters.player) || demos.length === 0;
    const shown = showAllDemos ? demos : demos.slice(0, OTHER_DEMOS_PREVIEW);
    const items = shown.map((d) => {
        const li = el('li', undefined, d.test ? 'is-test' : '');
        const label = el('span', `${mapName(d.map ?? parseMapFromDemo(d.name))} · ${fmtDate(d.time)}`);
        label.append(...demoTags(d));
        const mark = el('button', 'Mark as match', 'btn btn-secondary btn-sm');
        mark.title = 'This was a real match: show it with the matches (short demos are hidden as tests by default)';
        mark.addEventListener('click', () => setDemoValid(d, true));
        const btns = el('span', undefined, 'demo-btns');
        btns.append(mark, demoLink(d, `Download · ${demoDetails(d)}`), trashButton(li, `Delete this demo (${fmtSize(d.size)})? This cannot be undone.`, [
            { label: 'Delete demo', danger: true, run: () => deleteDemo(d) },
        ]));
        li.append(label, btns);
        return li;
    });
    if (demos.length > OTHER_DEMOS_PREVIEW) {
        const li = el('li', undefined, 'more');
        const btn = el('button', showAllDemos ? 'Show fewer' : `Show all ${demos.length} demos`, 'btn btn-secondary btn-sm');
        btn.addEventListener('click', () => {
            showAllDemos = !showAllDemos;
            renderMatches();
        });
        li.append(btn);
        items.push(li);
    }
    if (!filters.showTests && hiddenTests) {
        const li = el('li', `${hiddenTests} test demo(s) hidden`, 'more muted');
        items.push(li);
    }
    $('otherDemos').replaceChildren(...items);
}

async function loadMatches() {
    if (matchesLoading) return;
    matchesLoading = true;
    try {
        const data = await api('GET', '/api/matches').catch(() => null);
        if (!data || !data.success) {
            $('matchList').replaceChildren(el('p', data?.error ?? 'Could not load matches.', 'muted'));
            return;
        }
        matchData = data;
        fillMapFilter(data);
        renderMatches();
    } finally {
        matchesLoading = false;
    }
}

function parseMapFromDemo(name) {
    return name.match(/\d{8}-\d{4,6}-([a-z0-9_]+?)-/i)?.[1] ?? name;
}

['fMap', 'fPeriod', 'fFrom', 'fTo', 'fWithDemo', 'fShowTests'].forEach((id) => $(id).addEventListener('change', readFilters));
$('fPlayer').addEventListener('input', readFilters);
$('fClear').addEventListener('click', clearFilters);

tabLoaders['tab-matches'] = loadMatches;
tabLoaders['tab-live'] = loadLiveInfo;
// Refresh while the tab is open (a match in progress adds a round every ~2 min).
// Not while a confirm bar is open: re-rendering would close it mid-decision.
setInterval(() => $('tab-matches').classList.contains('active') && !document.querySelector('.confirming') && loadMatches(), 20000);
