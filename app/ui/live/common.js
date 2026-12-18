'use strict';
// Shared helpers for the friends' page. Every value from the server (player names, team names!) goes
// through textContent: names are attacker-controlled.

const $ = (id) => document.getElementById(id);
// Inside the host app (Public page tab): no Join card, the host is already on the server PC.
if (new URLSearchParams(location.search).has('embed')) document.documentElement.classList.add('embed');
if (window.self !== window.top && document.documentElement.classList.contains('embed')) {
    document.documentElement.classList.add('host-frame');
}
const el = (tag, text, className) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (className) n.className = className;
    return n;
};
const teamClass = (team) => (team === 'CT' ? 'ct' : team === 'T' ? 't' : '');

const MAP_NAMES = {
    de_ancient: 'Ancient', de_anubis: 'Anubis', de_dust2: 'Dust II', de_inferno: 'Inferno', de_mirage: 'Mirage',
    de_nuke: 'Nuke', de_overpass: 'Overpass', de_train: 'Train', de_vertigo: 'Vertigo', de_cbble: 'Cobblestone', de_cache: 'Cache', cs_office: 'Office', cs_italy: 'Italy',
};
/** A color per map for tiles (no map art is shipped with the app). */
const MAP_HUES = { de_ancient: 140, de_anubis: 38, de_dust2: 32, de_inferno: 12, de_mirage: 45, de_nuke: 200, de_overpass: 160, de_train: 220, de_vertigo: 190, de_cbble: 75, de_cache: 90 };
const mapName = (map) => MAP_NAMES[map] ?? (map ? map.replace(/^[a-z]+_/, '').replace(/^\w/, (c) => c.toUpperCase()) : '');
const mapHue = (map) => MAP_HUES[map] ?? ([...String(map)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7));
/** Sets the map color and artwork hook on a tile (CSS uses --h and data-map). */
const paintMap = (node, map) => {
    node.style.setProperty('--h', String(mapHue(map)));
    node.dataset.map = map;
};

const WEAPON_NAMES = {
    ak47: 'AK-47', m4a1: 'M4A4', m4a1_silencer: 'M4A1-S', m4a1_silencer_off: 'M4A1-S', awp: 'AWP', deagle: 'Desert Eagle', usp_silencer: 'USP-S',
    usp_silencer_off: 'USP-S', glock: 'Glock-18', hkp2000: 'P2000', p250: 'P250', tec9: 'Tec-9', fiveseven: 'Five-SeveN', cz75a: 'CZ75-Auto',
    elite: 'Dual Berettas', revolver: 'R8 Revolver', mac10: 'MAC-10', mp9: 'MP9', mp7: 'MP7', mp5sd: 'MP5-SD', ump45: 'UMP-45', p90: 'P90',
    bizon: 'PP-Bizon', famas: 'FAMAS', galilar: 'Galil AR', sg556: 'SG 553', aug: 'AUG', ssg08: 'SSG 08', scar20: 'SCAR-20', g3sg1: 'G3SG1',
    nova: 'Nova', xm1014: 'XM1014', mag7: 'MAG-7', sawedoff: 'Sawed-Off', m249: 'M249', negev: 'Negev', hegrenade: 'HE Grenade',
    inferno: 'Molotov', molotov: 'Molotov', incgrenade: 'Incendiary', taser: 'Zeus x27', world: 'World', planted_c4: 'C4', c4: 'C4',
};
const weaponName = (w) => WEAPON_NAMES[w] ?? (/^knife|bayonet/.test(w) ? 'Knife' : w);

/** Gap after half time, the end of regulation and every overtime half. Limits come from the server (MR12 by default). */
const roundGap = (n, total, max = 24, ot = 6) => {
    const half = Math.max(1, Math.floor(max / 2));
    const otHalf = Math.max(1, Math.floor(ot / 2));
    return n < total && (n === half || (n >= half * 2 && (n - half * 2) % otHalf === 0));
};

const fmtDate = (ms) => new Date(ms).toLocaleDateString(I18N.locale(), { day: '2-digit', month: 'short' });
const fmtDateTime = (ms) => new Date(ms).toLocaleString(I18N.locale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

// Language: the host's default unless this browser picked one in the footer (EN / PT).
fetch('/api/lang', { cache: 'no-store' }).then((r) => r.json()).then((d) => I18N.setHostDefault(d.language)).catch(() => undefined);
document.addEventListener('DOMContentLoaded', () => document.querySelectorAll('.lang-switch button').forEach((b) => {
    b.classList.toggle('on', b.dataset.lang === I18N.lang());
    b.addEventListener('click', () => I18N.setLang(b.dataset.lang));
}));

// http://<pc>.local is not a "secure context", so navigator.clipboard may be missing: fall back to execCommand.
function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
}

// ---------- tabs (#score, #matches, #stats, #veto) ----------
const TABS = ['score', 'matches', 'stats', 'veto'];
const tabListeners = [];
let currentTab = 'score';
const onTab = (fn) => tabListeners.push(fn);

function showTab() {
    const want = location.hash.replace('#', '');
    currentTab = TABS.includes(want) ? want : 'score';
    for (const t of TABS) $(`view-${t}`).hidden = t !== currentTab;
    document.querySelectorAll('.tab').forEach((a) => {
        const on = a.dataset.tab === currentTab;
        a.classList.toggle('on', on);
        a.setAttribute('aria-selected', String(on));
    });
    for (const fn of tabListeners) fn(currentTab);
}
window.addEventListener('hashchange', showTab);
document.addEventListener('DOMContentLoaded', showTab);
