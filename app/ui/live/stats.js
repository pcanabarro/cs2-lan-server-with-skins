'use strict';
// Stats tab: leaderboard, records, maps, weapons and match history from /api/stats. Uses common.js.

let stats = null;
let statsLoadedAt = 0;
let sortKey = 'rating';
let sortDir = -1;
let openPlayer = null;
let openMatch = null;

const num = (v, digits = 0) => (v === null || v === undefined ? '-' : digits ? Number(v).toFixed(digits) : String(v));
const winPct = (p) => (p.wins + p.losses + p.draws ? Math.round((p.wins / (p.wins + p.losses + p.draws)) * 100) : null);
const SORTERS = {
    name: (p) => p.name.toLowerCase(),
    form: (p) => p.form.filter((r) => r === 'W').length,
    winPct: (p) => winPct(p) ?? -1,
    aces: (p) => p.multiKills[4],
};

// ---------- filter: the server computes the whole page for a period and/or some matches ----------

const statsFilter = { period: 'all', matches: 'all', from: '', to: '', picked: new Set() };

/** Period as [from, to] in ms, in the visitor's own days. */
function statsRange() {
    const { period, from, to } = statsFilter;
    const midnight = new Date().setHours(0, 0, 0, 0);
    if (period === 'today') return [midnight, null];
    if (period === '7' || period === '30') return [new Date(midnight).setDate(new Date(midnight).getDate() - Number(period) + 1), null];
    if (period !== 'custom') return [null, null];
    return [from ? new Date(`${from}T00:00:00`).getTime() : null, to ? new Date(`${to}T23:59:59.999`).getTime() : null];
}

function statsQuery() {
    const query = new URLSearchParams();
    const [from, to] = statsRange();
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    if (statsFilter.matches === 'pick') {
        if (statsFilter.picked.size) query.set('ids', [...statsFilter.picked].join(','));
    } else if (statsFilter.matches !== 'all') query.set('last', statsFilter.matches);
    const text = query.toString();
    return text && `?${text}`;
}

function applyStatsFilter() {
    // Player ids belong to one report.
    openPlayer = null;
    renderStatsFilter();
    loadStats(true);
}

function renderStatsFilter() {
    const { period, matches } = statsFilter;
    $('statsFilter').hidden = !stats?.total;
    document.querySelectorAll('#statsPeriod button').forEach((b) => b.classList.toggle('on', b.dataset.period === period));
    document.querySelectorAll('#statsMatches button').forEach((b) => b.classList.toggle('on', b.dataset.matches === matches));
    $('statsDates').hidden = period !== 'custom';
    $('statsClear').hidden = period === 'all' && matches === 'all';
    $('statsPicker').hidden = matches !== 'pick';
    if (matches === 'pick') renderMatchPicker();
}

function renderMatchPicker() {
    const [from, to] = statsRange();
    const list = (stats?.choices ?? []).filter((m) => m.startedAt >= (from ?? 0) && m.startedAt <= (to ?? Infinity));
    const box = $('statsPicker');
    // Same list as before (30 s refresh): keep the scroll and the focus.
    const key = list.map((m) => `${m.id}${m.score}`).join();
    if (box.dataset.key !== key) {
        box.dataset.key = key;
        box.replaceChildren(...(list.length ? list.map((m) => {
            const row = el('label', undefined, 'pick');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.value = m.id;
            row.append(input, el('strong', mapName(m.map)), el('span', `${m.score[0]}:${m.score[1]}`, 'pick-score'), el('span', fmtDateTime(m.startedAt), 'muted small'));
            return row;
        }) : [el('p', stats?.choices.length ? 'No matches in this period.' : 'No public matches yet.', 'muted')]));
    }
    box.querySelectorAll('input').forEach((i) => { i.checked = statsFilter.picked.has(i.value); });
}

$('statsPeriod').addEventListener('click', (e) => {
    const period = e.target.closest('button')?.dataset.period;
    if (!period) return;
    statsFilter.period = period;
    statsFilter.picked.clear(); // may be outside the new period
    applyStatsFilter();
});
$('statsMatches').addEventListener('click', (e) => {
    const matches = e.target.closest('button')?.dataset.matches;
    if (!matches) return;
    statsFilter.matches = matches;
    applyStatsFilter();
});
$('statsPicker').addEventListener('change', (e) => {
    if (e.target.checked) statsFilter.picked.add(e.target.value);
    else statsFilter.picked.delete(e.target.value);
    applyStatsFilter();
});
for (const [id, key] of [['statsFrom', 'from'], ['statsTo', 'to']]) {
    $(id).addEventListener('change', () => {
        statsFilter[key] = $(id).value;
        statsFilter.picked.clear();
        applyStatsFilter();
    });
}
$('statsClear').addEventListener('click', () => {
    Object.assign(statsFilter, { period: 'all', matches: 'all', from: '', to: '' });
    statsFilter.picked.clear();
    $('statsFrom').value = $('statsTo').value = '';
    applyStatsFilter();
});

async function loadStats(force) {
    if (!force && stats && Date.now() - statsLoadedAt < 20_000) return;
    const query = statsQuery();
    try {
        const res = await fetch(`/api/stats${query}`, { cache: 'no-store' });
        const data = await res.json();
        if (query !== statsQuery()) return; // the filter changed meanwhile: a newer request is on its way
        statsLoadedAt = Date.now();
        if (!data.available) {
            showStatsEmpty(data.error ? `Stats are unavailable: ${data.error}` : 'Stats open when the host app is running.');
            return;
        }
        stats = data;
        // A chosen match that is no longer public is not in the list, so nobody could untick it.
        const gone = [...statsFilter.picked].filter((id) => !data.choices.some((m) => m.id === id));
        if (gone.length) {
            gone.forEach((id) => statsFilter.picked.delete(id));
            return loadStats(true);
        }
        renderStatsFilter();
        renderStats();
    } catch {
        if (!stats) showStatsEmpty('Could not load the stats. Retrying...');
    }
}

function showStatsEmpty(text) {
    $('statsEmpty').hidden = false;
    $('statsEmpty').textContent = text;
    $('statsBody').hidden = true;
}

function renderStats() {
    if (!stats.totals.matches && statsQuery()) {
        $('statsSub').textContent = 'Matches the host made public.';
        return showStatsEmpty('No matches with these filters.');
    }
    if (!stats.totals.matches) return showStatsEmpty('No public matches yet. Stats show up here when the host makes a match public.');
    $('statsEmpty').hidden = true;
    $('statsBody').hidden = false;
    const t = stats.totals;
    $('statsSub').textContent = statsQuery()
        ? `Showing ${t.matches} of ${stats.total} matches. Updated ${new Date(stats.generatedAt).toLocaleTimeString(I18N.locale())}.`
        : `${t.matches} public match${t.matches === 1 ? '' : 'es'}. Updated ${new Date(stats.generatedAt).toLocaleTimeString(I18N.locale())}.`;

    const tiles = [
        ['Matches', t.matches], ['Rounds', t.rounds], ['Kills', t.kills], ['Headshots', t.headshotPercent === null ? '-' : `${t.headshotPercent}%`],
        ['Players', t.players], ['Hours played', t.hours], ['Aces', t.aces],
    ];
    $('statTiles').replaceChildren(...tiles.map(([label, value]) => {
        const d = el('div', undefined, 'tile');
        d.append(el('strong', value), el('span', label));
        return d;
    }));

    renderLeaderboard();
    renderRecords();
    renderMaps();
    renderWeapons();
    renderHistory();
}

function visiblePlayers() {
    const bots = $('showBots').checked;
    const list = stats.players.filter((p) => bots || !p.bot);
    const get = SORTERS[sortKey] ?? ((p) => p[sortKey] ?? -1);
    return list.sort((a, b) => {
        const x = get(a);
        const y = get(b);
        return (x < y ? -1 : x > y ? 1 : 0) * sortDir || b.kills - a.kills;
    });
}

function renderLeaderboard() {
    document.querySelectorAll('#leader th[data-sort]').forEach((th) => {
        th.classList.toggle('sorted', th.dataset.sort === sortKey);
        th.dataset.dir = th.dataset.sort === sortKey ? (sortDir > 0 ? 'asc' : 'desc') : '';
    });
    const rows = [];
    visiblePlayers().forEach((p, i) => {
        const tr = el('tr', undefined, 'prow' + (openPlayer === p.id ? ' open' : ''));
        tr.tabIndex = 0;
        const name = el('td', undefined, 'name');
        name.append(el('span', p.name, 'n'));
        if (p.bot) name.append(el('span', 'BOT', 'bot'));
        const form = el('td', undefined, 'opt form');
        form.append(...p.form.slice(0, 5).map((r) => el('span', r, 'f-' + r)));
        const wp = winPct(p);
        tr.append(
            el('td', i + 1, 'rank'), name, form,
            el('td', p.matches),
            el('td', wp === null ? '-' : `${wp}%`),
            el('td', p.kills, 'opt'), el('td', p.deaths, 'opt'),
            el('td', num(p.kd, 2), p.kd >= 1.1 ? 'pos' : p.kd < 0.9 ? 'neg' : ''),
            el('td', num(p.adr)),
            el('td', p.hsPercent === null ? '-' : `${p.hsPercent}%`, 'opt'),
            el('td', p.adr === null ? '-' : `${p.firstKills}-${p.firstDeaths}`, 'opt2'),
            el('td', p.adr === null ? '-' : p.clutchesWon, 'opt2'),
            el('td', p.adr === null ? '-' : p.multiKills[4], 'opt2'),
            el('td', num(p.rating, 2), 'rating ' + ratingClass(p.rating)),
            el('td', num(p.lanRating, 2), 'rating ' + ratingClass(p.lanRating)),
        );
        const toggle = () => { openPlayer = openPlayer === p.id ? null : p.id; renderLeaderboard(); };
        tr.addEventListener('click', toggle);
        tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
        rows.push(tr);
        if (openPlayer === p.id) rows.push(playerDetail(p));
    });
    if (!rows.length) {
        const tr = el('tr', undefined, 'empty');
        const td = el('td', 'Only bots played so far. Tick "Show bots" to see them.');
        td.colSpan = 15;
        tr.append(td);
        rows.push(tr);
    }
    $('leaderBody').replaceChildren(...rows);
}

function playerDetail(p) {
    const tr = el('tr', undefined, 'detail');
    const td = el('td');
    td.colSpan = 15;
    const wrap = el('div', undefined, 'pdetail');

    const facts = el('div', undefined, 'pfacts');
    const fact = (label, value) => {
        const d = el('div', undefined, 'fact');
        d.append(el('strong', value), el('span', label));
        facts.append(d);
    };
    fact('Record', `${p.wins}W ${p.losses}L${p.draws ? ` ${p.draws}D` : ''}`);
    fact('Kills / round', num(p.kpr, 2));
    fact('Assists', p.assists);
    if (p.adr !== null) {
        fact('Flash assists', p.flashAssists);
        fact('Grenade damage', p.utilityDamage);
        fact('Clutches', `${p.clutchesWon}/${p.clutchesWon + p.clutchesLost}${p.bestClutch ? ` · best 1v${p.bestClutch}` : ''}`);
        fact('Bombs', `${p.plants} planted · ${p.defuses} defused`);
        fact('Multi-kills', `${p.multiKills[1]}×2K ${p.multiKills[2]}×3K ${p.multiKills[3]}×4K ${p.multiKills[4]}×5K`);
    }
    if (p.mvps) fact('MVPs', p.mvps);
    if (p.best) fact('Best match', `${p.best.kills} kills · ${mapName(p.best.map)}`);
    const special = Object.entries({ penetrated: 'wallbangs', noscope: 'no-scopes', throughsmoke: 'through smoke', attackerblind: 'while flashed', attackerinair: 'in the air' })
        .filter(([k]) => p.special[k]).map(([k, label]) => `${p.special[k]} ${label}`);
    if (special.length) fact('Highlights', special.join(' · '));
    wrap.append(facts);

    if (p.weapons.length) {
        const box = el('div', undefined, 'pbox');
        box.append(el('h3', 'Weapons'));
        const max = p.weapons[0].kills;
        for (const w of p.weapons) box.append(bar(weaponName(w.weapon), w.kills, max, `${w.kills} · ${w.hsPercent}% HS`));
        wrap.append(box);
    }
    if (p.maps.length) {
        const box = el('div', undefined, 'pbox');
        box.append(el('h3', 'Maps'));
        const max = p.maps[0].matches;
        for (const m of p.maps) box.append(bar(mapName(m.map), m.matches, max, `${m.matches} · ${m.wins}W`, m.map));
        wrap.append(box);
    }
    td.append(wrap);
    tr.append(td);
    return tr;
}

function bar(label, value, max, text, map) {
    const row = el('div', undefined, 'bar');
    const fill = el('div', undefined, 'fill');
    fill.style.width = `${max ? Math.max(4, (value / max) * 100) : 0}%`;
    if (map) paintMap(fill, map);
    row.append(el('span', label, 'bl'), fill, el('span', text, 'bv'));
    return row;
}

function renderRecords() {
    $('records').replaceChildren(...(stats.records.length ? stats.records.map((r) => {
        const d = el('div', undefined, 'record');
        d.append(el('span', r.label, 'rl'), el('strong', r.value, 'rv'), el('span', r.player, 'rp'));
        d.append(el('span', r.map ? `${r.detail} · ${mapName(r.map)} · ${fmtDate(r.at)}` : r.detail, 'rd'));
        return d;
    }) : [el('p', 'Records show up after the first detailed match.', 'muted')]));
}

function renderMaps() {
    $('mapsList').replaceChildren(...stats.maps.map((m) => {
        const d = el('div', undefined, 'map-row');
        paintMap(d, m.map);
        const head = el('div', undefined, 'map-head');
        head.append(el('strong', mapName(m.map)), el('span', `${m.matches} match${m.matches === 1 ? '' : 'es'} · ${m.avgRounds} rounds avg`, 'muted small'));
        d.append(head);
        const sides = m.ctRounds + m.tRounds;
        if (sides) {
            const ct = Math.round((m.ctRounds / sides) * 100);
            const split = el('div', undefined, 'split');
            const a = el('span', `CT ${ct}%`, 'ct');
            const b = el('span', `T ${100 - ct}%`, 't');
            a.style.flexBasis = `${ct}%`;
            b.style.flexBasis = `${100 - ct}%`;
            split.append(a, b);
            d.append(split);
        }
        return d;
    }));
}

function renderWeapons() {
    const list = stats.weapons;
    if (!list.length) return $('weaponBars').replaceChildren(el('p', 'Weapon stats show up after the first detailed match.', 'muted'));
    const max = list[0].kills;
    $('weaponBars').replaceChildren(...list.map((w) => bar(weaponName(w.weapon), w.kills, max, `${w.kills} · ${w.hsPercent}% HS`)));
}

function renderHistory() {
    $('history').replaceChildren(...(stats.matches.length
        ? stats.matches.map((m) => matchCard(m, openMatch === m.id, () => { openMatch = openMatch === m.id ? null : m.id; renderHistory(); }))
        : [el('p', 'No public matches yet.', 'muted')]));
}

/** One match: click the header to open its rounds and players. Also used by the Matches tab. */
function matchCard(m, open, toggle) {
    const item = el('div', undefined, 'hmatch' + (open ? ' open' : ''));
    const head = el('button', undefined, 'hhead');
    head.type = 'button';
    paintMap(head, m.map);
    const won = m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : -1;
    const score = el('div', undefined, 'hscore');
    score.append(el('span', m.labels[0], 'lab ' + (m.labels[0] === 'CT' ? 'ct' : '')), el('strong', m.score[0], won === 0 ? 'win' : ''), el('span', ':'),
        el('strong', m.score[1], won === 1 ? 'win' : ''), el('span', m.labels[1], 'lab ' + (m.labels[1] === 'T' ? 't' : '')));
    const info = el('div', undefined, 'hinfo');
    info.append(el('strong', mapName(m.map)), el('span', `${fmtDateTime(m.startedAt)}${m.durationMin ? ` · ${m.durationMin} min` : ''}${m.finished ? '' : ' · unfinished'}`, 'muted small'));
    head.append(info, score);
    head.setAttribute('aria-expanded', String(open));
    head.addEventListener('click', toggle);
    item.append(head);
    if (open) item.append(matchDetail(m));
    return item;
}

/** Only the Matches tab has demos (the ones of public matches). */
function demoLinks(m) {
    const row = el('div', undefined, 'demo-links');
    for (const d of m.demos) {
        const mb = `${Math.max(1, Math.round(d.size / 1024 ** 2))} MB`;
        const a = el('a', `Download demo · ${d.durationSec === null ? mb : `${Math.max(1, Math.round(d.durationSec / 60))} min · ${mb}`}`, 'btn small');
        a.href = `/api/public-matches/${encodeURIComponent(m.id)}/demo/${encodeURIComponent(d.name)}`;
        a.title = d.name;
        a.setAttribute('download', d.name);
        row.append(a);
    }
    return row;
}

function matchDetail(m) {
    const box = el('div', undefined, 'hdetail');
    if (m.demos?.length) box.append(demoLinks(m));
    if (m.rounds.length) {
        const r = el('div', undefined, 'rounds small-rounds');
        m.rounds.forEach((x, i) => {
            const s = el('span', REASON_ICONS[x.reason] ?? '•', 'slot ' + teamClass(x.winner));
            s.title = `Round ${i + 1}: ${x.winner ?? '?'} (${x.reason})`;
            r.append(s);
            const max = m.maxRounds || 24;
            if (roundGap(i + 1, m.rounds.length, max, m.otMaxRounds || 6)) r.append(el('span', undefined, i + 1 >= Math.max(1, Math.floor(max / 2)) * 2 ? 'half ot' : 'half'));
        });
        box.append(r);
    }
    const table = el('table', undefined, 'mini');
    const head = el('tr');
    for (const h of ['Player', 'K', 'D', 'A', 'ADR', 'HS%', 'Rating 1.0', 'Rating 3.0']) head.append(el('th', h, h === 'Player' ? 'name' : h === 'HS%' ? 'opt' : ''));
    table.append(el('thead'));
    table.tHead.append(head);
    const body = el('tbody');
    for (const side of ['A', 'B']) {
        const label = m.labels[side === 'A' ? 0 : 1];
        const sep = el('tr', undefined, 'sep');
        const td = el('td', label, label === 'CT' ? 'ct' : label === 'T' ? 't' : '');
        td.colSpan = 8;
        sep.append(td);
        body.append(sep);
        for (const p of m.players.filter((x) => x.team === side)) {
            const tr = el('tr');
            tr.append(el('td', p.name, 'name'), el('td', p.kills, 'k'), el('td', p.deaths), el('td', p.assists), el('td', num(p.adr)),
                el('td', p.hsPercent === null ? '-' : `${p.hsPercent}%`, 'opt'), el('td', num(p.rating, 2), ratingClass(p.rating)), el('td', num(p.lanRating, 2), 'rating ' + ratingClass(p.lanRating)));
            body.append(tr);
        }
    }
    table.append(body);
    box.append(table);
    if (!m.detailed) box.append(el('p', 'Known from round backups only: no ADR, headshots or round details.', 'muted small'));
    return box;
}

document.querySelectorAll('#leader th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (sortKey === key) sortDir = -sortDir;
        else { sortKey = key; sortDir = key === 'name' ? 1 : -1; }
        renderLeaderboard();
    });
});
$('showBots').addEventListener('change', () => stats && renderLeaderboard());

// Load when the tab opens, refresh every 30 s while it stays open.
let statsTimer = null;
onTab((tab) => {
    clearInterval(statsTimer);
    if (tab !== 'stats') return;
    loadStats(false);
    statsTimer = setInterval(() => loadStats(true), 30_000);
});
