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

// Build a PowerShell command line (encoded to avoid cmd.exe quoting issues).
function psCommand(script) {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    return `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`;
}

// Helper to check if CS2 process is running
function checkServerRunning(callback) {
    // wmic was removed from recent Windows builds; use PowerShell CIM instead.
    exec(psCommand("Get-CimInstance Win32_Process -Filter \"Name='cs2.exe'\" | Select-Object -ExpandProperty CommandLine"), (err, stdout, stderr) => {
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

        // FACEIT Anti-Cheat blocks launching the dedicated cs2.exe ("Access denied").
        const faceitCheck = "if ((Get-Process FACEIT -ErrorAction SilentlyContinue) -or ((Get-Service FACEITService -ErrorAction SilentlyContinue).Status -eq 'Running')) { 'FACEIT' }";
        exec(psCommand(faceitCheck), (faceitErr, faceitOut) => {
        if ((faceitOut || '').includes('FACEIT')) {
            return res.json({
                success: false,
                message: 'FACEIT Anti-Cheat is running and blocks the server (Access denied). Exit FACEIT from the tray and run "sc stop FACEITService" as Administrator (or reboot without FACEIT), then try again.'
            });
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
});

// Stop Server
app.post('/api/stop', (req, res) => {
    // Only kill cs2.exe instances that have '-dedicated' in their command line.
    // This protects the user's actual game client from being closed.
    const stopScript = "$p = Get-CimInstance Win32_Process -Filter \"Name='cs2.exe'\" | Where-Object { $_.CommandLine -like '*-dedicated*' };" +
        " if (-not $p) { exit 2 }; $p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }";
    exec(psCommand(stopScript), (err, stdout, stderr) => {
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

    // Find the IP that CS2 bound RCON to (normally 0.0.0.0 thanks to "+ip 0.0.0.0").
    const getListenIp = () => new Promise(resolve => {
        exec('netstat -ano | findstr :27015 | findstr LISTENING', (err, stdout) => {
            const match = (stdout || '').match(/TCP\s+([0-9.]+):27015/);
            resolve(match && match[1] !== '0.0.0.0' ? match[1] : null);
        });
    });

    const hosts = [RCON_HOST];
    const listenIp = await getListenIp();
    if (listenIp && listenIp !== RCON_HOST) hosts.push(listenIp);

    let lastError = null;
    for (const host of hosts) {
        try {
            const rcon = await Rcon.connect({ host, port: RCON_PORT, password: RCON_PASSWORD, timeout: 3000 });
            const response = await rcon.send(command);
            rcon.end();
            return res.json({ success: true, response });
        } catch (error) {
            lastError = error;
            console.error(`RCON Error (${host}):`, error.message);
        }
    }

    let hint = 'Is the server running and the map fully loaded?';
    if (/auth/i.test(lastError.message)) {
        hint = 'Wrong RCON password: RCON_PASSWORD in .env must match the server (restart the server after changing it).';
    }
    res.status(500).json({ success: false, error: `RCON failed (${lastError.message}). ${hint}` });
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
    // Open the panel in the default browser (set NO_BROWSER=1 to disable).
    if (!process.env.NO_BROWSER) {
        exec(`start "" "http://localhost:${port}"`, (err) => {
            if (err) console.error('Could not open browser automatically:', err.message);
        });
    }
});
