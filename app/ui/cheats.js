'use strict';
// Live match: which mode the server is in and which practice settings are on. Reads the server's real cvars,
// so it is right whoever changed them (preset, button, console or a cfg).

/** Practice settings that change the game, in the order shown. */
const PRACTICE_CVARS = {
    sv_cheats: 'Cheats',
    sv_infinite_ammo: 'Infinite ammo',
    mp_warmup_items_nocost: 'Free buy (warmup only)',
    mp_buy_anywhere: 'Buy anywhere',
    sv_showimpacts: 'Bullet impacts',
    sv_grenade_trajectory_prac_pipreview: 'Nade preview',
    sv_grenade_trajectory_prac_trailtime: 'Nade trail',
    bot_stop: 'Bots frozen',
    bot_dont_shoot: 'Bots do not shoot',
    bot_crouch: 'Bots crouch',
    bot_mimic: 'Bots copy you',
    sv_autobunnyhopping: 'Bunny hop',
    mp_free_armor: 'Free armor and helmet',
    sv_regeneration_force_on: 'Health regeneration',
    mp_respawn_on_death_ct: 'CT respawn',
    mp_respawn_on_death_t: 'T respawn',
    mp_ignore_round_win_conditions: 'Rounds never end',
};

/** "sv_cheats = true" lines of an RCON answer → { sv_cheats: true }. */
function parseCvars(out) {
    const values = {};
    for (const line of String(out ?? '').split(/\r?\n/)) {
        const m = line.match(/^\s*"?(\w+)"?\s*=\s*"?([^"\s]+)/);
        if (m) values[m[1]] = m[2] !== 'false' && Number(m[2]) !== 0;
    }
    return values;
}

/** The practice cvars that are on; null when none was answered. */
function parsePractice(out) {
    const values = parseCvars(out);
    const known = Object.keys(values).filter((name) => Object.hasOwn(PRACTICE_CVARS, name));
    return known.length ? known.filter((name) => values[name]) : null;
}

/** The preset these settings match (same names as the Presets buttons). */
function practiceMode(on) {
    if (!on.length) return 'Normal match';
    if (on.includes('sv_grenade_trajectory_prac_pipreview')) return 'Nades practice';
    if (on.includes('mp_warmup_items_nocost') && !on.includes('sv_cheats')) return 'Warmup deathmatch';
    return 'Custom';
}

function renderPractice(on) {
    const box = $('mhPractice');
    box.hidden = false;
    box.classList.toggle('on', Boolean(on?.length));
    if (!on) return box.replaceChildren(el('span', 'Could not read the server settings.'));
    const parts = [el('span', 'Current mode:'), el('strong', practiceMode(on))];
    for (const name of on) {
        const chip = el('span', PRACTICE_CVARS[name], 'practice-chip');
        chip.title = name;
        parts.push(chip);
    }
    const live = typeof liveMatch !== 'undefined' && liveMatch?.snapshot?.phase === 'live';
    parts.push(el('p', !on.length ? 'No cheats or practice settings are on.'
        : live ? 'These are on during a live match!'
            : 'Before a real match, click "LAN party (match)" in Controls, then end the warmup.', 'hint'));
    box.replaceChildren(...parts);
}

/** The on/off switches in Controls show the server's values; disabled while a value is unknown. */
function renderSwitches(values) {
    document.querySelectorAll('[data-toggle]').forEach((b) => {
        const known = Object.hasOwn(values, b.dataset.toggle);
        b.disabled = !known;
        if (known) b.setAttribute('aria-checked', String(values[b.dataset.toggle]));
    });
}

let practiceBusy = false;
/** Goes up at every switch click: an answer read before the click is old and must not flip the switch back. */
let switchClicks = 0;
async function refreshPractice() {
    if (practiceBusy) return;
    if (!state.running) { $('mhPractice').hidden = true; renderSwitches({}); return; }
    practiceBusy = true;
    const clicks = switchClicks;
    try {
        const names = new Set([...Object.keys(PRACTICE_CVARS), ...[...document.querySelectorAll('[data-toggle]')].map((b) => b.dataset.toggle)]);
        const r = await api('POST', '/api/rcon', { command: [...names].join('; ') }).catch(() => null);
        if (clicks !== switchClicks) return;
        renderPractice(r?.success ? parsePractice(r.response) : null);
        renderSwitches(r?.success ? parseCvars(r.response) : {});
    } finally {
        practiceBusy = false;
    }
}

async function flipSwitch(b) {
    const on = b.getAttribute('aria-checked') !== 'true';
    switchClicks++;
    b.setAttribute('aria-checked', String(on));
    // data-with: a second cvar that goes along (bunny hop needs two).
    const names = [b.dataset.toggle, b.dataset.with].filter(Boolean);
    await sendRcon(names.map((name) => `${name} ${on ? b.dataset.on : 0}`).join('; '));
    // Read it back: the server may have refused the value.
    setTimeout(refreshPractice, 300);
}

if (typeof document !== 'undefined') {
    const visible = () => !document.hidden && $('tab-match').classList.contains('active');
    setInterval(() => visible() && refreshPractice(), 5000);
    document.querySelector('[data-tab="tab-match"]').addEventListener('click', refreshPractice);
    $('btnOpenMatch').addEventListener('click', refreshPractice);
    document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => flipSwitch(b)));
    // A preset or a button was clicked: show the result without waiting for the next tick.
    document.querySelectorAll('[data-rcon]').forEach((b) => b.addEventListener('click', () => setTimeout(refreshPractice, 1000)));
    if (visible()) refreshPractice();
}
