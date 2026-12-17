'use strict';
// Live radar (only when the host turns it on in the app). Frames arrive ~4 times per second as the SSE event
// "radar"; the canvas interpolates between the last two so dots move smoothly. Map images and calibration come
// from /api/radar/maps/<map> (extracted from the host's CS2 install); without them a plain grid is drawn.
// Uses helpers from common.js ($, el).

const RADAR_SIZE = 1024;
const DEAD_MARK_MS = 2500;
const RADAR_COLORS = { CT: '#5b9bd5', T: '#e0a84a', bomb: '#ff4d3d', text: '#f1efe6', grid: 'rgba(255,255,255,.06)' };

const radar = {
    prev: null,
    cur: null,
    interval: 250,
    map: null,
    assets: null, // { posX, posY, scale, levels: [{ name, altitudeMin, altitudeMax, image }] }
    images: new Map(), // level name -> HTMLImageElement
    panes: new Map(), // level name -> { pane, canvas, label }
    labels: new Map(), // level name -> last label text written
    level: 'default', // the level shown on narrow screens
    deaths: new Map(), // player id -> { at, x, y, z, team }
    bounds: null, // fallback calibration from the positions seen (no map image)
    raf: 0,
    enabled: false, // host option on and a server running (from the scoreboard snapshot)
};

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
    if (frame.map !== radar.map) loadRadarMap(frame.map);
    const now = performance.now();
    if (radar.cur) {
        // Track deaths for the short-lived X mark.
        const before = new Map(radar.cur.players.map((p) => [p.id, p]));
        for (const p of frame.players) if (!p.alive && before.get(p.id)?.alive) radar.deaths.set(p.id, { at: now, x: p.x, y: p.y, z: p.z, team: p.team });
        const gap = now - radar.cur.received;
        if (gap > 50 && gap < 1500) radar.interval = radar.interval * 0.8 + gap * 0.2;
    }
    radar.prev = radar.cur;
    radar.cur = { ...frame, received: now };
    if (!radar.assets) growBounds(frame);
    startRadarLoop();
}

async function loadRadarMap(map) {
    radar.map = map;
    radar.assets = null;
    radar.bounds = null;
    radar.images.clear();
    radar.deaths.clear();
    buildRadarPanes([{ name: 'default', altitudeMin: -1e9, altitudeMax: 1e9, image: null }]);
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
    }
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
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, size, size);
        const img = radar.images.get(name);
        if (img && img.complete && img.naturalWidth) ctx.drawImage(img, 0, 0, size, size);
        else drawGrid(ctx, size);
        if (!cal) continue;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        const toPx = (x, y) => [(x - cal.posX) / cal.scale, (cal.posY - y) / cal.scale];
        const onLevel = (z) => radar.panes.size < 2 || levelOf(cal, z) === name;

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
            const [x, y] = toPx(p.x, p.y);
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
    if (!radar.raf && !document.hidden) radar.raf = requestAnimationFrame(drawRadar);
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
