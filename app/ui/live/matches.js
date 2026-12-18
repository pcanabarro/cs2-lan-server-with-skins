'use strict';
// Matches tab: every match the host made public, from /api/public-matches. Uses common.js and stats.js (matchCard).

let publicMatches = null;
let openPublicMatch = null;

function renderPublicMatches() {
    $('matchesEmpty').hidden = publicMatches.length > 0;
    $('matchesEmpty').textContent = 'No public matches yet.';
    $('matchesList').replaceChildren(...publicMatches.map((m) => matchCard(m, openPublicMatch === m.id, () => {
        openPublicMatch = openPublicMatch === m.id ? null : m.id;
        renderPublicMatches();
    })));
}

async function loadPublicMatches() {
    try {
        const res = await fetch('/api/public-matches', { cache: 'no-store' });
        const data = await res.json();
        if (!data.available) throw new Error(data.error);
        publicMatches = data.matches;
        renderPublicMatches();
    } catch {
        if (publicMatches) return; // keep the last list
        $('matchesEmpty').hidden = false;
        $('matchesEmpty').textContent = 'Could not load the matches. Retrying...';
    }
}

// Load when the tab opens, refresh every 30 s while it stays open.
let publicMatchesTimer = null;
onTab((tab) => {
    clearInterval(publicMatchesTimer);
    if (tab !== 'matches') return;
    loadPublicMatches();
    publicMatchesTimer = setInterval(loadPublicMatches, 30_000);
});
