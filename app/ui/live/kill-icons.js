'use strict';
// Original monochrome pictograms. Weapon silhouettes use a 40 × 16 grid.
const WEAPON_ICONS = {
    ak47: 'M1 7h7l3-2h10l2 1h6V4h2v3h8v2H25l1 3 3 2-2 2-4-2-2-5h-4l-2 5h-3l1-5H9l-8 3z M16 9l-1 2h3l1-2z',
    m4a1: 'M1 5h7l2 1h4V4h3V2h3v2h3l2 2h4V4h2v3h8v2H26l-1 5h-4V9h-3l-2 5h-3l1-5h-4l-2 2H1z M17 9l-1 2h3l1-2z',
    m4a1_silencer: 'M1 5h7l2 1h5V4h10v2h5V5h9v5h-9V9h-6l-1 5h-4V9h-2l-2 5h-3l1-5h-3l-2 2H1z M16 9l-1 2h3l1-2z',
    m4a1_silencer_off: 'M1 6h9l3-1h13v2h9v2H23v5h-4l-1-5h-2l-1 5h-3l1-5H8l-7 3z',
    galilar: 'M1 5h7l3 1h3V4h11v2h7v1h7v2H24l3 5-4 1-3-6h-3l-1 5h-3l1-5H8l-7 3z',
    famas: 'M1 6h9l4-4h11l3 4h5v1h6v2H28l-3 2h-5l-1 4h-3l1-4h-5l-1 4H8l1-6H1z M15 6h10l-2-2h-6z',
    aug: 'M1 5h15V3h9v3h6v1h8v2H28v5h-3l-1-5h-4l-1 5h-3v-4h-4v5H8v-4H1z',
    sg556: 'M1 6h10l3-1h3V3h9v3h6v1h7v2H25l1 5-4 1-2-6h-3l-1 5h-3l1-5H9l-8 3z',
    awp: 'M1 8h10l2-1h3V5h-3V3h4v1h7V3h4v3h-4v1h9V6h6v3H28l-2 2h-4v2h-3v-2h-3l-2 3h-4l1-4H7l-6 2z M16 9l-1 2h3l1-2z',
    ssg08: 'M1 7h14V5h-2V3h11v2h-2v2h17v2H24l-1 3h-3v-3h-4l-3 4H9l2-4H7l-6 2z',
    g3sg1: 'M1 6h10l4 1V5h-2V3h14v2h-3v2h15v2H25v5h-5v-5h-3l-1 5h-3l1-5H8l-7 3z',
    scar20: 'M1 6h8l4-1h4V3h12v2h-3v1h6v1h7v2H27v5h-6v-5h-4l-1 5h-3l1-5H9l-8 3z',
    mac10: 'M7 4h22v2h5v2h-6l-2 3h-5l-1 5h-5l1-8H7z',
    mp9: 'M4 5h9V4h16v2h5v2h-6l-1 5h-3l1-5h-6l-1 7h-4l1-7H9l-5 4z',
    mp7: 'M3 6h10l2-2h13v2h6v2h-7v6h-3V8h-6l-1 7h-4l1-7H9l-6 3z',
    mp5sd: 'M2 6h10V4h13v2h4V5h8v4h-8V8h-6l2 6-4 1-2-7h-4l-1 6h-3l1-6H8l-6 4z',
    ump45: 'M2 6h11V4h15v2h7v2h-9l1 6h-5l-1-6h-4l-1 6h-4l1-6H9l-7 4z',
    p90: 'M3 7h5l4-3h17v2h5v2h-5l-4 6H8l-5-3z M13 9l-2 3h4l2-3z M20 9l-2 3h4l2-3z',
    bizon: 'M1 6h11l2-2h15v2h8v2h-4v4H20l-1-2h-3l-1 5h-4l1-7H8l-7 4z',
    nova: 'M1 7h9l4-1h24v2H28v2H17l-2 4h-4l1-4H8l-7 3z',
    xm1014: 'M1 6h10l4-1h23v2H29v3H18l-2 5h-4l1-5H8l-7 3z',
    mag7: 'M4 5h24v1h7v2h-7v2h-4v5h-5v-5h-4l-2 4H9l2-6H4z',
    sawedoff: 'M3 7h10l4-2h16v3H23v3h-6l-2 4h-5l1-5H8l-5 3z',
    m249: 'M1 6h10l4-2h13v2h5v1h6v2H28v5h-9V9h-3l-2 5h-3l1-5H8l-7 3z',
    negev: 'M1 6h11l4-2h7V2h3v2h4v2h9v3H28l3 5h-3l-4-5h-1v5h-8l1-5h-3l-2 5H8l1-5H6l-5 3z',
    deagle: 'M8 4h24v5H20l-2 2h-2l-2 5H8l2-7H8z M17 9l-1 2h2l1-2z',
    usp_silencer: 'M7 5h16V4h14v4H20l-2 3h-3l-2 5H8l2-8H7z M16 8l-1 2h2l1-2z',
    usp_silencer_off: 'M7 5h21v3h-8l-2 3h-3l-2 5H8l2-8H7z M16 8l-1 2h2l1-2z',
    glock: 'M8 5h21v4H20l-2 2h-3l-2 5H8l2-7H8z M16 9l-1 1h2l1-1z',
    hkp2000: 'M8 5h19l2 2v2h-9l-1 3h-4l-2 4H8l2-7H8z M16 9l-1 2h3l1-2z',
    p250: 'M8 5h19v4h-8l-1 2h-3l-1 5H9l1-7H8z M16 9l-1 1h2l1-1z',
    fiveseven: 'M7 5h23v4h-9l-2 3h-4l-2 4H8l2-7H7z M16 9l-1 2h3l1-2z',
    tec9: 'M8 4h18v1h7v3h-9v4l2 3-4 1-3-8h-4l-2 8H8l2-8H8z',
    cz75a: 'M7 5h22v3h-9l-2 3h-3l-2 5H8l2-8H7z M16 8l-1 2h2l1-2z',
    elite: 'M2 4h15v3h-6l-2 2H7l-1 5H2l2-7H2z M20 3h17v3h-7l-2 2h-2l-1 6h-4l2-8h-3z',
    revolver: 'M8 5h8V4h17v4H21l-1 3h-5l-2 5H8l2-7H8z M16 9l-1 1h4V9z',
    taser: 'M7 5h17l1 1h4v4h-8l-2 2h-4l-2 4H8l2-7H7z M16 9l-1 2h3l1-2z M32 5h5l-3 4h3l-6 6 2-5h-3z',
    // Karambit from the submitted sketch: hooked blade, scalloped grip and finger ring.
    knife: 'M8 4h2V3h2V2h3V1h5v1h3v1h2v1h2v1h1v1h1v1h-2v1h-1v2h-1v1h-1v1h-2v-2h-1V9h-1V8h-2V7h-2V6h-3V5H8z M12 4h5v1h3v1h2v1h1v1h1v2h1V8h-1V7h-1V6h-2V5h-2V4h-3V3h-2v1z M28 8h2v3h1v2h1v2h1v3h1v3h-1v2h-2v1h-4v-1h-2v-2h-1v-2h1v-2h1v-1h-1v-2h-1v-1h-2v-1h2v-1h1v-1h1V9h2z M27 18v1h-1v2h1v1h3v-1h1v-2h-1v-1z',
    hegrenade: 'M17 5V2h5l2-2h4v4h-4l2 2 1 4-2 4-3 2h-5l-3-2-1-4 2-4z M25 1v2h2V1z M16 10l1 2 2 1v1l-3-1-1-3z',
    flashbang: 'M17 2h6V1h3v2h-3v2l2 1v8l-2 2h-6l-2-2V6l2-1z M17 7v1h2V7z M21 7v1h2V7z M17 11v1h2v-1z M21 11v1h2v-1z',
    smokegrenade: 'M16 1h7V0h4v3h-3v2l2 1v8l-2 2h-8l-2-2V6l2-1z M16 7v2h8V7z M16 12v1h8v-1z M24 1v1h2V1z',
    decoy: 'M18 1h5v2h3v2h-4v2l2 1v6l-2 2h-4l-2-2V8l2-1V4h-1V2z M18 9v4h1V9z',
    molotov: 'M23 0h3l-1 3 2 2-2 2-2-2-2 2 1 3-5 6h-5l-3-3 5-6h4l3-3-1-2 2-1 1 2z',
    incgrenade: 'M16 1h8v2h3v2h-4v1l3 2v5l-2 3h-8l-2-3V8l3-2V3h-1z M16 10v2h8v-2z',
    inferno: 'M20 0l3 5 1-2 4 5-1 4-4 4h-7l-4-4V8l4-4 1 3z M20 8l-3 4 3 3 3-3z',
    c4: 'M11 5h18v10H11z M14 2h2v3h-2z M24 2h2v3h-2z M14 8v2h12V8z M15 12v1h2v-1z M19 12v1h2v-1z M23 12v1h2v-1z',
    world: 'M20 1l10 14H10z M19 6v4h2V6z M19 11v2h2v-2z',
    unknown: 'M15 5h10v2l-4 3h-2v-1l4-3h-8z M19 12h2v2h-2z',
};

// Each modifier has its own shape and accessible description.
const KILL_MODIFIERS = {
    flashassist: ['Blinded by a teammate', 'Cegado por um aliado', 'M11 1h2v5h-2z M3 4l2-1 3 4-2 1z M21 4l-2-1-3 4 2 1z M8 9h8v2h2v9h-2v2H8v-2H6v-9h2z M10 12v6h4v-6z'],
    headshot: ['Headshot', 'Tiro na cabeça', 'M2 8l4-4h7l4 4v3l2 2v2h-4v4H7v-3l-5-3z M10 8h3v3h-3z M19 6h5v2h-5z M19 10h3v2h-3z M18 2h2v3h-2z'],
    penetrated: ['Through wall', 'Através da parede', 'M2 2h11v4H2z M2 8h5v4H2z M2 14h5v4H2z M2 20h11v3H2z M15 6l7 6-7 6v-4H9v-4h6z'],
    throughsmoke: ['Through smoke', 'Através da fumaça', 'M6 17a4 4 0 0 1-1-8 5 5 0 0 1 9-3 4 4 0 0 1 6 3 4 4 0 0 1-1 8H6zm0-2h13a2 2 0 1 0-1-4l-1 .5V10a2 2 0 0 0-3-2l-1 1-.5-1.3a3 3 0 0 0-5.7 2.1l.3 1.2H6a2 2 0 1 0 0 4zm1 4h13v2H7z'],
    noscope: ['No-scope', 'Sem mira', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16z M8.5 7 12 10.5 15.5 7 17 8.5 13.5 12 17 15.5 15.5 17 12 13.5 8.5 17 7 15.5 10.5 12 7 8.5z'],
    attackerblind: ['Attacker blinded', 'Atacante cego', 'M1 11l6-6h10l6 6v2l-6 6H7l-6-6z M4 12l4 4h8l4-4-4-4H8z M10 10h4v4h-4z M3 20 20 3l2 2L5 22z'],
    attackerinair: ['Attacker airborne', 'Atacante no ar', 'M2 18c4-1 5-4 6-7 2-5 7-7 14-7-2 3-5 5-9 6l7-1c-2 3-5 4-9 5l6-1c-2 3-5 4-8 4l4-1c-2 4-7 5-11 2z'],
};

const KILL_WEAPON_NAMES = {
    usp_silencer_off: 'USP-S', flashbang: 'Flashbang', smokegrenade: 'Smoke grenade', decoy: 'Decoy grenade',
};
const KILL_WEAPON_NAMES_PT = {
    knife: 'Faca', hegrenade: 'Granada explosiva', flashbang: 'Granada de luz', smokegrenade: 'Granada de fumaça',
    decoy: 'Granada isca', incgrenade: 'Granada incendiária', inferno: 'Fogo', world: 'Dano do ambiente',
};

const COMPACT_WEAPONS = new Set(['hegrenade', 'flashbang', 'smokegrenade', 'decoy', 'molotov', 'incgrenade', 'inferno', 'c4', 'world']);

function killIcon(path, label, viewBox, className) {
    const item = el('span', undefined, className);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('aria-hidden', 'true');
    const shape = document.createElementNS(svg.namespaceURI, 'path');
    shape.setAttribute('fill-rule', 'evenodd');
    shape.setAttribute('d', path);
    svg.append(shape);
    item.append(svg, el('span', label, 'kill-icon-label'));
    return item;
}

function killModifier(key) {
    const [en, pt, path] = KILL_MODIFIERS[key];
    const label = I18N.lang() === 'pt-BR' ? pt : en;
    const icon = killIcon(path, label, '0 0 24 24', 'kill-icon kill-modifier');
    icon.title = label;
    icon.classList.add(key);
    return icon;
}

function killDetails(kill) {
    const details = el('span', undefined, 'kill-details');
    const weapon = kill.weapon.toLowerCase().replace(/^weapon_/, '');
    const key = /^(knife|bayonet)/.test(weapon) ? 'knife' : weapon === 'planted_c4' ? 'c4' : weapon;
    const known = Object.hasOwn(WEAPON_ICONS, key);
    const portuguese = I18N.lang() === 'pt-BR';
    const localizedName = portuguese && Object.hasOwn(KILL_WEAPON_NAMES_PT, key) ? KILL_WEAPON_NAMES_PT[key] : null;
    const name = localizedName ?? (key === 'knife' ? 'Knife' : KILL_WEAPON_NAMES[weapon] ?? weaponName(weapon));
    const icon = killIcon(known ? WEAPON_ICONS[key] : WEAPON_ICONS.unknown, name,
        key === 'knife' ? '7 0 28 25' : '0 0 40 16', 'kill-icon kill-weapon');
    if (known) {
        icon.title = name;
        icon.classList.add('silhouette');
        if (key === 'knife') icon.classList.add('karambit');
        if (COMPACT_WEAPONS.has(key)) {
            icon.classList.add('compact');
            icon.querySelector('svg').setAttribute('viewBox', '8 0 24 16');
        }
    }
    details.append(icon);

    const flags = new Set(kill.flags);
    if (kill.headshot) flags.add('headshot');
    flags.delete('attackerinair');
    for (const key of Object.keys(KILL_MODIFIERS)) {
        if (!flags.delete(key)) continue;
        details.append(killModifier(key));
    }
    for (const flag of flags) details.append(el('span', flag, 'kill-fallback'));
    return details;
}
