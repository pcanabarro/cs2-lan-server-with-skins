'use strict';
// Veto tab (read-only): the host runs the veto in the app; this page follows /api/veto. Uses common.js.

let vetoData = null;
let vetoVersion = '';

async function pollVeto() {
    try {
        const res = await fetch('/api/veto', { cache: 'no-store' });
        if (res.ok) applyVeto(await res.json());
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

function applyVeto(data) {
    const v = data.veto;
    const key = v ? `${v.id}:${v.version}:${v.series.map((s) => (s.result ? 1 : 0)).join('')}:${lastSnapshot?.map ?? ''}` : 'none';
    vetoData = data;
    $('vetoDot').hidden = !(v && v.status === 'running');
    renderSeriesStrip();
    if (key === vetoVersion) return;
    vetoVersion = key;
    renderVeto();
}

/** "BO3", or "Selected" for the series that plays every selected map. */
const formatLabel = (format) => (format === 'selected' ? 'Selected' : String(format).toUpperCase());
/** How a map without a pick got in the series. */
const noPickLabel = (v) => (v.mode === 'ordered' ? 'In order' : v.mode === 'random' ? 'Drawn' : 'Decider');
const isSelected = (v) => v.format === 'selected';
/** Series result: the BO winner; with Selected only once every map is played (who won more maps, or a tie). */
function seriesWon(v, pr) {
    if (!pr) return null;
    if (!isSelected(v)) return pr.winner !== null ? `${v.teams[pr.winner]} wins the series` : null;
    if (!pr.complete) return null;
    return pr.winner !== null ? `${v.teams[pr.winner]} won more maps` : `All maps played · tie ${pr.wins[0]} – ${pr.wins[1]}`;
}

// ---------- render ----------
function renderVeto() {
    const v = vetoData?.veto;
    $('vetoEmpty').hidden = Boolean(v);
    $('vetoLive').hidden = !v;
    if (!v) {
        $('vetoSub').textContent = 'The host runs the veto in the app; follow it here live.';
        return;
    }
    $('vetoSub').textContent = v.mode === 'ordered'
        ? `${v.pool.length} selected maps, played in order whatever the score.`
        : v.mode === 'random'
        ? `${formatLabel(v.format)} drawn at random from ${v.pool.length} maps.`
        : `${formatLabel(v.format)} from ${v.pool.length} maps. The host bans and picks in the app; it updates here live.`;
    renderVersus(v);
    renderTurn(v);
    renderVetoGrid(v);
    renderSeries(v);
    renderLog(v);
}

function mapTile(map, state, note) {
    const tile = el('div', undefined, `map-tile ${state}`);
    paintMap(tile, map);
    tile.append(el('span', mapName(map), 'mt-name'));
    if (note) tile.append(el('span', note, 'mt-note'));
    return tile;
}

function renderVersus(v) {
    const box = $('versus');
    box.replaceChildren();
    v.teams.forEach((name, i) => {
        const card = el('div', undefined, `team-card t${i}` + (v.current && v.current.team === i ? ' on-turn' : ''));
        card.append(el('strong', name));
        const pr = v.progress;
        card.append(el('div', v.status === 'done' && pr ? `${pr.wins[i]} map${pr.wins[i] === 1 ? '' : 's'} won` : v.current && v.current.team === i ? 'On turn' : '', 'seat muted'));
        box.append(card);
        if (i === 0) box.append(el('span', 'vs', 'vs'));
    });
}

function renderTurn(v) {
    const turn = $('turn');
    turn.className = 'turn';
    if (v.status === 'done') {
        turn.replaceChildren(el('strong', 'Veto finished'), el('span', 'Good luck, have fun!', 'muted'));
        turn.classList.add('done');
        return;
    }
    const c = v.current;
    const verb = c.action === 'ban' ? 'bans a map' : c.action === 'pick' ? 'picks a map' : `chooses a side on ${mapName(c.map)}`;
    turn.classList.add(`t${c.team}`, c.action);
    turn.replaceChildren(el('strong', `${v.teams[c.team]} ${verb}`), el('span', 'Waiting for the host...', 'muted'));
}

function renderVetoGrid(v) {
    const taken = new Map(v.steps.filter((s) => s.done && s.action !== 'side').map((s) => [s.map, s]));
    const order = new Map(v.series.map((s, i) => [s.map, i]));
    $('vetoGrid').replaceChildren(...v.pool.map((m) => {
        const step = taken.get(m);
        let state = 'open';
        let note = '';
        if (step && step.action === 'ban') {
            state = 'banned';
            note = `Banned by ${v.teams[step.team]}`;
        } else if (order.has(m)) {
            const s = v.series[order.get(m)];
            state = 'picked';
            note = `Map ${order.get(m) + 1} · ${s.pickedBy === null ? noPickLabel(v).toLowerCase() : `${v.teams[s.pickedBy]} pick`}`;
        } else if (v.status === 'done') {
            state = 'off';
        }
        return mapTile(m, state, note);
    }));
}

function sideText(v, s) {
    if (s.startsCt === null) return s.knife ? 'Knife round for sides' : 'Side to be chosen';
    return `${v.teams[s.startsCt]} starts CT · ${v.teams[1 - s.startsCt]} starts T${s.knife ? ' (knife)' : ''}`;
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
    const pr = v.progress;
    const head = $('seriesCard').querySelector('.card-head');
    head.replaceChildren(el('h2', 'Series'));
    if (pr && v.status === 'done') {
        const won = seriesWon(v, pr);
        const played = v.series.filter((s) => s.result).length;
        head.append(el('span', `${v.teams[0]} ${pr.wins[0]} – ${pr.wins[1]} ${v.teams[1]}`, 'series-score'),
            el('span', won ?? (isSelected(v) ? `${played} of ${v.series.length} played` : `first to ${pr.needed}`), won ? 'series-won' : 'muted small'));
    }
    $('seriesList').replaceChildren(...v.series.map((s, i) => {
        const res = resultText(v, s);
        const playing = !s.result && lastSnapshot && lastSnapshot.map === s.map && lastSnapshot.phase !== 'idle';
        const state = s.result ? 'done' : pr && pr.winner !== null && !isSelected(v) ? 'skip' : playing ? 'playing' : v.status === 'done' && pr && pr.next === i ? 'next' : '';
        const li = el('li', undefined, 'series-item ' + state);
        paintMap(li, s.map);
        const info = el('div', undefined, 'si-info');
        info.append(el('span', `Map ${i + 1}`, 'si-n'), el('strong', mapName(s.map)),
            el('span', `${s.pickedBy === null ? noPickLabel(v) : `${v.teams[s.pickedBy]} pick`} · ${sideText(v, s)}`, 'muted small'));
        li.append(info);
        const right = el('div', undefined, 'si-right');
        li.append(right);
        if (res) right.append(el('span', res, 'si-result' + (s.result.winner === null ? ' pending' : '')));
        else if (state === 'playing') right.append(el('span', 'Playing', 'si-playing'));
        else if (state === 'next') right.append(el('span', 'Up next', 'si-next'));
        else if (state === 'skip') right.append(el('span', 'Not needed', 'muted small'));
        return li;
    }));
}

function renderLog(v) {
    if (v.mode === 'ordered') {
        return $('vetoLog').replaceChildren(...v.series.map((s, i) => el('li', `Map ${i + 1}: ${mapName(s.map)} · ${sideText(v, s)}`)));
    }
    if (v.mode === 'random') {
        return $('vetoLog').replaceChildren(...v.series.map((s, i) => el('li', `Map ${i + 1}: ${mapName(s.map)} drawn · ${sideText(v, s)}`)));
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
    const title = pr ? `${v.teams[0]} ${pr.wins[0]} – ${pr.wins[1]} ${v.teams[1]} · ${formatLabel(v.format)}` : `${v.teams[0]} vs ${v.teams[1]} · ${formatLabel(v.format)}`;
    strip.replaceChildren(el('span', title, 'ss-title'), ...v.series.map((s, i) => {
        const r = s.result;
        const label = r && r.winner !== null ? `${i + 1}. ${mapName(s.map)} ${r.score[0]}–${r.score[1]}` : `${i + 1}. ${mapName(s.map)}`;
        const chip = el('span', label, 'ss-map' + (!r && s.map === current ? ' now' : '') + (r ? ' played' : '') + (pr && pr.winner !== null && !r && !isSelected(v) ? ' skip' : ''));
        if (r && r.winner !== null) chip.title = resultText(v, s);
        paintMap(chip, s.map);
        return chip;
    }));
    if (pr && pr.winner !== null && (!isSelected(v) || pr.complete)) strip.append(el('span', `${v.teams[pr.winner]} wins`, 'ss-won'));
}

onTab(() => schedulePoll());
pollVeto().then(schedulePoll);
