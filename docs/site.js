'use strict';
// Scroll scenes and the two toys of the page (the veto and the match). Texts come from the page itself:
// <script type="application/json" id="i18n">. No dependencies, nothing is sent anywhere.
(() => {
    const $ = (s, el = document) => el.querySelector(s);
    const $$ = (s, el = document) => [...el.querySelectorAll(s)];
    const T = JSON.parse($('#i18n').textContent);
    const anim = document.documentElement.classList.contains('anim');
    const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, n));
    const span = (p, a, b) => clamp((p - a) / (b - a)); // progress of a part of a scene
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const media = $('#i18n').dataset.media;

    const CT = ['Vega', 'Maddox', 'Kestrel', 'Juno', 'Bento'];
    const TT = ['Ronin', 'Sable', 'Pixie', 'Otto', 'Tango'];
    const PLAYERS = [...CT, ...TT];
    const TEAMS = ['Night Owls', 'Pixel Pirates'];
    const portrait = (i) => `${media}agent-${i < 5 ? 'ct' : 't'}-0${(i % 5) + 1}.webp`;

    // ---------- the match: simulated once, then played frame by frame on its own ----------
    const WEAPONS = [['AK-47', 'Galil AR', 'AWP', 'Glock-18'], ['M4A1-S', 'M4A4', 'AWP', 'Desert Eagle']];
    const WINNERS = [0, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0]; // 13:10 for the Night Owls
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const frames = [];
    const roundStart = [];
    {
        const kd = PLAYERS.map(() => ({ k: 0, d: 0, dmg: 0 }));
        const score = [0, 0];
        const ends = [];
        let feed = [];
        const push = (round, alive, over) => frames.push({ round, alive: [...alive], over, score: [...score], ends: [...ends], feed, kd: kd.map((x) => ({ ...x })) });
        const skill = [1.5, 1.2, .95, 1, .7, 1.45, 1.1, .95, .85, .65];
        const choose = (list, weight) => { let x = rnd() * list.reduce((a, i) => a + weight(i), 0); return list.find((i) => (x -= weight(i)) <= 0) ?? list[list.length - 1]; };
        WINNERS.forEach((win, r) => {
            const alive = PLAYERS.map(() => true);
            const team = (t) => [0, 1, 2, 3, 4].map((i) => i + t * 5).filter((i) => alive[i]);
            roundStart.push(frames.length);
            push(r + 1, alive, false);
            const order = [...Array(5).fill(1 - win), ...Array(Math.floor(rnd() * 4)).fill(win)].sort(() => rnd() - .5);
            if (order[order.length - 1] === win) { const i = order.lastIndexOf(1 - win); [order[i], order[order.length - 1]] = [order[order.length - 1], order[i]]; }
            for (const loser of order) {
                const killer = choose(team(1 - loser), (i) => skill[i] ** 2);
                const victim = choose(team(loser), (i) => 1 / skill[i]);
                alive[victim] = false;
                kd[killer].k++; kd[killer].dmg += 74 + rnd() * 40; kd[victim].d++; kd[victim].dmg += rnd() * 45;
                const side = (killer < 5) === (r < 12) ? 1 : 0; // Night Owls start CT
                feed = [{ killer, victim, gun: WEAPONS[side][Math.floor(rnd() ** 1.6 * 4)], half: r < 12 }, ...feed].slice(0, 4);
                push(r + 1, alive, false);
            }
            score[win]++;
            ends.push(win);
            push(r + 1, alive, true);
        });
    }
    const sideOf = (team, round) => ((team === 0) === (round <= 12) ? 'ct' : 't');

    const tv = $('#tv');
    let showFrame = () => {};
    let matchMap = 'inferno';
    const setMatchMap = (m) => {
        matchMap = m;
        $$('[data-match-art]').forEach((e) => e.style.setProperty('--art', `url("${media}map-${m}.webp")`));
        $$('[data-match-map]').forEach((e) => (e.textContent = T.maps[m]));
    };
    if (tv) {
        const rows = [];
        $$('tbody', tv).forEach((body, t) => [0, 1, 2, 3, 4].forEach((i) => {
            const n = i + t * 5;
            const tr = el('tr');
            const name = el('td');
            const img = el('img'); img.src = portrait(n); img.alt = ''; img.width = 160; img.height = 160; img.loading = 'lazy';
            name.append(img, PLAYERS[n]);
            tr.append(name, el('td'), el('td'), el('td', 'adr'));
            body.append(tr);
            rows.push(tr);
        }));
        const alive = $$('.alive', tv);
        alive.forEach((a) => a.append(...[0, 1, 2, 3, 4].map(() => el('i'))));
        const slots = $('.slots', tv);
        const buttons = Array.from({ length: 24 }, (_, i) => {
            if (i === 12) slots.append(el('span', 'gap'));
            const b = el('button');
            b.type = 'button';
            b.addEventListener('click', () => goToRound(i));
            slots.append(b);
            return b;
        });
        const phoneRows = $$('.phone li');
        let last = -1; let lastKill;
        showFrame = (n) => {
            if (n === last) return;
            last = n;
            const f = frames[n];
            const done = n === frames.length - 1;
            const cls = [sideOf(0, f.round), sideOf(1, f.round)];
            $$('[data-score]').forEach((e) => { const t = +e.dataset.score; e.textContent = f.score[t]; e.className = `is-${cls[t]}`; });
            $$('[data-side]').forEach((e) => { const t = +e.dataset.side; e.classList.toggle('is-ct', cls[t] === 'ct'); e.classList.toggle('is-t', cls[t] === 't'); });
            $('#sbRound').textContent = done ? T.over : T.round.replace('{n}', f.round);
            $('#sbState').textContent = done ? T.wins.replace('{team}', TEAMS[0]) : f.over ? T.roundWin.replace('{team}', TEAMS[f.ends[f.ends.length - 1]]) : T.live;
            alive.forEach((a, t) => [...a.children].forEach((i, k) => i.classList.toggle('x', !f.alive[k + t * 5])));
            rows.forEach((tr, i) => {
                tr.classList.toggle('dead', !f.alive[i]);
                tr.children[1].textContent = f.kd[i].k;
                tr.children[2].textContent = f.kd[i].d;
                tr.children[3].textContent = Math.round(f.kd[i].dmg / Math.max(1, f.ends.length + (f.over ? 0 : 1)));
            });
            buttons.forEach((b, i) => {
                const win = f.ends[i];
                b.className = win === undefined ? (i === f.round - 1 ? 'now' : '') : sideOf(win, i + 1);
                b.textContent = win === undefined ? '' : i + 1;
                b.disabled = win === undefined;
                b.setAttribute('aria-label', T.goRound.replace('{n}', i + 1));
            });
            const fresh = f.feed[0] !== lastKill;
            lastKill = f.feed[0];
            $('.feed', tv).replaceChildren(...f.feed.map((k, i) => {
                const li = el('li', fresh && i === 0 ? 'new' : '');
                const half = k.half ? 1 : 13;
                li.append(el('span', `is-${sideOf(k.killer < 5 ? 0 : 1, half)}`, PLAYERS[k.killer]), ' › ', el('span', `is-${sideOf(k.victim < 5 ? 0 : 1, half)}`, PLAYERS[k.victim]), el('small', '', k.gun));
                return li;
            }));
            phoneRows.forEach((li, i) => { li.classList.toggle('dead', !f.alive[i]); li.lastElementChild.textContent = `${f.kd[i].k}-${f.kd[i].d}`; });
        };
        showFrame(frames.length - 1);
    }
    // The match plays by itself while it is on screen, at a pace people can read. It starts a few rounds in,
    // so there are squares to click from the first second.
    let goToRound = (i) => showFrame(roundStart[i]);
    if (tv && anim) {
        const button = $('#matchPlay');
        let at = roundStart[8]; let timer = 0; let paused = false; let seen = false;
        const pace = (n) => (n === frames.length - 1 ? 6000 : frames[n].over ? 1700 : roundStart.includes(n) ? 1000 : 650);
        const schedule = (ms = pace(at)) => {
            clearTimeout(timer);
            if (paused || !seen || document.hidden) return;
            timer = setTimeout(() => { at = (at + 1) % frames.length; showFrame(at); schedule(); }, ms);
        };
        goToRound = (i) => { at = roundStart[i]; showFrame(at); schedule(2200); };
        button.hidden = false;
        button.addEventListener('click', () => { paused = !paused; button.textContent = paused ? T.play : T.pause; schedule(); });
        document.addEventListener('visibilitychange', () => schedule());
        new IntersectionObserver((list) => { seen = list[list.length - 1].isIntersecting; schedule(); }, { threshold: .3 }).observe(tv);
        showFrame(at);
    }

    // ---------- radar: one made-up round on a made-up map; the scroll picks the moment ----------
    // Colors and marks follow the real one (app/ui/live/radar.js). Times go from 0 to 100, the map is 1024 x 1024.
    let showRadar = () => {};
    const radarCanvas = $('.rd canvas');
    if (radarCanvas) {
        const COLOR = { CT: '#5b9bd5', T: '#e0a84a', bomb: '#ff4d3d', smoke: '#cfd3d6', fire: '#ff8a3c', flash: '#ffffff', he: '#ff5a3c' };
        const FLOOR = [[420, 860, 200, 110], [130, 885, 300, 60], [130, 420, 72, 525], [110, 190, 260, 250], [480, 380, 84, 490], [430, 560, 184, 120], [610, 890, 280, 60], [820, 450, 72, 490], [690, 210, 250, 250], [430, 80, 190, 140], [300, 130, 140, 70], [610, 130, 160, 90], [480, 210, 84, 180], [365, 335, 120, 62], [555, 395, 145, 60]];
        const CRATES = [[150, 230, 52, 52], [270, 330, 44, 70], [720, 340, 40, 40], [850, 320, 60, 40], [585, 575, 28, 60], [432, 640, 34, 40]];
        // [name, side, path as [time, x, y], time of death]
        const CAST = [
            ['Vega', 'CT', [[0, 560, 140], [10, 720, 150], [18, 770, 250], [56, 765, 262]], 68],
            ['Maddox', 'CT', [[0, 580, 190], [14, 655, 190], [26, 890, 245], [58, 885, 275]], 60],
            ['Kestrel', 'CT', [[0, 520, 170], [12, 520, 260], [24, 540, 350], [50, 535, 365]], 53],
            ['Juno', 'CT', [[0, 480, 110], [12, 340, 165], [22, 235, 250], [60, 235, 250], [74, 340, 165], [88, 560, 160], [100, 680, 170]]],
            ['Bento', 'CT', [[0, 470, 190], [16, 400, 160], [28, 330, 300], [58, 335, 300], [68, 420, 366], [80, 520, 385], [92, 585, 425], [100, 640, 425]]],
            ['Ronin', 'T', [[0, 590, 885], [12, 740, 925], [20, 850, 900], [36, 850, 590], [50, 850, 500], [58, 775, 425], [78, 775, 425]]],
            ['Sable', 'T', [[0, 530, 880], [16, 620, 905], [28, 850, 890], [45, 860, 625], [58, 900, 440], [64, 880, 370]], 66],
            ['Pixie', 'T', [[0, 560, 940], [16, 530, 935], [34, 840, 915], [48, 850, 750], [62, 850, 520], [71, 800, 300], [78, 800, 300], [86, 900, 290]]],
            ['Otto', 'T', [[0, 500, 890], [16, 520, 800], [34, 510, 640], [50, 525, 480], [60, 600, 425], [72, 715, 425], [86, 725, 310]]],
            ['Tango', 'T', [[0, 455, 915], [18, 300, 915], [36, 165, 880], [60, 165, 650], [100, 170, 480]]],
        ];
        const PLANT = { at: 77, x: 800, y: 300, by: 'Pixie' };
        // [kind, side, thrown at, from x, y, lands at, x, y, gone at]
        const NADES = [
            ['he', 'CT', 29, 520, 330, 33, 525, 600, 33], ['smoke', 'T', 35, 510, 640, 41, 520, 300, 80], ['smoke', 'T', 37, 850, 690, 44, 735, 190, 86],
            ['flash', 'T', 47, 860, 600, 51, 845, 330, 51], ['fire', 'T', 49, 850, 560, 54, 735, 305, 76], ['flash', 'CT', 82, 400, 350, 86, 560, 420, 86],
        ];
        const BLIND = { Vega: [51, 61], Maddox: [51, 61] };
        const pos = (path, t) => {
            let i = path.findIndex((w) => w[0] > t);
            if (i < 0) i = path.length;
            const a = path[Math.max(0, i - 1)]; const b = path[i] ?? a;
            const k = b === a ? 0 : (t - a[0]) / (b[0] - a[0]);
            const from = a === b || k < .001 ? path[Math.max(0, i - 2)] : a; // standing still: keep the last heading
            return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, Math.atan2(b[2] - from[2], b[1] - from[1])];
        };
        const ctx = radarCanvas.getContext('2d');
        let now = 0;
        const draw = () => {
            const t = now;
            const wide = radarCanvas.clientWidth;
            if (!wide) return; // collapsed
            const size = Math.round(wide * Math.min(2, devicePixelRatio || 1));
            if (radarCanvas.width !== size) radarCanvas.width = radarCanvas.height = size;
            ctx.setTransform(size / 1024, 0, 0, size / 1024, 0, 0);
            ctx.globalAlpha = 1;
            ctx.fillStyle = '#121212'; ctx.fillRect(0, 0, 1024, 1024);
            ctx.strokeStyle = '#8f897c'; ctx.lineWidth = 8;
            FLOOR.forEach((r) => ctx.strokeRect(...r));
            ctx.fillStyle = '#383632'; FLOOR.forEach((r) => ctx.fillRect(...r));
            ctx.fillStyle = '#565249'; CRATES.forEach((r) => ctx.fillRect(...r));
            ctx.textAlign = 'center';
            ctx.font = '500 72px "DM Mono", monospace';
            ctx.fillStyle = 'rgba(245,235,213,.22)'; ctx.fillText('A', 240, 340); ctx.fillText('B', 815, 385);
            const disc = (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); };

            for (const [kind, side, t0, x0, y0, t1, x1, y1, t2] of NADES) {
                if (t < t0) continue;
                if (t < t1) { // in the air
                    const k = (t - t0) / (t1 - t0); const back = Math.max(0, k - .45);
                    const at = (n) => [x0 + (x1 - x0) * n, y0 + (y1 - y0) * n];
                    ctx.strokeStyle = COLOR[kind]; ctx.globalAlpha = .5; ctx.lineWidth = 4;
                    ctx.beginPath(); ctx.moveTo(...at(back)); ctx.lineTo(...at(k)); ctx.stroke();
                    ctx.globalAlpha = 1; ctx.fillStyle = COLOR[kind]; ctx.strokeStyle = COLOR[side];
                    disc(...at(k), 8); ctx.fill(); ctx.stroke();
                } else if (kind === 'smoke' && t < t2) {
                    const left = 1 - (t - t1) / (t2 - t1); const r = 52 * Math.min(1, .35 + (t - t1) / 3);
                    ctx.fillStyle = COLOR.smoke; ctx.globalAlpha = .3 + .3 * Math.min(1, left * 6); disc(x1, y1, r); ctx.fill();
                    ctx.globalAlpha = .95; ctx.strokeStyle = COLOR[side]; ctx.lineWidth = 4;
                    ctx.beginPath(); ctx.arc(x1, y1, r, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2); ctx.stroke();
                } else if (kind === 'fire' && t < t2) {
                    const n = Math.min(9, 2 + Math.floor((t - t1) * 2));
                    ctx.fillStyle = COLOR.fire; ctx.globalAlpha = .48 + .1 * Math.sin(t * 3); ctx.beginPath();
                    for (let i = 0; i < n; i++) { const a = i * 2.4; const d = 15 * Math.sqrt(i); const x = x1 + Math.cos(a) * d; const y = y1 + Math.sin(a) * d; ctx.moveTo(x + 17, y); ctx.arc(x, y, 17, 0, Math.PI * 2); }
                    ctx.fill();
                } else if (kind !== 'smoke' && kind !== 'fire' && t < t1 + 3) { // explosion
                    const k = (t - t1) / 3;
                    ctx.fillStyle = ctx.strokeStyle = COLOR[kind]; ctx.lineWidth = 4; disc(x1, y1, 12 + 44 * k);
                    ctx.globalAlpha = (1 - k) * .6; ctx.fill(); ctx.globalAlpha = 1 - k; ctx.stroke();
                }
                ctx.globalAlpha = 1;
            }
            // Small canvas: dots and names keep a readable size instead of shrinking with the map.
            const mark = Math.max(1, 480 / wide);
            for (const [, side, path, dead] of CAST) {
                if (!(t >= dead && t < dead + 9)) continue;
                const [x, y] = pos(path, dead);
                ctx.globalAlpha = 1 - (t - dead) / 9; ctx.strokeStyle = COLOR[side]; ctx.lineWidth = 5;
                ctx.beginPath(); ctx.moveTo(x - 11, y - 11); ctx.lineTo(x + 11, y + 11); ctx.moveTo(x + 11, y - 11); ctx.lineTo(x - 11, y + 11); ctx.stroke();
                ctx.globalAlpha = 1;
            }
            if (t >= PLANT.at) {
                ctx.globalAlpha = .55 + .45 * Math.abs(Math.sin(t * 1.6));
                ctx.fillStyle = COLOR.bomb; ctx.strokeStyle = '#1c130c'; ctx.lineWidth = 3;
                ctx.fillRect(PLANT.x - 11, PLANT.y - 11, 22, 22); ctx.strokeRect(PLANT.x - 11, PLANT.y - 11, 22, 22);
                ctx.globalAlpha = 1;
            }
            ctx.font = '500 21px "DM Mono", monospace';
            for (const [name, side, path, dead] of CAST) {
                if (t >= dead) continue;
                const [x, y, angle] = pos(path, t);
                ctx.save(); ctx.translate(x, y); ctx.scale(mark, mark);
                ctx.fillStyle = COLOR[side]; ctx.globalAlpha = .35;
                ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 46, angle - .42, angle + .42); ctx.closePath(); ctx.fill();
                ctx.globalAlpha = 1; ctx.strokeStyle = '#0b0d0b'; ctx.lineWidth = 3; disc(0, 0, 11); ctx.fill(); ctx.stroke();
                const [b0, b1] = BLIND[name] ?? [];
                if (t >= b0 && t < b1) { ctx.fillStyle = '#fff'; ctx.globalAlpha = Math.min(1, .25 + (b1 - t) / 6); ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = COLOR[side]; ctx.stroke(); }
                if (name === PLANT.by && t < PLANT.at) { ctx.strokeStyle = COLOR.bomb; ctx.lineWidth = 4; disc(0, 0, 17); ctx.stroke(); }
                ctx.fillStyle = '#f1efe6'; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.lineWidth = 5;
                ctx.strokeText(name, 0, 36); ctx.fillText(name, 0, 36);
                ctx.restore();
            }
        };
        showRadar = (t) => { now = t; draw(); };

        const SIZES = [.4, .55, .7, .85, 1];
        let pick = SIZES.length - 1;
        const [smaller, bigger, fold] = ['#rdSmaller', '#rdBigger', '#rdCollapse'].map((s) => $(s));
        const resize = (by) => {
            pick = clamp(pick + by, 0, SIZES.length - 1);
            radarCanvas.style.setProperty('--size', SIZES[pick]);
            smaller.disabled = pick === 0; bigger.disabled = pick === SIZES.length - 1;
            draw();
        };
        smaller.addEventListener('click', () => resize(-1));
        bigger.addEventListener('click', () => resize(1));
        fold.addEventListener('click', () => {
            const closed = $('#rdBody').hidden = !$('#rdBody').hidden;
            fold.textContent = closed ? T.expand : T.collapse;
            fold.setAttribute('aria-expanded', !closed);
            smaller.hidden = bigger.hidden = closed;
            draw();
        });
        if (!anim) { // one still moment with a bit of everything
            showRadar(57);
            addEventListener('resize', draw);
            document.fonts?.ready.then(draw);
        }
    }

    // ---------- skins: each icon fills up in 2 s, then the next one ----------
    const gun = $('.gun');
    const picks = $$('.picks button');
    let playSkins = () => {};
    if (gun) {
        let at = 0; let on = false;
        const load = () => picks.forEach((x, n) => {
            x.classList.remove('load');
            if (on && n === at) { void x.offsetWidth; x.classList.add('load'); } // reading the width restarts the animation
        });
        const show = (i) => {
            at = i;
            const b = picks[i];
            gun.className = `gun${b.dataset.knife ? ' knife' : ''}`;
            $('img', gun).src = $('img', b).src;
            void gun.offsetWidth;
            gun.classList.add('go');
            const plate = $('.plate');
            plate.textContent = b.getAttribute('aria-label');
            plate.style.setProperty('--rare', b.dataset.rare);
            picks.forEach((x) => x.setAttribute('aria-pressed', x === b));
            load();
        };
        playSkins = (now) => { if (now !== on) { on = now; load(); } };
        picks.forEach((b, i) => {
            b.addEventListener('click', () => show(i));
            b.addEventListener('animationend', () => show((i + 1) % picks.length));
        });
    }

    // ---------- start: plays by itself when it comes into view ----------
    const startScene = $('.start');
    if (anim && startScene) {
        const btn = $('.console .btn', startScene);
        const players = $$('.squad li', startScene);
        const count = () => $$('[data-count]', startScene).forEach((c) => (c.textContent = `${$$('li.on', c.closest('.squad')).length}/5`));
        btn.textContent = T.startBtn;
        count();
        new IntersectionObserver((seen, watch) => {
            if (!seen.some((x) => x.isIntersecting)) return;
            watch.disconnect();
            const at = (ms, f) => setTimeout(f, ms);
            at(350, () => btn.classList.add('down'));
            at(560, () => { btn.classList.remove('down'); btn.textContent = T.starting; });
            $$('.console li', startScene).forEach((li, i) => at(720 + i * 170, () => li.classList.add('on')));
            at(1600, () => (btn.textContent = T.ready));
            players.forEach((li) => at(1700 + li.dataset.n * 150, () => { li.classList.add('on'); count(); }));
        }, { threshold: .45 }).observe($('.stage', startScene));
    }

    // ---------- scenes ----------
    const scopeRadius = (stage, cx, cy) => Math.hypot(Math.max(cx, 1 - cx) * stage.clientWidth, Math.max(cy, 1 - cy) * stage.clientHeight) * 1.04;
    const SCENES = {
        hero(p, s, st) {
            const scope = $('.scope', s);
            const cs = st.base ??= { r: parseFloat(getComputedStyle($('.ring', s)).width) / 3.4286, cx: parseFloat(getComputedStyle(s).getPropertyValue('--cx')) / 100, cy: parseFloat(getComputedStyle(s).getPropertyValue('--cy')) / 100 };
            const z = span(p, 0, .62) ** 2.4;
            const r = cs.r + (scopeRadius($('.stage', s), cs.cx, cs.cy) - cs.r) * z;
            s.style.setProperty('--r', p ? `${r}px` : '');
            $('.ring', s).style.opacity = 1 - span(p, .42, .62);
            $('.scope-art', scope).style.transform = `scale(${1.12 - .12 * span(p, 0, 1)}) translate(${st.mx ?? 0}px, ${st.my ?? 0}px)`;
            const copy = $('.hero-copy', s);
            const out = span(p, .06, .34);
            copy.style.opacity = 1 - out;
            copy.style.transform = `translateY(${-70 * out}px)`;
            copy.style.visibility = out === 1 ? 'hidden' : '';
            const end = $('.hero-end', s);
            const a = span(p, .6, .74);
            end.style.opacity = a;
            end.style.visibility = a ? 'visible' : 'hidden';
            end.style.transform = `translateY(${40 * (1 - a)}px)`;
            s.style.setProperty('--shade', span(p, .55, .75));
        },
        match(p, s) {
            const at = p < .34 ? 0 : p < .68 ? 1 : 2; // only the text follows the scroll: the match plays by itself
            $$('.beat', s).forEach((b, i) => b.classList.toggle('on', i === at));
        },
        radar(p, s) {
            showRadar(span(p, .03, .92) * 100);
            const at = p < .34 ? 0 : p < .7 ? 1 : 2;
            $$('.beat', s).forEach((b, i) => b.classList.toggle('on', i === at));
        },
        skins(p, s) {
            s.style.setProperty('--ws', span(p, 0, .56));
            const out = span(p, .5, .64);
            const parade = $('.parade', s);
            parade.style.opacity = 1 - out;
            parade.style.visibility = out === 1 ? 'hidden' : '';
            $('.ws', s).style.transform = `scale(${1 + out * .5})`;
            const a = span(p, .6, .72);
            const box = $('.inspect', s);
            box.style.opacity = a;
            box.style.visibility = a ? 'visible' : 'hidden';
            box.style.transform = `translateY(${50 * (1 - a)}px)`;
            playSkins(a > .4);
        },
        tour(p, s, st) {
            const tabs = st.tabs ??= $$('.tab', s);
            const shots = st.shots ??= $$('.shots a', s);
            const at = Math.min(tabs.length - 1, Math.floor(p * tabs.length));
            if (at === st.at) return;
            st.at = at;
            [tabs, shots].forEach((list) => list.forEach((e, i) => e.classList.toggle('on', i === at)));
            tabs.forEach((t, i) => $('.tab-btn', t).setAttribute('aria-expanded', i === at));
        },
        strip(p, s) {
            const track = $('.track', s);
            // Measured from the items: Safari reports a scrollWidth several times too big here and the strip slid out of view.
            const [a, z] = [track.firstElementChild, track.lastElementChild];
            const width = z.offsetLeft + z.offsetWidth - a.offsetLeft + 2 * parseFloat(getComputedStyle(track).paddingRight);
            track.style.transform = `translate3d(${-Math.max(0, width - document.documentElement.clientWidth) * span(p, .04, .96)}px, 0, 0)`;
        },
        end(p, s) {
            const full = scopeRadius($('.stage', s), .5, .5);
            const r = full + (Math.min(innerWidth, innerHeight) * .42 - full) * (1 - (1 - span(p, .1, .8)) ** 2.2);
            s.style.setProperty('--r', `${r}px`);
            $('.ring', s).style.opacity = span(p, .3, .55);
        },
    };

    // The strip moves sideways, where lazy loading notices the images too late: get them all when it is near.
    const strip = $('.strip');
    if (anim && strip) {
        new IntersectionObserver((seen, watch) => {
            if (!seen.some((x) => x.isIntersecting)) return;
            watch.disconnect();
            $$('img', strip).forEach((i) => (i.loading = 'eager'));
        }, { rootMargin: '150% 0px' }).observe(strip);
    }

    const scenes = anim ? $$('[data-scene]').map((node) => ({ node, name: node.dataset.scene, shown: -1, at: 0, state: {} })) : [];

    const ticks = $$('.rounds-bar i');
    let queued = false;
    let first = true;
    function frame() {
        queued = false;
        let moving = false;
        for (const s of scenes) {
            const box = s.node.getBoundingClientRect();
            const target = clamp(-box.top / Math.max(1, box.height - innerHeight));
            const visible = box.bottom > -200 && box.top < innerHeight + 200;
            // A short glide so a mouse wheel does not look like steps. Scenes off screen jump.
            s.at = first || !visible || Math.abs(target - s.at) < .0004 ? target : s.at + (target - s.at) * .22;
            if (s.at !== target) moving = true;
            if (s.at === s.shown) continue;
            s.shown = s.at;
            s.node.style.setProperty('--p', s.at.toFixed(4));
            SCENES[s.name]?.(s.at, s.node, s.state);
        }
        first = false;
        const page = scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight);
        ticks.forEach((t, i) => t.classList.toggle('on', page * 24 > i + .5));
        if (moving) queue();
    }
    function queue() { if (!queued) { queued = true; requestAnimationFrame(frame); } }
    const measure = () => {
        for (const s of scenes) { s.shown = -1; s.state.base = null; if (s.name === 'hero') s.node.style.removeProperty('--r'); if (s.name === 'strip') $('.track', s.node).style.transform = ''; }
        queue();
    };
    ticks.forEach((t, i) => t.classList.toggle('t', WINNERS[i % WINNERS.length] === 1));
    let width = innerWidth;
    addEventListener('scroll', queue, { passive: true });
    // Phones fire resize when the address bar hides: only a new width matters there.
    addEventListener('resize', () => { if (innerWidth !== width || matchMedia('(hover: hover)').matches) { width = innerWidth; measure(); } });
    addEventListener('load', measure);
    measure();

    $$('.tour .tab-btn').forEach((b, i, all) => b.addEventListener('click', () => {
        const s = $('.tour');
        if (!anim || innerWidth <= 980) return;
        scrollTo({ top: s.offsetTop + ((i + .5) / all.length) * (s.offsetHeight - innerHeight), behavior: 'smooth' });
    }));

    // ---------- hero: the view moves with the mouse, and a click shoots ----------
    const hero = scenes.find((s) => s.name === 'hero');
    if (hero && matchMedia('(hover: hover)').matches) {
        hero.node.addEventListener('pointermove', (e) => {
            hero.state.mx = (.5 - e.clientX / innerWidth) * 46;
            hero.state.my = (.5 - e.clientY / innerHeight) * 30;
            hero.shown = -1;
            queue();
        });
    }
    $('.hero .scope')?.addEventListener('click', (e) => {
        const art = $('.scope-art', e.currentTarget);
        const box = art.getBoundingClientRect();
        const hole = el('span', 'hole');
        hole.style.left = `${((e.clientX - box.left) / box.width) * 100}%`;
        hole.style.top = `${((e.clientY - box.top) / box.height) * 100}%`;
        art.append(hole);
        if (art.children.length > 30) art.firstElementChild.remove();
    });

    // ---------- veto: same order as the app: two bans, the picks, the other bans, and the last map decides ----------
    const grid = $('.maps');
    if (grid) {
        const cards = $$('.map', grid);
        const formats = $$('#vetoFormat button');
        const plan = (need) => {
            const bans = cards.length - need;
            const acts = [...Array(Math.min(2, bans)).fill('ban'), ...Array(need - 1).fill('pick'), ...Array(Math.max(0, bans - 2)).fill('ban')];
            return acts.map((act, i) => [i % 2, act]);
        };
        let ORDER = plan(3);
        const turn = $('#vetoTurn');
        const foot = $('#vetoDone');
        const again = $('#vetoAgain');
        const random = $('#vetoRandom');
        let step = 0; let series = []; let timer = 0; let auto = false;
        const left = () => cards.filter((c) => !c.dataset.done);
        const render = () => {
            const [team, act] = ORDER[step] ?? [];
            const mine = team === 0 && !auto;
            cards.forEach((c) => { c.classList.toggle('open', mine && !c.dataset.done); c.classList.toggle('ban', act === 'ban'); c.disabled = !(mine && !c.dataset.done); if (!c.dataset.done) $('small', c).textContent = mine ? T[act === 'ban' ? 'clickBan' : 'clickPick'] : ''; });
            const badge = el('b', mine || !act ? '' : 'wait', !act ? T.vetoDone : mine ? T.yourTurn : TEAMS[team]);
            turn.replaceChildren(badge, el('span', '', !act ? T.vetoSeries.replace('{maps}', series.map((m) => T.maps[m]).join(', ')) : T[`${mine ? 'you' : 'they'}${act === 'ban' ? 'Ban' : 'Pick'}`]));
            foot.hidden = Boolean(act);
            again.hidden = step === 0;
            random.hidden = !act || auto;
            if (act && !mine) timer = setTimeout(() => play(left()[Math.floor(Math.random() * left().length)]), auto ? 260 : 850);
        };
        const mark = (card, cls, note) => { card.dataset.done = '1'; card.classList.add(cls); $('small', card).textContent = note; };
        const play = (card) => {
            const [team, act] = ORDER[step];
            const map = card.dataset.map;
            if (act === 'pick') series.push(map);
            mark(card, act === 'ban' ? 'banned' : 'picked', T[act === 'ban' ? 'bannedBy' : 'pickedBy'].replace('{team}', TEAMS[team]).replace('{n}', series.length));
            step++;
            if (step === ORDER.length) { const rest = left()[0]; series.push(rest.dataset.map); mark(rest, 'picked', T.decider.replace('{n}', series.length)); setMatchMap(series[0]); }
            render();
        };
        const reset = () => { clearTimeout(timer); step = 0; series = []; auto = false; cards.forEach((c) => { delete c.dataset.done; c.classList.remove('banned', 'picked'); }); };
        cards.forEach((c) => c.addEventListener('click', () => { if (!c.disabled) play(c); }));
        formats.forEach((b) => b.addEventListener('click', () => {
            formats.forEach((x) => x.setAttribute('aria-pressed', x === b));
            ORDER = plan(+b.dataset.n);
            reset();
            render();
        }));
        again.addEventListener('click', () => { reset(); render(); });
        random.addEventListener('click', () => { clearTimeout(timer); auto = true; render(); });
        render();
    }
})();
