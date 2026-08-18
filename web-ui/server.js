const express = require('express');
const cors = require('cors');
const { exec, spawn } = require('child_process');
const { Rcon } = require('rcon-client');
const path = require('path');
const fs = require('fs');

const app = express();
const port = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function loadEnvFile(filePath) {
    const values = {};
    if (!fs.existsSync(filePath)) return values;

    for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const separator = trimmed.indexOf('=');
        if (separator === -1) continue;

        const key = trimmed.slice(0, separator).trim();
        const value = trimmed.slice(separator + 1).trim();
        values[key] = value;
    }

    return values;
}

const envFromFile = loadEnvFile(path.join(__dirname, '..', '.env'));
const gameModes = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'game_modes.json'), 'utf8'));

const RCON_HOST = '127.0.0.1';
const RCON_PORT = 27015;
const RCON_PASSWORD = process.env.RCON_PASSWORD || envFromFile.RCON_PASSWORD || '123';
const SERVER_DIR = process.env.SERVER_DIR || envFromFile.SERVER_DIR || 'C:\\cs2server';

let serverProcess = null;

// Helper to check if CS2 process is running
function checkServerRunning(callback) {
    exec('wmic process where "name=\'cs2.exe\'" get commandline', (err, stdout, stderr) => {
        if (err) {
            callback(false);
            return;
        }
        if (stdout.toLowerCase().includes('-dedicated')) {
            callback(true);
        } else {
            callback(false);
        }
    });
}

// Get Game Modes
app.get('/api/modes', (req, res) => {
    res.json(gameModes);
});

// Save New Game Mode
app.post('/api/modes', (req, res) => {
    const { id, name, game_type, game_mode, default_map, extra_args, cfg_commands, description } = req.body;
    
    if (!id || !name) {
        return res.status(400).json({ success: false, message: 'ID and Name are required' });
    }

    // Check if ID already exists
    if (gameModes.modes.find(m => m.id === id)) {
        return res.status(400).json({ success: false, message: 'Mode ID already exists' });
    }

    // If cfg_commands provided, save a .cfg file
    let finalExtraArgs = extra_args || '';
    if (cfg_commands && cfg_commands.trim()) {
        const cfgFileName = `custom_${id}.cfg`;
        const cfgDir = path.join(SERVER_DIR, 'game', 'csgo', 'cfg');
        const cfgPath = path.join(cfgDir, cfgFileName);
        
        try {
            const header = `// Auto-generated config for custom mode: ${name}\n// Created: ${new Date().toISOString()}\n\n`;
            fs.writeFileSync(cfgPath, header + cfg_commands + '\n');
            console.log(`Saved custom cfg: ${cfgPath}`);
            // Prepend +exec to extra_args so it runs after gamemode configs
            finalExtraArgs = `+exec ${cfgFileName} ${finalExtraArgs}`.trim();
        } catch (e) {
            console.error('Failed to write .cfg file:', e.message);
            return res.status(500).json({ success: false, message: 'Failed to save .cfg file to server' });
        }
    }

    const newMode = {
        id,
        name,
        game_type: parseInt(game_type) || 0,
        game_mode: parseInt(game_mode) || 0,
        default_map: default_map || 'de_mirage',
        description: description || '',
        extra_args: finalExtraArgs
    };

    gameModes.modes.push(newMode);

    try {
        fs.writeFileSync(path.join(__dirname, '..', 'game_modes.json'), JSON.stringify(gameModes, null, 2));
        res.json({ success: true, message: 'Mode saved successfully', modes: gameModes });
    } catch (e) {
        res.status(500).json({ success: false, message: 'Failed to save to game_modes.json' });
    }
});

// Start Server
app.post('/api/start', (req, res) => {
    checkServerRunning((isRunning) => {
        if (isRunning) {
            return res.json({ success: false, message: 'Server is already running' });
        }

        const modeId = req.body.mode || 'competitive';
        const map = req.body.map;
        const svLan = req.body.svLan !== undefined ? req.body.svLan : '1';
        
        const modeConfig = gameModes.modes.find(m => m.id === modeId) || gameModes.modes[0];
        const selectedMap = map || modeConfig.default_map;

        const gameBin = path.join(SERVER_DIR, 'game', 'bin', 'win64', 'cs2.exe');
        const gameInfoFile = path.join(SERVER_DIR, 'game', 'csgo', 'gameinfo.gi');
        
        if (!fs.existsSync(gameBin)) {
            return res.json({ success: false, message: `CS2 executable not found at ${gameBin}` });
        }

        // Check MetaMod
        try {
            const gameInfoContent = fs.readFileSync(gameInfoFile, 'utf8');
            if (!gameInfoContent.toLowerCase().includes('csgo/addons/metamod')) {
                console.warn('MetaMod not enabled in gameinfo.gi');
                // We could still start, but plugins won't load. Batch file errored out here.
            }
        } catch (e) {
            console.error('Could not read gameinfo.gi:', e.message);
        }

        // Generate active_mode.cfg so custom parameters override gamemode config on map load
        try {
            const cfgDir = path.join(SERVER_DIR, 'game', 'csgo', 'cfg');
            const activeModePath = path.join(cfgDir, 'active_mode.cfg');
            const customCfgFile = `custom_${modeId}.cfg`;
            
            let activeContent = `// Automatically generated on server start\n// Loads the current mode config after map load\n\n`;
            if (fs.existsSync(path.join(cfgDir, customCfgFile))) {
                activeContent += `exec ${customCfgFile}\n`;
            } else {
                activeContent += `// No custom config for mode: ${modeId}\n`;
            }
            fs.writeFileSync(activeModePath, activeContent);
        } catch (e) {
            console.error('Failed to write active_mode.cfg:', e.message);
        }

        const steamToken = envFromFile.STEAM_ACCOUNT_TOKEN || '';
        const hostname = `CS2 LAN - ${modeConfig.name}`;
        
        let args = [
            '-dedicated',
            '-port', RCON_PORT,
            '+tv_port', '27020',
            '+map', selectedMap,
            '+hostname', `"${hostname}"`,
            '+game_type', modeConfig.game_type,
            '+game_mode', modeConfig.game_mode,
            '+rcon_password', `"${RCON_PASSWORD}"`,
            '+sv_lan', svLan,
            '+exec', 'server.cfg'
        ];

        if (steamToken) {
            args.push('+sv_setsteamaccount', `"${steamToken}"`);
        }

        if (modeConfig.extra_args) {
            // Append extra args - need to be careful with splitting if they contain spaces
            // For simplicity, we can just join them into the final command string if using exec
            // or push individually if using spawn.
            args.push(...modeConfig.extra_args.split(' '));
        }

        // Check for InventorySimulator
        const invSimPath = path.join(SERVER_DIR, 'game', 'csgo', 'addons', 'counterstrikesharp', 'plugins', 'InventorySimulator');
        if (fs.existsSync(invSimPath)) {
            args.push('+exec', 'InventorySimulator/config.cfg');
        }

        const command = `start "CS2 LAN Server" "${gameBin}" ${args.join(' ')}`;
        console.log('Starting server with command:', command);

        exec(command, { cwd: SERVER_DIR }, (err) => {
            if (err) {
                console.error('Failed to start CS2:', err);
                return res.json({ success: false, message: 'Failed to launch CS2 process' });
            }
        });

        const modeStr = svLan === '1' ? 'LAN Mode' : 'Public/Internet Mode';
        res.json({ success: true, message: `Server starting: ${modeConfig.name} on ${selectedMap} (${modeStr})` });
    });
});

// Stop Server
app.post('/api/stop', (req, res) => {
    // Only kill cs2.exe instances that have '-dedicated' in their command line.
    // This protects the user's actual game client from being closed.
    exec('wmic process where "name=\'cs2.exe\' and commandline like \'%dedicated%\'" call terminate', (err, stdout, stderr) => {
        if (err) {
            return res.json({ success: false, message: 'Failed to stop server or not running' });
        }
        res.json({ success: true, message: 'Server stopped' });
    });
});

// Status Endpoint
app.get('/api/status', (req, res) => {
    checkServerRunning((isRunning) => {
        res.json({ running: isRunning });
    });
});

// RCON Endpoint
app.post('/api/rcon', async (req, res) => {
    const { command } = req.body;
    if (!command) {
        return res.status(400).json({ success: false, error: 'No command provided' });
    }

    try {
        // Dynamically find the IP that CS2 bound RCON to
        const getRconIp = () => new Promise(resolve => {
            exec('netstat -ano | findstr 27015 | findstr LISTENING', (err, stdout) => {
                if (!stdout) return resolve(RCON_HOST);
                
                const match = stdout.match(/TCP\s+([0-9\.]+):27015/);
                const ip = match ? match[1] : RCON_HOST;
                // If bound to 0.0.0.0, use localhost instead
                resolve(ip === '0.0.0.0' ? '127.0.0.1' : ip);
            });
        });
        
        const hostIp = await getRconIp();
        
        const rcon = await Rcon.connect({
            host: hostIp, port: RCON_PORT, password: RCON_PASSWORD, timeout: 3000
        });
        const response = await rcon.send(command);
        rcon.end();
        res.json({ success: true, response });
    } catch (error) {
        console.error('RCON Error:', error.message);
        res.status(500).json({ success: false, error: 'Failed to execute command. Is server running and map fully loaded?' });
    }
});

// Demos Endpoint
app.get('/api/demos', (req, res) => {
    const searchDirs = [
        'C:\\cs2server\\game\\csgo\\replays',
        'C:\\cs2server\\game\\csgo\\addons\\metamod\\replays'
    ];
    let allDemos = [];
    for (const dir of searchDirs) {
        try {
            const files = fs.readdirSync(dir);
            for (const f of files) {
                if (f.endsWith('.dem')) {
                    const stat = fs.statSync(path.join(dir, f));
                    allDemos.push({ name: f, dir, time: stat.mtime.getTime(), date: stat.mtime.toLocaleString() });
                }
            }
        } catch(e) {}
    }
    allDemos.sort((a, b) => b.time - a.time);
    res.json(allDemos.slice(0, 5).map(d => ({ name: d.name, date: d.date })));
});

app.get('/download/demo/:name', (req, res) => {
    const safeName = path.basename(req.params.name);
    const searchDirs = [
        'C:\\cs2server\\game\\csgo\\replays',
        'C:\\cs2server\\game\\csgo\\addons\\metamod\\replays'
    ];
    for (const dir of searchDirs) {
        const filepath = path.join(dir, safeName);
        if (fs.existsSync(filepath)) {
            return res.download(filepath);
        }
    }
    res.status(404).send('Demo not found');
});

app.listen(port, () => {
    console.log(`Web UI listening at http://localhost:${port}`);
});
