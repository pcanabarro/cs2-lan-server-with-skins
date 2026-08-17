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
app.use(express.static('public'));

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
const RCON_HOST = '127.0.0.1';
const RCON_PORT = 27015;
const RCON_PASSWORD = process.env.RCON_PASSWORD || envFromFile.RCON_PASSWORD || '123';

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

// Start Server
app.post('/api/start', (req, res) => {
    checkServerRunning((isRunning) => {
        if (isRunning) {
            return res.json({ success: false, message: 'Server is already running' });
        }

        const map = req.body.map || 'de_mirage';
        const svLan = req.body.svLan !== undefined ? req.body.svLan : '1';
        
        // Launch the batch file in a minimized/hidden window
        const batPath = path.join(__dirname, '..', 'start_cs2_lan_competitive.bat');
        const command = `start /MIN "" "${batPath}" ${map} ${svLan}`;
        
        exec(command, { cwd: path.join(__dirname, '..') }, (err) => {
            if (err) console.error('Failed to start CS2 via bat:', err);
        });

        const modeStr = svLan === '1' ? 'LAN Mode' : 'Public/Internet Mode';
        res.json({ success: true, message: `Server started on ${map} (${modeStr})` });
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
