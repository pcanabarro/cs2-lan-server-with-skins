'use strict';
// Veto tab: setup, live ban/pick shared through /api/veto, series result. Uses common.js.

const DEFAULT_POOL = ['de_ancient', 'de_anubis', 'de_dust2', 'de_inferno', 'de_mirage', 'de_nuke', 'de_train'];
const ALL_MAPS = ['de_ancient', 'de_anubis', 'de_dust2', 'de_inferno', 'de_mirage', 'de_nuke', 'de_overpass', 'de_train', 'de_vertigo'];
const NEED = { bo1: 1, bo3: 3, bo5: 5 };
const TOKEN_KEY = 'lanhost-veto';

let vetoData = null;
let vetoVersion = '';
let wantSetup = false;
let busy = false;
const setup = { format: 'bo3', mode: 'veto', pool: new Set(DEFAULT_POOL), extra: [] };

// ---------- token (who am I in this veto) ----------
function savedToken() {
    try {
        return JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    } catch {
        return null;
    }
}
/** Keeps every token this browser got for the current veto (creator + captain). */
function saveToken(id, token) {
    const cur = savedToken();
    const tokens = cur && cur.id === id && Array.isArray(cur.tokens) ? cur.tokens : [];
    try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ id, tokens: [...new Set([...tokens, token])].slice(-4) })); } catch { /* private mode */ }
}
const tokenHeader = () => {
    const t = savedToken();
    return t && Array.isArray(t.tokens) && t.tokens.length ? { 'X-Veto-Token': t.tokens.join(',') } : {};
};

async function api(method, url, body) {
    const res = await fetch(url, {
        method, cache: 'no-store',
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...tokenHeader() },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
}

function showError(msg, ok) {
    const n = $('vetoError');
    n.hidden = !msg;
    n.className = ok ? 'ok-note' : 'error-note';
    n.textContent = msg || '';
    if (msg) setTimeout(() => { if (n.textContent === msg) n.hidden = true; }, 5000);
}

async function act(fn) {
    if (busy) return;
    busy = true;
    try {
        const data = await fn();
        if (data && data.token && data.veto) saveToken(data.veto.id, data.token);
        if (data && 'veto' in data) applyVeto(data, true);
        showError(data && data.message ? data.message : '', true);
    } catch (err) {
        showError(err.message);
    } finally {
        busy = false;
    }
}

// ---------- polling ----------
async function pollVeto() {
    try {
        applyVeto(await api('GET', '/api/veto'));
    } catch {
        // Next poll.
    }
}
let vetoTimer = null;
function schedulePoll() {
    clearTimeout(vetoTimer);
    vetoTimer = setTimeout(async () => {
        await pollVeto();
        schedulePoll();
    }, currentTab === 'veto' ? 1500 : 8000);
}

function applyVeto(data, force) {
    const key = data.veto ? `${data.veto.id}:${data.veto.version}:${data.captains}:${data.you.admin}:${data.you.team}:${data.you.pendingTeam}:${data.eventMode}` : `none:${data.you.host}:${data.eventMode}`;
    vetoData = data;
    $('vetoDot').hidden = !(data.veto && data.veto.status === 'running');
    if (typeof renderSeriesStrip === 'function') renderSeriesStrip();
    if (!force && key === vetoVersion) return;
    vetoVersion = key;
    renderVeto();
}

// ---------- render ----------
function renderVeto() {
    const v = vetoData?.veto;
    const setupMode = !v || wantSetup;
    $('vetoSetup').hidden = !setupMode;
    $('vetoLive').hidden = setupMode;
    renderHeadActions();
    if (setupMode) return renderSetup();
    $('vetoSub').textContent = v.mode === 'random'
        ? `${v.format.toUpperCase()} drawn at random from ${v.pool.length} maps.`
        : `${v.format.toUpperCase()} from ${v.pool.length} maps. Captains act from their phones; everyone sees it live.`;
    renderVersus(v);
    renderTurn(v);
    renderVetoGrid(v);
    renderSeries(v);
    renderLog(v);
}

function renderHeadActions() {
    const box = $('vetoHeadActions');
    box.replaceChildren();
    const v = vetoData?.veto;
    if (!v) return;
    const you = vetoData.you;
    if (wantSetup) {
        const back = el('button', 'Back to the veto', 'btn ghost');
        back.onclick = () => { wantSetup = false; renderVeto(); };
        box.append(back);
        return;
    }
    if (you.admin || (!vetoData.eventMode && v.status === 'done')) {
        const again = el('button', 'New veto', 'btn ghost');
        again.onclick = () => { wantSetup = true; renderVeto(); };
        box.append(again);
    }
    if (you.admin || (!vetoData.eventMode && v.status === 'done')) {
        const cancel = el('button', v.status === 'done' ? 'Clear' : 'Cancel veto', 'btn ghost danger');
        cancel.onclick = () => {
            if (!cancel.dataset.sure) {
                cancel.dataset.sure = '1';
                cancel.textContent = 'Click again to confirm';
                setTimeout(() => { delete cancel.dataset.sure; cancel.textContent = v.status === 'done' ? 'Clear' : 'Cancel veto'; }, 4000);
                return;
            }
            act(() => api('DELETE', '/api/veto')).then(() => { wantSetup = false; renderVeto(); });
        };
        box.append(cancel);
    }
}

function renderSetup() {
    $('vetoSub').textContent = 'Choose the map pool and the series. Captains ban and pick from their phones; everyone watches live.';
    document.querySelectorAll('#formatSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === setup.format));
    document.querySelectorAll('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === setup.mode));
    const maps = [...ALL_MAPS, ...setup.extra];
    $('poolGrid').replaceChildren(...maps.map((m) => {
        const tile = mapTile(m, setup.pool.has(m) ? 'selected' : 'off');
        tile.setAttribute('aria-pressed', String(setup.pool.has(m)));
        tile.onclick = () => {
            if (setup.pool.has(m)) setup.pool.delete(m);
            else setup.pool.add(m);
            renderSetup();
        };
        return tile;
    }));
    const n = setup.pool.size;
    const need = NEED[setup.format];
    $('poolInfo').textContent = `${n} selected`;
    let plan;
    if (n < need) plan = `${setup.format.toUpperCase()} needs at least ${need} map${need > 1 ? 's' : ''}.`;
    else if (setup.mode === 'random') plan = `Draws ${need} of ${n} map${n > 1 ? 's' : ''}, their order and the starting sides.`;
    else if (n === need) plan = `${n} map${n > 1 ? 's' : ''}, no bans: ${need > 1 ? 'the picks set the order, ' : ''}then each team gets a side choice.`;
    else plan = `${n - need} ban${n - need > 1 ? 's' : ''}, ${need - 1} pick${need - 1 === 1 ? '' : 's'}${need > 1 ? ', 1 decider' : ', the map left is played'}. The team that does not pick a map chooses its side.`;
    $('planInfo').textContent = plan;
    $('vetoStart').disabled = n < need || (vetoData?.eventMode && !vetoData?.you.host);
    $('vetoStart').textContent = setup.mode === 'random' ? 'Draw maps' : 'Start veto';
}

function mapTile(map, state, note) {
    const tile = el('button', undefined, `map-tile ${state}`);
    tile.type = 'button';
    paintMap(tile, map);
    tile.append(el('span', mapName(map), 'mt-name'));
    if (note) tile.append(el('span', note, 'mt-note'));
    return tile;
}

function renderVersus(v) {
    const you = vetoData.you;
    const box = $('versus');
    box.replaceChildren();
    v.teams.forEach((name, i) => {
        const card = el('div', undefined, `team-card t${i}` + (v.current && v.current.team === i ? ' on-turn' : ''));
        card.append(el('strong', name));
        const seat = el('div', undefined, 'seat');
        if (you.team === i) seat.append(el('span', 'You are the captain', 'you'));
        else if (vetoData.pending?.[i]) {
            seat.append(el('span', you.pendingTeam === i ? 'Your request awaits host approval' : 'Captain awaiting approval', 'muted'));
            if (you.host) {
                seat.append(el('span', vetoData.pendingNames[i], 'muted'));
                for (const [approve, label] of [[true, 'Approve'], [false, 'Reject']]) {
                    const b = el('button', label, 'btn small');
                    b.onclick = () => act(() => api('POST', '/api/veto/captain', { team: i, approve }));
                    seat.append(b);
                }
            }
        }
        else if (vetoData.captains[i]) seat.append(el('span', 'Captain ready', 'muted'));
        else if (v.status === 'running') {
            if (you.team === null) {
                const claim = el('button', 'I am the captain', 'btn small');
                claim.onclick = () => {
                    const name = vetoData.eventMode ? prompt('Captain name (host approval required)') : '';
                    if (name !== null) act(() => api('POST', '/api/veto/claim', { team: i, name }));
                };
                seat.append(claim);
            } else seat.append(el('span', 'No captain', 'muted'));
        }
        if (you.host && vetoData.captains[i]) {
            const revoke = el('button', 'Revoke captain', 'btn small');
            revoke.onclick = () => act(() => api('POST', '/api/veto/captain', { team: i, approve: false }));
            seat.append(revoke);
        }
        card.append(seat);
        box.append(card);
        if (i === 0) box.append(el('span', 'vs', 'vs'));
    });
}

const myTurn = (v) => Boolean(v.current) && (vetoData.you.team === v.current.team || vetoData.you.admin);

function renderTurn(v) {
    const turn = $('turn');
    const pick = $('sidePick');
    pick.hidden = true;
    turn.className = 'turn';
    if (v.status === 'done') {
        turn.replaceChildren(el('strong', 'Veto finished'), el('span', 'Good luck, have fun!', 'muted'));
        turn.classList.add('done');
        return;
    }
    const c = v.current;
    const name = v.teams[c.team];
    const verb = c.action === 'ban' ? 'bans a map' : c.action === 'pick' ? 'picks a map' : `chooses a side on ${mapName(c.map)}`;
    const mine = myTurn(v);
    turn.classList.add(`t${c.team}`, c.action);
    turn.replaceChildren(el('strong', `${name} ${verb}`), el('span', mine
        ? (vetoData.you.team === c.team ? 'Your turn.' : 'You started this veto, so you can act for them.')
        : vetoData.captains[c.team] ? 'Waiting for their captain...' : 'Waiting for a captain: tap "I am the captain".', 'muted'));
    if (c.action === 'side' && mine) {
        pick.hidden = false;
        pick.replaceChildren(...[['CT', 'Start CT', 'ct'], ['T', 'Start T', 't'], ['knife', 'Knife round', 'knife']].map(([side, label, cls]) => {
            const b = el('button', label, `btn side-btn ${cls}`);
            b.onclick = () => act(() => api('POST', '/api/veto/action', { action: 'side', side }));
            return b;
        }));
    }
}

function renderVetoGrid(v) {
    const taken = new Map(v.steps.filter((s) => s.done && s.action !== 'side').map((s) => [s.map, s]));
    const order = new Map(v.series.map((s, i) => [s.map, i]));
    const c = v.current;
    const canChoose = c && (c.action === 'ban' || c.action === 'pick') && myTurn(v);
    $('vetoGrid').replaceChildren(...v.pool.map((m) => {
        const step = taken.get(m);
        const inSeries = order.has(m);
        let state = 'open';
        let note = '';
        if (step && step.action === 'ban') {
            state = 'banned';
            note = `Banned by ${v.teams[step.team]}`;
        } else if (inSeries) {
            const s = v.series[order.get(m)];
            state = 'picked';
            note = `Map ${order.get(m) + 1} · ${s.pickedBy === null ? (v.mode === 'random' ? 'drawn' : 'decider') : `${v.teams[s.pickedBy]} pick`}`;
        } else if (v.status === 'done') {
            state = 'off';
        }
        const tile = mapTile(m, state + (canChoose && state === 'open' ? ' choosable ' + c.action : ''), note);
        if (canChoose && state === 'open') {
            tile.title = `${c.action === 'ban' ? 'Ban' : 'Pick'} ${mapName(m)}`;
            tile.onclick = () => act(() => api('POST', '/api/veto/action', { action: c.action, map: m }));
        } else {
            tile.disabled = true;
        }
        return tile;
    }));
}

function sideText(v, s) {
    if (s.knife) return 'Knife round for sides';
    if (s.startsCt === null) return 'Side to be chosen';
    return `${v.teams[s.startsCt]} starts CT · ${v.teams[1 - s.startsCt]} starts T`;
}

/** "Alpha won 13–7", or null when the map has no confirmed result. */
function resultText(v, s) {
    const r = s.result;
    if (!r) return null;
    if (r.winner === null) return `Played ${r.score[0]}–${r.score[1]} (CT–T)`;
    return `${v.teams[r.winner]} won ${r.score[r.winner]}–${r.score[1 - r.winner]}`;
}

function renderSeries(v) {
    $('seriesCard').hidden = v.series.length === 0;
    const host = vetoData.you.host;
    const pr = v.progress;
    const head = $('seriesCard').querySelector('.card-head');
    head.replaceChildren(el('h2', 'Series'));
    if (pr && v.status === 'done') {
        const score = el('span', `${v.teams[0]} ${pr.wins[0]} – ${pr.wins[1]} ${v.teams[1]}`, 'series-score');
        head.append(score, el('span', pr.winner !== null ? `${v.teams[pr.winner]} wins the series` : `first to ${pr.needed}`, pr.winner !== null ? 'series-won' : 'muted small'));
    }
    $('seriesList').replaceChildren(...v.series.map((s, i) => {
        const res = resultText(v, s);
        const playing = !s.result && lastSnapshot && lastSnapshot.map === s.map && lastSnapshot.phase !== 'idle';
        const state = s.result ? 'done' : pr && pr.winner !== null ? 'skip' : playing ? 'playing' : pr && pr.next === i ? 'next' : '';
        const li = el('li', undefined, 'series-item ' + state);
        paintMap(li, s.map);
        const info = el('div', undefined, 'si-info');
        info.append(el('span', `Map ${i + 1}`, 'si-n'), el('strong', mapName(s.map)),
            el('span', `${s.pickedBy === null ? (v.mode === 'random' ? 'Drawn' : 'Decider') : `${v.teams[s.pickedBy]} pick`} · ${sideText(v, s)}`, 'muted small'));
        li.append(info);
        const right = el('div', undefined, 'si-right');
        li.append(right);
        if (res) right.append(el('span', res, 'si-result' + (s.result.winner === null ? ' pending' : '')));
        else if (state === 'playing') right.append(el('span', 'Playing', 'si-playing'));
        else if (state === 'next') right.append(el('span', 'Up next', 'si-next'));
        else if (state === 'skip') right.append(el('span', 'Not needed', 'muted small'));
        if (host && v.status === 'done' && !s.result && state !== 'skip' && state !== 'playing') {
            const load = el('button', 'Load on server', 'btn small');
            load.title = 'Host PC only: sets the team names and changes the server to this map.';
            load.onclick = () => act(() => api('POST', '/api/veto/load', { index: i }));
            right.append(load);
        }
        return li;
    }));
}

function renderLog(v) {
    const done = v.steps.filter((s) => s.done);
    if (v.mode === 'random') {
        return $('vetoLog').replaceChildren(...v.series.map((s, i) => el('li', `Map ${i + 1}: ${mapName(s.map)} drawn · ${sideText(v, s)}`)));
    }
    $('vetoLog').replaceChildren(...(done.length ? done.map((s) => {
        const li = el('li', undefined, 'log-' + s.action);
        li.append(el('strong', v.teams[s.team], `t${s.team}`), ' ');
        if (s.action === 'side') li.append(s.side === 'knife' ? `goes to a knife round on ${mapName(s.map)}` : `starts ${s.side} on ${mapName(s.map)}`);
        else li.append(`${s.action === 'ban' ? 'banned' : 'picked'} ${mapName(s.map)}`);
        return li;
    }) : [el('li', 'Nothing yet.', 'muted')]));
}

/** On the scoreboard: the series of the finished veto, with the map being played highlighted. */
function renderSeriesStrip() {
    const strip = $('seriesStrip');
    const v = vetoData?.veto;
    if (!v || v.status !== 'done' || v.series.length < 2) {
        strip.hidden = true;
        return;
    }
    const current = lastSnapshot?.map;
    const pr = v.progress;
    strip.hidden = false;
    const title = pr ? `${v.teams[0]} ${pr.wins[0]} – ${pr.wins[1]} ${v.teams[1]} · ${v.format.toUpperCase()}` : `${v.teams[0]} vs ${v.teams[1]} · ${v.format.toUpperCase()}`;
    strip.replaceChildren(el('span', title, 'ss-title'), ...v.series.map((s, i) => {
        const r = s.result;
        const label = r && r.winner !== null ? `${i + 1}. ${mapName(s.map)} ${r.score[0]}–${r.score[1]}` : `${i + 1}. ${mapName(s.map)}`;
        const chip = el('span', label, 'ss-map' + (!r && s.map === current ? ' now' : '') + (r ? ' played' : '') + (pr && pr.winner !== null && !r ? ' skip' : ''));
        if (r && r.winner !== null) chip.title = resultText(v, s);
        paintMap(chip, s.map);
        return chip;
    }));
    if (pr && pr.winner !== null) strip.append(el('span', `${v.teams[pr.winner]} wins`, 'ss-won'));
    const close = el('button', '×', 'ss-close');
    close.type = 'button';
    close.title = 'Clear the series (removes the finished veto)';
    close.onclick = () => act(() => api('DELETE', '/api/veto'));
    if (!vetoData.eventMode || vetoData.you.admin) strip.append(close);
}

// ---------- setup events ----------
document.querySelectorAll('#formatSeg button').forEach((b) => b.addEventListener('click', () => { setup.format = b.dataset.v; renderSetup(); }));
document.querySelectorAll('#modeSeg button').forEach((b) => b.addEventListener('click', () => { setup.mode = b.dataset.v; renderSetup(); }));
$('customMap').addEventListener('submit', (e) => {
    e.preventDefault();
    const m = $('customMapInput').value.trim().toLowerCase();
    if (!/^[a-z0-9_]{2,40}$/.test(m)) return showError('Map names look like de_cache: letters, digits and _.');
    if (!ALL_MAPS.includes(m) && !setup.extra.includes(m)) setup.extra.push(m);
    setup.pool.add(m);
    $('customMapInput').value = '';
    renderSetup();
});
$('vetoStart').addEventListener('click', () => act(async () => {
    const data = await api('POST', '/api/veto', {
        format: setup.format, mode: setup.mode, pool: [...ALL_MAPS, ...setup.extra].filter((m) => setup.pool.has(m)),
        teams: [$('teamA').value, $('teamB').value],
    });
    wantSetup = false;
    return data;
}));

onTab(() => schedulePoll());
pollVeto().then(schedulePoll);
