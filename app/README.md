# CS2 LAN Host (app)

Electron app that replaces the `.bat` scripts: installs/updates the CS2 server, installs plugins,
starts/stops the server and controls it via RCON. Plan: `../docs/PLAN-lan-host-app.md`.

Run these from a **Windows** terminal (PowerShell/cmd), not WSL: Electron and the paths are Windows-only.

```powershell
cd app
npm install
npm test          # unit tests (core)
npm start         # build + open the desktop app (http://localhost:3000 inside the window)
npm run serve     # same panel without Electron, in the browser
npm run dist      # build the installer into app/release/
```

- Settings: `%APPDATA%\CS2 LAN Host\settings.json` (Steam token encrypted with Windows DPAPI).
  In dev, the RCON password and token are imported from the repo's `.env`.
- Plugin versions: `../manifest.json` (fetched from GitHub `master` first, bundled copy as fallback).
- Port: set `CS2_LAN_HOST_PORT` (app) or `PORT` (serve) if 3000 is busy, e.g. while `start_ui.bat` is running.

Doctor (`src/core/doctor.ts`): checks disk, FACEIT, CS2 install/version (Steam API), plugins vs manifest,
gameinfo.gi, rcon_password in cfgs, skins/guidelines, legacy plugins, port 27015, firewall and internet-mode risks.
"Check & Fix" applies the safe fixes and runs Setup when needed; admin fixes (FACEIT, firewall) show the UAC prompt.
Start runs the doctor first and updates CS2/plugins automatically before launching.

Live scoreboard: the CS2 server POSTs its log to `http://127.0.0.1:3001/log/<token>`; the scoreboard is served
read-only to the LAN at `http://<pc>.local:3001/live` (set `CS2_LAN_HOST_LIVE_PORT` / `LIVE_PORT` to change the port).

Layout: `src/core` (pure logic, tested in `test/`), `src/server` (HTTP API), `src/electron` (window), `ui/` (front-end).
