'use strict';
// Live radar (only when the host turns it on in the app). Frames arrive ~4 times per second as the SSE event
// "radar"; the canvas interpolates between the last two so dots move smoothly. Map images and calibration come
// from /api/radar/maps/<map> (extracted from the host's CS2 install); without them a plain grid is drawn.
// Uses helpers from common.js ($, el).

const RADAR_SIZE = 1024;
const DEAD_MARK_MS = 2500;
const SMOKE_RADIUS = 144; // game units
const SMOKE_SECONDS = 20;
const FLAME_RADIUS = 45;
const POP_MS = 700;
const TRAIL_MS = 1200;
const ASSETS_RETRY_MS = 5000;
const NADE_COLORS = { smoke: '#cfd3d6', fire: '#ff8a3c', flash: '#ffffff', he: '#ff5a3c', decoy: '#9aa39a' };
const RADAR_COLORS = { CT: '#5b9bd5', T: '#e0a84a', bomb: '#ff4d3d', text: '#f1efe6', grid: 'rgba(255,255,255,.06)' };

const radar = {
    prev: null,
    cur: null,
    interval: 250,
    map: null,
    assetsRetryAt: 0, // no map image yet: when to ask again (Infinity while a request is on its way)
    assets: null, // { posX, posY, scale, levels: [{ name, altitudeMin, altitudeMax, image }] }
    images: new Map(), // level name -> HTMLImageElement
    panes: new Map(), // level name -> { pane, canvas, label }
    labels: new Map(), // level name -> last label text written
    level: 'default', // the level shown on narrow screens
    deaths: new Map(), // player id -> { at, x, y, z, team }
    trails: new Map(), // flying grenade id -> [{ at, x, y, z }]
    pops: new Map(), // explosion id -> { at, kind, x, y, z }
    bounds: null, // fallback calibration from the positions seen (no map image)
    raf: 0,
    enabled: false, // host option on and a server running (from the scoreboard snapshot)
};

// Each viewer picks the height of the radar (the maps are square) or folds it; remembered in this browser.
const RADAR_SIZES = [200, 280, 360, 460, 560];
const RADAR_VIEW_STORE = 'lanhost-radar-view';
const radarView = { size: RADAR_SIZES.length - 1, collapsed: false };

function applyRadarView() {
    const card = $('radarCard');
    card.style.setProperty('--radar-size', `${RADAR_SIZES[radarView.size]}px`);
    card.classList.toggle('collapsed', radarView.collapsed);
    $('radarSmaller').disabled = radarView.size === 0;
    $('radarBigger').disabled = radarView.size === RADAR_SIZES.length - 1;
    $('radarCollapse').textContent = radarView.collapsed ? 'Expand' : 'Collapse';
    $('radarCollapse').setAttribute('aria-expanded', String(!radarView.collapsed));
    if (radarView.collapsed) stopRadarLoop();
    else if (radar.cur) startRadarLoop();
}

function initRadarView() {
    if (!$('radarCard')) return;
    try {
        const saved = JSON.parse(localStorage.getItem(RADAR_VIEW_STORE) ?? '{}');
        if (RADAR_SIZES[saved.size]) radarView.size = saved.size;
        radarView.collapsed = saved.collapsed === true;
    } catch { /* private mode or bad value: defaults */ }
    const change = (patch) => {
        Object.assign(radarView, patch);
        try { localStorage.setItem(RADAR_VIEW_STORE, JSON.stringify(radarView)); } catch { /* not remembered */ }
        applyRadarView();
    };
    $('radarSmaller').addEventListener('click', () => change({ size: Math.max(0, radarView.size - 1) }));
    $('radarBigger').addEventListener('click', () => change({ size: Math.min(RADAR_SIZES.length - 1, radarView.size + 1) }));
    $('radarCollapse').addEventListener('click', () => change({ collapsed: !radarView.collapsed }));
    applyRadarView();
}

/** Called by live.js on every snapshot: the card shows while the host has the radar on, data or not. */
function setRadarEnabled(on) {
    radar.enabled = on;
    const card = $('radarCard');
    if (!card) return;
    card.hidden = !on;
    if (!on) stopRadarLoop();
    else if (!radar.cur) showRadarWait(true);
}

function showRadarWait(waiting) {
    $('radarWait').hidden = !waiting;
    $('radarLevels').hidden = waiting;
    if (waiting) $('radarSwitch').hidden = true;
    else $('radarSwitch').hidden = $('radarSwitch').childElementCount === 0;
}

/** Called by live.js for every radar event (null = radar off or no data). */
function renderRadarFrame(frame) {
    const card = $('radarCard');
    if (!card) return;
    if (!frame) {
        card.hidden = !radar.enabled;
        radar.prev = radar.cur = null;
        stopRadarLoop();
        showRadarWait(true);
        return;
    }
    card.hidden = false;
    showRadarWait(false);
    const now = performance.now();
    if (frame.map !== radar.map) loadRadarMap(frame.map);
    else if (!radar.assets && now >= radar.assetsRetryAt) loadRadarAssets(frame.map);
    if (radar.cur) {
        // Track deaths for the short-lived X mark.
        const before = new Map(radar.cur.players.map((p) => [p.id, p]));
        for (const p of frame.players) if (!p.alive && before.get(p.id)?.alive) radar.deaths.set(p.id, { at: now, x: p.x, y: p.y, z: p.z, team: p.team });
        const gap = now - radar.cur.received;
        if (gap > 50 && gap < 1500) radar.interval = radar.interval * 0.8 + gap * 0.2;
    }
    radar.prev = radar.cur;
    radar.cur = { ...frame, received: now };
    trackGrenades(frame, now);
    if (!radar.assets) growBounds(frame);
    startRadarLoop();
}

function loadRadarMap(map) {
    radar.map = map;
    radar.assets = null;
    radar.bounds = null;
    radar.images.clear();
    radar.deaths.clear();
    radar.trails.clear();
    radar.pops.clear();
    buildRadarPanes([{ name: 'default', altitudeMin: -1e9, altitudeMax: 1e9, image: null }]);
    loadRadarAssets(map);
}

/** The host may still be extracting the images (first time, CS2 update): asked again until they are there. */
async function loadRadarAssets(map) {
    radar.assetsRetryAt = Infinity;
    try {
        const res = await fetch(`/api/radar/maps/${encodeURIComponent(map)}`, { cache: 'no-store' });
        const data = await res.json();
        if (radar.map !== map || !data.available) return;
        radar.assets = data;
        buildRadarPanes(data.levels);
        for (const level of data.levels) {
            if (!level.image) continue;
            const img = new Image();
            img.decoding = 'async';
            img.src = `/api/radar/images/${encodeURIComponent(level.image)}`;
            radar.images.set(level.name, img);
        }
    } catch {
        // No assets: grid fallback.
    } finally {
        if (radar.map === map) radar.assetsRetryAt = performance.now() + ASSETS_RETRY_MS;
    }
}

/** Remembers where grenades flew (trail) and when each explosion was first seen (it comes in several frames). */
function trackGrenades(frame, now) {
    for (const e of frame.effects ?? []) {
        if (e.state === 'pop') {
            if (!radar.pops.has(e.id)) radar.pops.set(e.id, { at: now, kind: e.kind, x: e.x, y: e.y, z: e.z });
        } else if (e.state === 'fly') {
            const key = `${e.kind}:${e.id}`;
            const trail = radar.trails.get(key) ?? [];
            const last = trail.at(-1);
            if (last && Math.hypot(e.x - last.x, e.y - last.y) > 900) trail.length = 0; // entity number reused
            trail.push({ at: now, x: e.x, y: e.y, z: e.z });
            radar.trails.set(key, trail);
        }
    }
    for (const [key, trail] of radar.trails) {
        while (trail.length && now - trail[0].at > TRAIL_MS) trail.shift();
        if (!trail.length) radar.trails.delete(key);
    }
    // Kept longer than drawn: the same explosion is still being repeated by the plugin.
    for (const [id, p] of radar.pops) if (now - p.at > 5000) radar.pops.delete(id);
}

const levelLabel = (name, count) => (count < 2 ? '' : name === 'default' ? 'Upper' : name.charAt(0).toUpperCase() + name.slice(1));

/** One square canvas per level; narrow screens show one level at a time with a switch. */
function buildRadarPanes(levels) {
    const wrap = $('radarLevels');
    const switcher = $('radarSwitch');
    radar.panes.clear();
    radar.labels.clear();
    const panes = [];
    const buttons = [];
    if (!levels.some((l) => l.name === radar.level)) radar.level = 'default';
    for (const level of levels) {
        const pane = el('div', undefined, 'radar-pane' + (level.name === radar.level ? ' on' : ''));
        const canvas = document.createElement('canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', `Radar ${levelLabel(level.name, levels.length) || mapName(radar.map ?? '')}`);
        const label = el('div', levelLabel(level.name, levels.length), 'radar-level');
        label.hidden = levels.length < 2;
        pane.append(canvas, label);
        panes.push(pane);
        radar.panes.set(level.name, { pane, canvas, label });
        if (levels.length > 1) {
            const btn = el('button', levelLabel(level.name, levels.length), 'radar-tab' + (level.name === radar.level ? ' on' : ''));
            btn.type = 'button';
            btn.dataset.level = level.name;
            btn.addEventListener('click', () => {
                radar.level = level.name;
                for (const [name, p] of radar.panes) p.pane.classList.toggle('on', name === level.name);
                for (const b of switcher.querySelectorAll('.radar-tab')) b.classList.toggle('on', b.dataset.level === level.name);
            });
            buttons.push(btn);
        }
    }
    wrap.replaceChildren(...panes);
    wrap.classList.toggle('multi', levels.length > 1);
    switcher.replaceChildren(...buttons);
    switcher.hidden = buttons.length === 0;
}

/** Without calibration: fit the area the players have walked so far (never shrinks, so dots do not jump). */
function growBounds(frame) {
    for (const p of frame.players) {
        const b = radar.bounds ?? { minX: p.x, maxX: p.x, minY: p.y, maxY: p.y };
        b.minX = Math.min(b.minX, p.x); b.maxX = Math.max(b.maxX, p.x);
        b.minY = Math.min(b.minY, p.y); b.maxY = Math.max(b.maxY, p.y);
        radar.bounds = b;
    }
}

function calibration() {
    if (radar.assets) return radar.assets;
    const b = radar.bounds;
    if (!b) return null;
    const span = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1000) * 1.15;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    return { posX: cx - span / 2, posY: cy + span / 2, scale: span / RADAR_SIZE, levels: [{ name: 'default', altitudeMin: -1e9, altitudeMax: 1e9 }] };
}

function levelOf(cal, z) {
    const hit = cal.levels.find((l) => l.name !== 'default' && z >= l.altitudeMin && z < l.altitudeMax);
    return hit ? hit.name : 'default';
}

const lerp = (a, b, t) => a + (b - a) * t;
function lerpAngle(a, b, t) {
    const d = ((b - a + 540) % 360) - 180;
    return a + d * t;
}

/** Positions to draw now: between the previous and the current frame (one interval behind, always smooth). */
function interpolated(now) {
    const cur = radar.cur;
    if (!cur) return [];
    const prev = radar.prev ? new Map(radar.prev.players.map((p) => [p.id, p])) : new Map();
    const t = Math.max(0, Math.min(1, (now - cur.received) / radar.interval));
    return cur.players.map((p) => {
        const a = prev.get(p.id);
        if (!a || !a.alive || !p.alive || Math.hypot(p.x - a.x, p.y - a.y) > 600) return p; // respawn/teleport: no slide
        return { ...p, x: lerp(a.x, p.x, t), y: lerp(a.y, p.y, t), z: lerp(a.z, p.z, t), yaw: lerpAngle(a.yaw, p.yaw, t) };
    });
}

/** Grenades go under the players. `units` = pixels per game unit. */
function drawGrenades(ctx, now, toPx, onLevel, units) {
    const effects = radar.cur?.effects ?? [];
    for (const e of effects) {
        if (e.state !== 'on' || !onLevel(e.z)) continue;
        if (e.kind === 'fire') {
            const flicker = 0.4 + 0.12 * Math.sin(now / 90 + e.id);
            ctx.fillStyle = NADE_COLORS.fire;
            ctx.globalAlpha = flicker;
            // One path: overlapping flames do not add up.
            ctx.beginPath();
            for (const f of e.flames ?? []) {
                const [x, y] = toPx(f[0], f[1]);
                ctx.moveTo(x + FLAME_RADIUS * units, y);
                ctx.arc(x, y, FLAME_RADIUS * units, 0, Math.PI * 2);
            }
            ctx.fill();
        } else if (e.kind === 'smoke') {
            const [x, y] = toPx(e.x, e.y);
            const age = (e.age ?? 0) + (now - radar.cur.received) / 1000;
            const left = Math.max(0, 1 - age / SMOKE_SECONDS);
            const r = SMOKE_RADIUS * units * Math.min(1, 0.35 + age * 1.3);
            ctx.fillStyle = NADE_COLORS.smoke;
            ctx.globalAlpha = 0.3 + 0.3 * Math.min(1, left * 6);
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
            // Time left: the ring closes as the smoke runs out; its color is the thrower's side.
            ctx.globalAlpha = 0.95;
            ctx.strokeStyle = RADAR_COLORS[e.team] ?? NADE_COLORS.smoke;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2);
            ctx.stroke();
        }
    }
    const before = new Map((radar.prev?.effects ?? []).filter((e) => e.state === 'fly').map((e) => [`${e.kind}:${e.id}`, e]));
    const t = radar.cur ? Math.max(0, Math.min(1, (now - radar.cur.received) / radar.interval)) : 1;
    for (const e of effects) {
        if (e.state !== 'fly' || !onLevel(e.z)) continue;
        const key = `${e.kind}:${e.id}`;
        let a = before.get(key);
        if (a && Math.hypot(e.x - a.x, e.y - a.y) > 900) a = null;
        const [x, y] = a ? toPx(lerp(a.x, e.x, t), lerp(a.y, e.y, t)) : toPx(e.x, e.y);
        const trail = (radar.trails.get(key) ?? []).slice(0, -1); // the last point is where the dot is heading
        ctx.strokeStyle = NADE_COLORS[e.kind];
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 3;
        ctx.beginPath();
        trail.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...toPx(p.x, p.y)));
        if (trail.length) { ctx.lineTo(x, y); ctx.stroke(); }
        ctx.globalAlpha = 1;
        ctx.fillStyle = NADE_COLORS[e.kind];
        ctx.strokeStyle = RADAR_COLORS[e.team] ?? '#0b0d0b';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    }
    for (const p of radar.pops.values()) {
        const k = (now - p.at) / POP_MS;
        if (k >= 1 || !onLevel(p.z)) continue;
        const [x, y] = toPx(p.x, p.y);
        ctx.fillStyle = ctx.strokeStyle = NADE_COLORS[p.kind];
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(x, y, 10 + 34 * k, 0, Math.PI * 2);
        ctx.globalAlpha = (1 - k) * (p.kind === 'flash' ? 0.85 : 0.45);
        ctx.fill();
        ctx.globalAlpha = 1 - k;
        ctx.stroke();
    }
    ctx.globalAlpha = 1;
}

function drawRadar() {
    radar.raf = 0;
    const cal = calibration();
    const now = performance.now();
    const players = interpolated(now);
    for (const [id, d] of radar.deaths) if (now - d.at > DEAD_MARK_MS) radar.deaths.delete(id);
    const counts = new Map();
    for (const p of players) if (p.alive && cal) counts.set(levelOf(cal, p.z), (counts.get(levelOf(cal, p.z)) ?? 0) + 1);

    for (const [name, { canvas, label }] of radar.panes) {
        if (radar.panes.size > 1) {
            // Only on change: the i18n layer rewrites the text node, so compare with what we last wrote.
            const text = `${levelLabel(name, radar.panes.size)} · ${counts.get(name) ?? 0}`;
            if (radar.labels.get(name) !== text) {
                radar.labels.set(name, text);
                label.textContent = text;
                const tab = document.querySelector(`#radarSwitch .radar-tab[data-level="${name}"]`);
                if (tab) tab.textContent = text;
            }
        }
        const size = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
        if (!size) continue;
        if (canvas.width !== size) canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        const k = size / RADAR_SIZE;
        const mark = Math.max(1, 480 / canvas.clientWidth);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, size, size);
        const img = radar.images.get(name);
        if (img && img.complete && img.naturalWidth) ctx.drawImage(img, 0, 0, size, size);
        else drawGrid(ctx, size);
        if (!cal) continue;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        const toPx = (x, y) => [(x - cal.posX) / cal.scale, (cal.posY - y) / cal.scale];
        const onLevel = (z) => radar.panes.size < 2 || levelOf(cal, z) === name;

        drawGrenades(ctx, now, toPx, onLevel, 1 / cal.scale);

        for (const d of radar.deaths.values()) {
            if (!onLevel(d.z)) continue;
            const [x, y] = toPx(d.x, d.y);
            ctx.globalAlpha = 1 - (now - d.at) / DEAD_MARK_MS;
            ctx.strokeStyle = RADAR_COLORS[d.team];
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(x - 9, y - 9); ctx.lineTo(x + 9, y + 9);
            ctx.moveTo(x + 9, y - 9); ctx.lineTo(x - 9, y + 9);
            ctx.stroke();
            ctx.globalAlpha = 1;
        }

        const bomb = radar.cur?.bomb;
        if (bomb && bomb.state !== 'carried' && onLevel(bomb.z)) {
            const [x, y] = toPx(bomb.x, bomb.y);
            const blink = bomb.state === 'planted' ? 0.55 + 0.45 * Math.abs(Math.sin(now / 250)) : 1;
            ctx.globalAlpha = blink;
            ctx.fillStyle = RADAR_COLORS.bomb;
            ctx.fillRect(x - 8, y - 8, 16, 16);
            ctx.strokeStyle = '#1c130c';
            ctx.lineWidth = 3;
            ctx.strokeRect(x - 8, y - 8, 16, 16);
            ctx.globalAlpha = 1;
        }

        ctx.font = '600 20px "DM Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        for (const p of players) {
            if (!p.alive || !onLevel(p.z)) continue;
            // Small radar: dots and names keep a readable size instead of shrinking with the map.
            ctx.save();
            ctx.translate(...toPx(p.x, p.y));
            ctx.scale(mark, mark);
            const x = 0;
            const y = 0;
            const rad = (-p.yaw * Math.PI) / 180; // game yaw is counter-clockwise, canvas y points down
            const color = RADAR_COLORS[p.team];
            // View direction: a short wedge in front of the dot.
            ctx.fillStyle = color;
            ctx.globalAlpha = 0.35;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.arc(x, y, 46, rad - 0.42, rad + 0.42);
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.beginPath();
            ctx.arc(x, y, 11, 0, Math.PI * 2);
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = '#0b0d0b';
            ctx.stroke();
            const blind = (p.blind ?? 0) - (now - radar.cur.received) / 1000;
            if (blind > 0) {
                // Flashed: the dot turns white and gets its color back as the sight returns.
                ctx.fillStyle = '#ffffff';
                ctx.globalAlpha = Math.min(1, 0.25 + blind / 2);
                ctx.beginPath();
                ctx.arc(x, y, 11, 0, Math.PI * 2);
                ctx.fill();
                ctx.globalAlpha = 1;
                ctx.strokeStyle = color;
                ctx.stroke();
            }
            if (bomb && bomb.state === 'carried' && bomb.carrier === p.id) {
                ctx.strokeStyle = RADAR_COLORS.bomb;
                ctx.lineWidth = 4;
                ctx.beginPath();
                ctx.arc(x, y, 17, 0, Math.PI * 2);
                ctx.stroke();
            }
            ctx.fillStyle = RADAR_COLORS.text;
            ctx.lineWidth = 5;
            ctx.strokeStyle = 'rgba(0,0,0,.75)';
            const name = p.name.length > 10 ? p.name.slice(0, 9) + '…' : p.name;
            ctx.strokeText(name, x, y + 36);
            ctx.fillText(name, x, y + 36);
            ctx.restore();
        }
    }
    if (radar.cur && !$('radarCard').hidden && !document.hidden) radar.raf = requestAnimationFrame(drawRadar);
}

function drawGrid(ctx, size) {
    ctx.fillStyle = '#101310';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = RADAR_COLORS.grid;
    ctx.lineWidth = 1;
    const step = size / 16;
    ctx.beginPath();
    for (let i = 1; i < 16; i++) {
        ctx.moveTo(i * step, 0); ctx.lineTo(i * step, size);
        ctx.moveTo(0, i * step); ctx.lineTo(size, i * step);
    }
    ctx.stroke();
}

function startRadarLoop() {
    if (!radarView.collapsed && !radar.raf && !document.hidden) radar.raf = requestAnimationFrame(drawRadar);
}
function stopRadarLoop() {
    if (radar.raf) cancelAnimationFrame(radar.raf);
    radar.raf = 0;
}
document.addEventListener('visibilitychange', () => (document.hidden ? stopRadarLoop() : startRadarLoop()));

/** Polling fallback (browsers without EventSource): live.js calls this with its own poll. */
async function pollRadar() {
    try {
        const res = await fetch('/api/radar', { cache: 'no-store' });
        const data = res.ok ? await res.json() : null;
        renderRadarFrame(data && data.available ? data.frame : null);
    } catch {
        renderRadarFrame(null);
    }
}

initRadarView();
