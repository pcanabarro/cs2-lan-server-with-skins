const statusBadge = document.getElementById('statusBadge');
const btnStart = document.getElementById('btnStart');
const btnStop = document.getElementById('btnStop');
const terminalLog = document.getElementById('terminalLog');
const mapSelect = document.getElementById('mapSelect');
const modeSelect = document.getElementById('modeSelect');

async function loadModes() {
    try {
        const res = await fetch('/api/modes');
        const data = await res.json();
        if (modeSelect) {
            modeSelect.innerHTML = data.modes.map(m => `<option value="${m.id}">${m.name}</option>`).join('');
            
            // Update map select based on mode
            modeSelect.onchange = () => {
                const selectedMode = data.modes.find(m => m.id === modeSelect.value);
                if (selectedMode && selectedMode.default_map) {
                    mapSelect.value = selectedMode.default_map;
                }
            };
        }
    } catch (e) {
        console.error('Failed to load modes:', e);
    }
}

function logToTerminal(message, type = 'info') {
    const p = document.createElement('p');
    p.className = type;
    
    const time = new Date().toLocaleTimeString();
    p.textContent = `[${time}] ${message}`;
    
    terminalLog.appendChild(p);
    terminalLog.scrollTop = terminalLog.scrollHeight;
}

async function updateStatus() {
    try {
        const res = await fetch('/api/status');
        const data = await res.json();
        
        if (data.running) {
            statusBadge.textContent = 'ONLINE';
            statusBadge.className = 'status-badge online';
            btnStart.disabled = true;
            btnStop.disabled = false;
        } else {
            statusBadge.textContent = 'OFFLINE';
            statusBadge.className = 'status-badge';
            btnStart.disabled = false;
            btnStop.disabled = true;
        }
    } catch (e) {
        statusBadge.textContent = 'DISCONNECTED';
        statusBadge.className = 'status-badge';
        btnStart.disabled = true;
        btnStop.disabled = true;
        console.error(e);
    }
}

async function startServer() {
    logToTerminal('Starting server...', 'info');
    btnStart.disabled = true;
    
    try {
        const mapSelect = document.getElementById('mapSelect');
        const networkSelect = document.getElementById('networkSelect');
        const modeSelect = document.getElementById('modeSelect');
        
        const res = await fetch('/api/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                mode: modeSelect ? modeSelect.value : 'competitive',
                map: mapSelect ? mapSelect.value : 'de_mirage',
                svLan: networkSelect ? networkSelect.value : '1'
            })
        });
        const data = await res.json();
        
        if (data.success) {
            logToTerminal(data.message, 'success');
        } else {
            logToTerminal(data.message || 'Failed to start', 'error');
            btnStart.disabled = false;
        }
        updateStatus();
    } catch (e) {
        logToTerminal('Error connecting to backend', 'error');
        btnStart.disabled = false;
    }
}

async function stopServer() {
    logToTerminal('Stopping server...', 'info');
    btnStop.disabled = true;
    
    try {
        const res = await fetch('/api/stop', { method: 'POST' });
        const data = await res.json();
        
        if (data.success) {
            logToTerminal(data.message, 'success');
        } else {
            logToTerminal(data.message || 'Failed to stop', 'error');
            btnStop.disabled = false;
        }
        updateStatus();
    } catch (e) {
        logToTerminal('Error connecting to backend', 'error');
        btnStop.disabled = false;
    }
}

async function sendRcon(command, silent = false) {
    if (!silent) logToTerminal(`> ${command}`, 'info');
    
    try {
        const res = await fetch('/api/rcon', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ command })
        });
        const data = await res.json();
        
        if (data.success) {
            if (!silent) {
                if (data.response && data.response.trim().length > 0) {
                    logToTerminal(data.response, 'success');
                } else {
                    logToTerminal('Command executed successfully', 'success');
                }
            }
            return data.response;
        } else {
            if (!silent) logToTerminal(data.error || 'Command failed', 'error');
            return null;
        }
    } catch (e) {
        if (!silent) logToTerminal('Connection error', 'error');
        return null;
    }
}

async function fetchPlayers() {
    const statusBadgeText = document.getElementById('statusBadge').textContent;
    const playerList = document.getElementById('playerList');
    const playerCount = document.getElementById('playerCount');
    
    if (statusBadgeText !== 'ONLINE') {
        if (playerList) playerList.innerHTML = '<li><span style="color:var(--text-muted)">Server offline</span></li>';
        if (playerCount) playerCount.textContent = '0';
        return;
    }

    const response = await sendRcon('status', true);
    if (!response || !playerList) return;

    // Parse status output
    const lines = response.split('\n');
    let inPlayers = false;
    let players = [];

    for (let line of lines) {
        if (line.includes('---------players--------')) {
            inPlayers = true;
            continue;
        }
        if (inPlayers) {
            if (line.includes('#end') || line.includes('---------')) {
                inPlayers = false;
                break;
            }
            // Match player lines: id time ping loss state rate adr name
            // Example: 0 BOT 0 0 active 0 'Seal'
            // Example: 1 10:00 15 0 active 786048 192.168.1.10:27005 'Player1'
            const match = line.match(/\s+\d+\s+([^\s]+)\s+([^\s]+)\s+[^\s]+\s+[^\s]+\s+[^\s]+\s+(?:[^\s]+\s+)?'(.+)'/);
            if (match) {
                let time = match[1];
                let ping = match[2];
                let name = match[3];
                players.push({ name, ping, time });
            }
        }
    }

    playerCount.textContent = players.length;
    if (players.length === 0) {
        playerList.innerHTML = '<li><span style="color:var(--text-muted)">No players online</span></li>';
    } else {
        playerList.innerHTML = '';
        players.forEach(p => {
            const isBot = p.time === 'BOT';
            const icon = isBot ? '<i class="fa-solid fa-robot"></i>' : '<i class="fa-solid fa-user"></i>';
            const pingDisplay = isBot ? 'BOT' : `${p.ping}ms`;
            playerList.innerHTML += `<li><span>${icon} <strong style="margin-left:8px">${p.name}</strong></span> <span style="color:var(--text-muted); font-size:0.9rem">${pingDisplay}</span></li>`;
        });
    }
}

// Check status every 5 seconds
setInterval(() => {
    updateStatus();
    fetchPlayers();
}, 5000);
updateStatus();
fetchPlayers();

async function loadDemos() {
    try {
        const res = await fetch('/api/demos');
        const demos = await res.json();
        const list = document.getElementById('demoList');
        if (!list) return;
        
        if (demos.length === 0) {
            list.innerHTML = '<li>No demos found</li>';
            return;
        }
        
        list.innerHTML = '';
        demos.forEach(d => {
            list.innerHTML += `<li><span>${d.name} <small style="color:#aaa;margin-left:10px;">${d.date}</small></span> <a href="/download/demo/${d.name}"><i class="fa-solid fa-download"></i> Download</a></li>`;
        });
    } catch(e) {
        console.error('Error loading demos:', e);
    }
}

setInterval(loadDemos, 10000);
loadDemos();
loadModes();

async function saveCustomMode(event) {
    event.preventDefault();
    
    const name = document.getElementById('customName').value.trim();
    const gameType = document.getElementById('customGameType').value;
    const gameMode = document.getElementById('customGameMode').value;
    const defaultMap = document.getElementById('customDefaultMap').value;
    const extraArgs = document.getElementById('customExtraArgs').value.trim();
    
    if (!name) return;
    
    // Generate a simple ID slug from name
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/(^_+|_+$)/g, '');
    
    // Collect all parameters
    const params = {
        // Match Rules
        mp_overtime_enable: document.getElementById('paramOvertime').value,
        mp_overtime_maxrounds: document.getElementById('paramOTRounds').value,
        mp_overtime_startmoney: document.getElementById('paramOTMoney').value,
        mp_overtime_limit: document.getElementById('paramOTLimit').value,
        mp_friendlyfire: document.getElementById('paramFF').value,
        mp_free_armor: document.getElementById('paramFreeArmor').value,
        mp_give_player_c4: document.getElementById('paramC4').value,
        mp_forcecamera: document.getElementById('paramForceCamera').value,
        sv_cheats: document.getElementById('paramCheats').value,
        // Timers & Limits
        mp_roundtime: document.getElementById('paramRoundTime').value,
        mp_freezetime: document.getElementById('paramFreezeTime').value,
        mp_buytime: document.getElementById('paramBuyTime').value,
        mp_c4timer: document.getElementById('paramC4Timer').value,
        mp_warmuptime: document.getElementById('paramWarmupTime').value,
        mp_maxrounds: document.getElementById('paramMaxRounds').value,
        mp_startmoney: document.getElementById('paramStartMoney').value,
        mp_maxmoney: document.getElementById('paramMaxMoney').value,
        // Players & Bots
        bot_quota: document.getElementById('paramBotQuota').value,
        bot_difficulty: document.getElementById('paramBotDifficulty').value,
        mp_autoteambalance: document.getElementById('paramAutoBalance').value,
        mp_limitteams: document.getElementById('paramLimitTeams').value,
    };
    
    // Build cfg_commands string (for the .cfg file)
    const cfgLines = Object.entries(params).map(([key, val]) => `${key} ${val}`);
    const cfgCommands = cfgLines.join('\n');
    
    // Build extra_args for launch-time params  
    const maxPlayers = document.getElementById('paramMaxPlayers').value;
    let launchArgs = `+maxplayers ${maxPlayers}`;
    if (extraArgs) launchArgs += ` ${extraArgs}`;
    
    logToTerminal(`Creating custom mode: "${name}"...`, 'info');
    
    try {
        const res = await fetch('/api/modes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id,
                name,
                game_type: gameType,
                game_mode: gameMode,
                default_map: defaultMap,
                extra_args: launchArgs,
                cfg_commands: cfgCommands,
                description: 'User customized mode.'
            })
        });
        
        const data = await res.json();
        if (data.success) {
            logToTerminal(`Successfully saved custom mode: "${name}"!`, 'success');
            document.getElementById('customModeForm').reset();
            // Reset overtime visibility
            updateOvertimeVisibility();
            // Reload the dropdown lists
            await loadModes();
            alert(`Mode "${name}" saved! It is now selectable in the 'Game Mode' dropdown.`);
        } else {
            logToTerminal(data.message || 'Failed to save mode', 'error');
            alert(data.message || 'Failed to save mode');
        }
    } catch (e) {
        logToTerminal('Error connecting to backend to save mode', 'error');
        console.error(e);
    }
}

function updateOvertimeVisibility() {
    const ot = document.getElementById('paramOvertime');
    const otRoundsRow = document.getElementById('overtimeMaxRoundsRow');
    const otMoneyRow = document.getElementById('overtimeMoneyRow');
    const otLimitRow = document.getElementById('overtimeLimitRow');
    if (ot && otRoundsRow && otMoneyRow && otLimitRow) {
        const show = ot.value === '1';
        otRoundsRow.style.display = show ? 'flex' : 'none';
        otMoneyRow.style.display = show ? 'flex' : 'none';
        otLimitRow.style.display = show ? 'flex' : 'none';
    }
}

// Wire up overtime toggle
document.addEventListener('DOMContentLoaded', () => {
    const otSelect = document.getElementById('paramOvertime');
    if (otSelect) {
        otSelect.addEventListener('change', updateOvertimeVisibility);
        updateOvertimeVisibility();
    }
});

function switchTab(tabId, btnElement) {
    // Hide all tab contents
    document.querySelectorAll('.tab-content').forEach(tab => {
        tab.classList.remove('active');
    });
    // Remove active class from all buttons
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    
    // Show the selected tab
    document.getElementById(tabId).classList.add('active');
    // Set the clicked button as active
    btnElement.classList.add('active');
}
