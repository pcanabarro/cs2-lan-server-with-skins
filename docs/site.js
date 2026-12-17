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

    // ---------- the match: simulated once, then the scroll only picks a frame ----------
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
        let last = -1;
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
            $('.feed', tv).replaceChildren(...f.feed.map((k) => {
                const li = el('li');
                const half = k.half ? 1 : 13;
                li.append(el('span', `is-${sideOf(k.killer < 5 ? 0 : 1, half)}`, PLAYERS[k.killer]), ' › ', el('span', `is-${sideOf(k.victim < 5 ? 0 : 1, half)}`, PLAYERS[k.victim]), el('small', '', k.gun));
                return li;
            }));
            phoneRows.forEach((li, i) => { li.classList.toggle('dead', !f.alive[i]); li.lastElementChild.textContent = `${f.kd[i].k}-${f.kd[i].d}`; });
        };
        showFrame(anim ? 0 : frames.length - 1);
    }
    // The match plays between these two points of its scene.
    const PLAY = [.04, .9];
    function goToRound(i) {
        if (!anim) return showFrame(roundStart[i]);
        const s = $('.match');
        const p = PLAY[0] + ((roundStart[i] + .5) / frames.length) * (PLAY[1] - PLAY[0]);
        scrollTo({ top: s.offsetTop + p * (s.offsetHeight - innerHeight), behavior: 'smooth' });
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
            const q = span(p, ...PLAY);
            showFrame(Math.min(frames.length - 1, Math.floor(q * frames.length)));
            const at = p < .3 ? 0 : p < .62 ? 1 : 2;
            $$('.beat', s).forEach((b, i) => b.classList.toggle('on', i === at));
        },
        skins(p, s) {
            s.style.setProperty('--ws', span(p, 0, .5));
            const out = span(p, .42, .58);
            const parade = $('.parade', s);
            parade.style.opacity = 1 - out;
            parade.style.visibility = out === 1 ? 'hidden' : '';
            $('.ws', s).style.transform = `scale(${1 + out * .5})`;
            const a = span(p, .54, .66);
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
            track.style.transform = `translate3d(${-(track.scrollWidth - innerWidth) * span(p, .04, .96)}px, 0, 0)`;
        },
        end(p, s) {
            const full = scopeRadius($('.stage', s), .5, .5);
            const r = full + (Math.min(innerWidth, innerHeight) * .42 - full) * (1 - (1 - span(p, .1, .8)) ** 2.2);
            s.style.setProperty('--r', `${r}px`);
            $('.ring', s).style.opacity = span(p, .3, .55);
        },
    };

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
