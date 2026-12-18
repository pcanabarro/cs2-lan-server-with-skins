'use strict';
// Veto tab: the host sets up the veto and bans/picks for both teams. The friends' page only watches it
// (GET /api/veto there). Uses $, api, el, log, openTab, tabLoaders (app.js), mapName (matches.js),
// mapHue, seriesRow (live-match.js). Team names go through textContent only.

const VETO_ALL_MAPS = ['de_ancient', 'de_anubis', 'de_dust2', 'de_inferno', 'de_mirage', 'de_nuke', 'de_overpass', 'de_train', 'de_vertigo', 'de_cbble', 'de_cache'];
const VETO_DEFAULT_POOL = ['de_ancient', 'de_anubis', 'de_dust2', 'de_inferno', 'de_mirage', 'de_nuke', 'de_train'];
const VETO_NEED = { bo1: 1, bo3: 3, bo5: 5, bo7: 7 };
/** "BO3", or "Selected" for the series that plays every selected map. Also used by live-match.js. */
const vetoFormatLabel = (format) => (format === 'selected' ? 'Selected' : String(format).toUpperCase());

const vetoSetup = { format: 'bo3', mode: 'veto', pool: new Set(VETO_DEFAULT_POOL), extra: [] };
let vetoState = null;      // host view: veto + remaining/current/progress, or null
let vetoServerOn = false;
let vetoWantSetup = false;
let vetoBusy = false;
let vetoKey = '';
let vetoTimer = null;

function vetoMessage(text, ok) {
    const n = $('vetoMsg');
    n.hidden = !text;
    n.className = 'hint ' + (ok ? 'ok-text' : 'error-text');
    n.textContent = text || '';
    if (text) setTimeout(() => { if (n.textContent === text) n.hidden = true; }, 5000);
}

async function vetoCall(method, url, body) {
    if (vetoBusy) return null;
    vetoBusy = true;
    try {
        const r = await api(method, url, body).catch(() => ({ success: false, error: 'Backend not reachable' }));
        if (!r.success) {
            vetoMessage(r.error || 'Request failed');
            return null;
        }
        vetoMessage('');
        if ('veto' in r) applyVetoState(r.veto, vetoServerOn, true);
        return r;
    } finally {
        vetoBusy = false;
    }
}

async function loadVeto() {
    const r = await api('GET', '/api/host/veto').catch(() => null);
    if (!r) return;
    if (!r.success) {
        $('vetoIntro').textContent = r.error;
        $('vetoSetup').hidden = true;
        $('vetoLive').hidden = true;
        return;
    }
    applyVetoState(r.veto, r.running);
}

/** The series map to play next ({ index, map }), or null (veto running, series decided, or a result is missing). */
function nextSeriesEntry(v) {
    const pr = v && v.status === 'done' ? v.progress : null;
    return pr && pr.winner === null && pr.next !== null && v.series[pr.next] ? { index: pr.next, map: v.series[pr.next].map } : null;
}

function selectHomeMap(map) {
    const sel = $('mapSelect');
    if (![...sel.options].some((o) => o.value === map)) sel.append(new Option(mapName(map), map));
    sel.value = map;
}

/**
 * Home's start form follows the series: the next map is preselected (once per change, so the host can still
 * pick another one) and a line says which map of the series it is.
 */
let homeSeriesKey = '';
function syncHomeSeries(force) {
    const v = vetoState;
    const next = nextSeriesEntry(v);
    const box = $('homeSeries');
    if (!next) {
        box.hidden = true;
        homeSeriesKey = '';
        return;
    }
    const key = `${v.id}:${next.index}`;
    if (force || key !== homeSeriesKey) selectHomeMap(next.map);
    homeSeriesKey = key;
    box.hidden = false;
    const pr = v.progress;
    const text = el('span');
    text.append(el('strong', `${v.teams[0]} ${pr.wins[0]} – ${pr.wins[1]} ${v.teams[1]}`), ` · ${vetoFormatLabel(v.format)} · Map ${next.index + 1}: ${mapName(next.map)} is next`);
    const parts = [text];
    if ($('mapSelect').value !== next.map) {
        const use = el('button', `Use ${mapName(next.map)}`, 'btn btn-secondary btn-sm');
        use.addEventListener('click', () => { selectHomeMap(next.map); syncHomeSeries(); });
        parts.push(use);
    }
    box.replaceChildren(...parts);
}
$('mapSelect').addEventListener('change', () => syncHomeSeries());

function applyVetoState(v, running, force) {
    vetoState = v;
    vetoServerOn = Boolean(running);
    syncHomeSeries();
    $('vetoBadge').hidden = !(v && v.status === 'running');
    const key = JSON.stringify([v && v.id, v && v.version, vetoServerOn, vetoWantSetup]);
    if (!force && key === vetoKey) return;
    vetoKey = key;
    renderVetoTab();
}

function scheduleVetoPoll() {
    clearTimeout(vetoTimer);
    const visible = $('tab-veto').classList.contains('active');
    vetoTimer = setTimeout(async () => {
        if (!document.hidden) await loadVeto();
        scheduleVetoPoll();
    }, visible ? 3000 : 15000);
}

// ---------- render ----------
function renderVetoTab() {
    const v = vetoState;
    const setupMode = !v || vetoWantSetup;
    $('vetoSetup').hidden = !setupMode;
    $('vetoLive').hidden = setupMode;
    renderVetoActions();
    if (setupMode) return renderVetoSetup();
    $('vetoIntro').textContent = v.mode === 'ordered'
        ? `${v.pool.length} selected maps, played in order whatever the score. Everyone sees it on the public page (Veto tab).`
        : v.mode === 'random'
        ? `${vetoFormatLabel(v.format)} drawn at random from ${v.pool.length} maps. Everyone sees it on the public page (Veto tab).`
        : `${vetoFormatLabel(v.format)} from ${v.pool.length} maps. You ban and pick for both teams; everyone follows it live on the public page (Veto tab).`;
    renderVetoVersus(v);
    renderVetoTurn(v);
    renderVetoBoard(v);
    renderVetoSeries(v);
    renderVetoLog(v);
}

function renderVetoActions() {
    const box = $('vetoActions');
    box.replaceChildren();
    const v = vetoState;
    if (!v) return;
    if (vetoWantSetup) {
        const back = el('button', 'Back to the veto', 'btn btn-secondary btn-sm');
        back.addEventListener('click', () => { vetoWantSetup = false; renderVetoTab(); });
        box.append(back);
        return;
    }
    const again = el('button', 'New veto', 'btn btn-secondary btn-sm');
    again.addEventListener('click', () => { vetoWantSetup = true; renderVetoTab(); });
    const label = v.status === 'done' ? 'Clear series' : 'Cancel veto';
    const cancel = el('button', label, 'btn btn-danger btn-sm');
    cancel.addEventListener('click', () => {
        if (!cancel.dataset.sure) {
            cancel.dataset.sure = '1';
            cancel.textContent = 'Click again to confirm';
            setTimeout(() => { delete cancel.dataset.sure; cancel.textContent = label; }, 4000);
            return;
        }
        vetoCall('DELETE', '/api/host/veto').then((r) => r && log('Veto cleared.', 'info'));
    });
    box.append(again, cancel);
}

function vetoTile(map, cls, note) {
    const tile = el('button', undefined, `veto-tile ${cls}`);
    tile.type = 'button';
    tile.dataset.map = map;
    tile.style.setProperty('--h', String(mapHue(map)));
    tile.append(el('span', mapName(map), 'vt-name'));
    if (note) tile.append(el('span', note, 'vt-note'));
    return tile;
}

function renderVetoSetup() {
    $('vetoIntro').textContent = vetoState
        ? 'Starting a new veto replaces the current one and its series results.'
        : 'Ban and pick the maps here for both teams. Everyone follows it live on the public page (Veto tab); when it ends, the series loads map after map on the server.';
    document.querySelectorAll('#vetoFormat button').forEach((b) => b.classList.toggle('on', b.dataset.v === vetoSetup.format));
    const selected = vetoSetup.format === 'selected';
    document.querySelectorAll('#vetoMode button').forEach((b) => {
        b.classList.toggle('on', b.dataset.v === vetoSetup.mode);
        if (b.dataset.v === 'ordered') b.hidden = !selected;
    });
    const maps = [...VETO_ALL_MAPS, ...vetoSetup.extra];
    // In order: the tiles show the play order, which is the order they were clicked in.
    const order = [...vetoSetup.pool];
    const ordered = selected && vetoSetup.mode === 'ordered';
    $('vetoPool').replaceChildren(...maps.map((m) => {
        const on = vetoSetup.pool.has(m);
        const tile = vetoTile(m, on ? 'selected' : 'off', on ? (ordered ? `Map ${order.indexOf(m) + 1}` : 'In the pool') : 'Out');
        tile.setAttribute('aria-pressed', String(on));
        tile.addEventListener('click', () => {
            if (on) vetoSetup.pool.delete(m);
            else vetoSetup.pool.add(m);
            renderVetoSetup();
        });
        return tile;
    }));
    const n = vetoSetup.pool.size;
    const need = selected ? 1 : VETO_NEED[vetoSetup.format];
    $('vetoPoolCount').textContent = String(n);
    let plan;
    if (n > 12) plan = 'Pick at most 12 maps.';
    else if (selected && n < 1) plan = 'Choose the maps to play.';
    else if (ordered) plan = `${n} map${n > 1 ? 's' : ''}, played in the order you selected them (click a map off and on to move it to the end). Every map is played whatever the score; a knife round decides the sides on each.`;
    else if (selected && vetoSetup.mode === 'random') plan = `All ${n} map${n > 1 ? 's' : ''} in a random order, with random starting sides. Every map is played whatever the score.`;
    else if (selected) plan = `All ${n} map${n > 1 ? 's' : ''}, no bans: ${n > 1 ? 'the picks set the order, ' : ''}then each team gets a side choice. Every map is played whatever the score.`;
    else if (n < need) plan = `${vetoSetup.format.toUpperCase()} needs at least ${need} map${need > 1 ? 's' : ''}.`;
    else if (vetoSetup.mode === 'random') plan = `Draws ${need} of ${n} map${n > 1 ? 's' : ''}, their order and the starting sides.`;
    else if (n === need) plan = `${n} map${n > 1 ? 's' : ''}, no bans: ${need > 1 ? 'the picks set the order, ' : ''}then each team gets a side choice.`;
    else plan = `${n - need} ban${n - need > 1 ? 's' : ''}, ${need - 1} pick${need - 1 === 1 ? '' : 's'}${need > 1 ? ', 1 decider' : ', the map left is played'}. The team that did not pick a map chooses its side.`;
    $('vetoPlan').textContent = plan;
    $('vetoStart').disabled = n < need || n > 12;
    $('vetoStart').textContent = ordered ? 'Start series' : vetoSetup.mode === 'random' ? 'Draw maps' : 'Start veto';
}

function renderVetoVersus(v) {
    const box = $('vetoVersus');
    box.replaceChildren();
    v.teams.forEach((name, i) => {
        const card = el('div', undefined, `veto-team t${i}` + (v.current && v.current.team === i ? ' on-turn' : ''));
        card.append(el('strong', name));
        const pr = v.progress;
        card.append(el('span', v.status === 'done' && pr ? `${pr.wins[i]} map${pr.wins[i] === 1 ? '' : 's'} won` : v.current && v.current.team === i ? 'On turn' : 'Waiting', 'muted'));
        box.append(card);
        if (i === 0) box.append(el('span', 'vs', 'veto-vs'));
    });
}

function renderVetoTurn(v) {
    const turn = $('vetoTurn');
    const sides = $('vetoSides');
    sides.hidden = true;
    turn.className = 'veto-turn';
    if (v.status === 'done') {
        const next = nextSeriesEntry(v);
        const pr = v.progress;
        turn.classList.add('done');
        const won = pr ? seriesWinnerText(v, pr) : null;
        if (won) {
            turn.replaceChildren(el('strong', won), el('span', `${pr.wins[0]} – ${pr.wins[1]}. Start a new veto for the next one.`, 'muted'));
            return;
        }
        if (!next) {
            turn.replaceChildren(el('strong', 'Who won the last map?'), el('span', 'Set its result below to move the series on.', 'muted'));
            return;
        }
        turn.replaceChildren(el('strong', `Map ${next.index + 1} · ${mapName(next.map)} is next`), el('span', vetoServerOn
            ? 'Load it from the series below (or from Live match → Series); after each game over the next map loads by itself.'
            : `Start the server on ${mapName(next.map)}: the team names are set on load, and the next maps load by themselves at each game over.`, 'muted'));
        if (!vetoServerOn) {
            const go = el('button', `Start on ${mapName(next.map)}`, 'btn btn-primary btn-sm');
            go.addEventListener('click', () => {
                selectHomeMap(next.map);
                openTab('tab-server');
            });
            turn.append(go);
        }
        return;
    }
    const c = v.current;
    const verb = c.action === 'ban' ? 'bans a map' : c.action === 'pick' ? 'picks a map' : `chooses a side on ${mapName(c.map)}`;
    turn.classList.add(`t${c.team}`, c.action);
    turn.replaceChildren(el('strong', `${v.teams[c.team]} ${verb}`), el('span', c.action === 'side'
        ? 'Ask the team, then choose below.' : `Ask the team, then click the map to ${c.action}.`, 'muted'));
    if (c.action === 'side') {
        sides.hidden = false;
        sides.replaceChildren(...[['CT', 'Start CT', 'ct'], ['T', 'Start T', 't'], ['knife', 'Knife round', 'knife']].map(([side, label, cls]) => {
            const b = el('button', label, `btn veto-side ${cls}`);
            b.addEventListener('click', () => vetoCall('POST', '/api/host/veto/action', { action: 'side', side }));
            return b;
        }));
    }
}

function renderVetoBoard(v) {
    const taken = new Map(v.steps.filter((s) => s.done && s.action !== 'side').map((s) => [s.map, s]));
    const order = new Map(v.series.map((s, i) => [s.map, i]));
    const c = v.current;
    const canChoose = c && (c.action === 'ban' || c.action === 'pick');
    $('vetoBoard').replaceChildren(...v.pool.map((m) => {
        const step = taken.get(m);
        let cls = 'open';
        let note = '';
        if (step && step.action === 'ban') {
            cls = 'banned';
            note = `Banned by ${v.teams[step.team]}`;
        } else if (order.has(m)) {
            const s = v.series[order.get(m)];
            cls = 'picked';
            note = `Map ${order.get(m) + 1} · ${seriesPickLabel(v, s, true)}`;
        } else if (v.status === 'done') {
            cls = 'off';
        }
        const choosable = canChoose && cls === 'open';
        const tile = vetoTile(m, cls + (choosable ? ` choosable ${c.action}` : ''), note || (choosable ? (c.action === 'ban' ? 'Click to ban' : 'Click to pick') : ''));
        if (choosable) tile.addEventListener('click', () => vetoCall('POST', '/api/host/veto/action', { action: c.action, map: m }));
        else tile.disabled = true;
        return tile;
    }));
}

function renderVetoSeries(v) {
    $('vetoSeriesCard').hidden = v.series.length === 0;
    if (v.status !== 'done') {
        // Still vetoing: plain list of what is decided so far.
        $('vetoSeries').replaceChildren(...v.series.map((s, i) => {
            const li = el('li', undefined, 'series-row later');
            li.style.setProperty('--h', String(mapHue(s.map)));
            const info = el('div');
            const side = s.startsCt !== null ? `${v.teams[s.startsCt]} starts CT${s.knife ? ' (knife)' : ''}` : s.knife ? 'knife round for sides' : 'side to be chosen';
            info.append(el('span', `Map ${i + 1}`, 'series-n'), el('strong', mapName(s.map)),
                el('span', `${seriesPickLabel(v, s)} · ${side}`, 'muted'));
            li.append(info);
            return li;
        }));
        return;
    }
    // Finished: same rows as Live match → Series (results, load on server, fix a result).
    const rows = v.series.map((s, i) => seriesRow(v, s, i, vetoServerOn ? lastLiveMap() : null));
    // Server off: nothing to load the map on (the turn bar offers "Start on <map 1>" instead).
    if (!vetoServerOn) rows.forEach((li) => li.querySelectorAll('button').forEach((b) => b.textContent === 'Load on server' && b.remove()));
    $('vetoSeries').replaceChildren(...rows);
}

/** Map being played, from the Live match page's last data (null when unknown). */
function lastLiveMap() {
    return typeof liveMatchMap === 'function' ? liveMatchMap() : null;
}

function renderVetoLog(v) {
    if (v.mode === 'ordered') {
        $('vetoLog').replaceChildren(...v.series.map((s, i) => el('li', `Map ${i + 1}: ${mapName(s.map)} · knife round`)));
        return;
    }
    if (v.mode === 'random') {
        $('vetoLog').replaceChildren(...v.series.map((s, i) => el('li', `Map ${i + 1}: ${mapName(s.map)} drawn · ${s.knife ? 'knife round' : `${v.teams[s.startsCt]} starts CT`}`)));
        return;
    }
    const done = v.steps.filter((s) => s.done);
    $('vetoLog').replaceChildren(...(done.length ? done.map((s) => {
        const li = el('li', undefined, 'log-' + s.action);
        li.append(el('strong', v.teams[s.team], `t${s.team}`), ' ');
        if (s.action === 'side') li.append(s.side === 'knife' ? `goes to a knife round on ${mapName(s.map)}` : `starts ${s.side} on ${mapName(s.map)}`);
        else li.append(`${s.action === 'ban' ? 'banned' : 'picked'} ${mapName(s.map)}`);
        return li;
    }) : [el('li', 'Nothing yet.', 'muted')]));
}

// ---------- setup events ----------
document.querySelectorAll('#vetoFormat button').forEach((b) => b.addEventListener('click', () => {
    vetoSetup.format = b.dataset.v;
    // "In order" belongs to Selected (and is its natural choice); a BO goes back to ban & pick.
    if (vetoSetup.format === 'selected' && vetoSetup.mode === 'veto') vetoSetup.mode = 'ordered';
    if (vetoSetup.format !== 'selected' && vetoSetup.mode === 'ordered') vetoSetup.mode = 'veto';
    renderVetoSetup();
}));
document.querySelectorAll('#vetoMode button').forEach((b) => b.addEventListener('click', () => { vetoSetup.mode = b.dataset.v; renderVetoSetup(); }));
$('vetoCustom').addEventListener('submit', (e) => {
    e.preventDefault();
    const m = $('vetoCustomInput').value.trim().toLowerCase();
    if (!/^[a-z0-9_]{2,40}$/.test(m)) return vetoMessage('Map names look like de_cache: letters, digits and _.');
    if (!VETO_ALL_MAPS.includes(m) && !vetoSetup.extra.includes(m)) vetoSetup.extra.push(m);
    vetoSetup.pool.add(m);
    $('vetoCustomInput').value = '';
    renderVetoSetup();
});
$('vetoStart').addEventListener('click', async () => {
    const r = await vetoCall('POST', '/api/host/veto', {
        format: vetoSetup.format, mode: vetoSetup.mode, teams: [$('vetoTeamA').value, $('vetoTeamB').value],
        // In order: the order the maps were selected in.
        pool: vetoSetup.mode === 'ordered' ? [...vetoSetup.pool] : [...VETO_ALL_MAPS, ...vetoSetup.extra].filter((m) => vetoSetup.pool.has(m)),
    });
    if (r) {
        vetoWantSetup = false;
        renderVetoTab();
        log(vetoSetup.mode === 'ordered' ? 'Series started.' : vetoSetup.mode === 'random' ? 'Maps drawn for the series.' : 'Veto started.', 'success');
    }
});

tabLoaders['tab-veto'] = () => loadVeto().then(scheduleVetoPoll);
loadVeto().then(scheduleVetoPoll);
