# CS2 LAN Server (Fast Local Setup)

Run a CS2 dedicated server with a local Web UI (`http://localhost:3000`) for start/stop, map control, CFG shortcuts, players, and demos.


## App (beta): CS2 LAN Host

There is now a desktop app in `app/` that replaces these scripts: a first-run wizard, a self-repairing **Doctor**,
one-click start/stop, RCON, demos and a **live scoreboard** for phones/TVs on the LAN (`http://<pc>.local:3001/live`).
Download the installer from the [Releases](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases) page
(once published) or run it from source: see `app/README.md`. The scripts below keep working.

## 1. Requirements

- Windows
- **Node.js LTS** (includes `node` and `npm`)
- CS2 dedicated server already installed in:
  - `C:\cs2server`
- Run `.bat` scripts as **Administrator**

## 2. 2-Minute Setup

From this repository folder:

1. Update CS2 server + install/repair plugins:
   - `setup_cs2_lan.bat`
   - This stops any running dedicated server, runs steamcmd (`app_update 730 validate`),
     reinstalls MetaMod + CounterStrikeSharp + Inventory Simulator and re-patches `gameinfo.gi`.
   - Plugins only (no CS2 download): `setup_cs2_lan.bat --skip-cs2-update`
2. Create env file:
   - `copy .env.example .env`
3. Edit `.env`:
   - Set `RCON_PASSWORD` (required)
   - Set `STEAM_ACCOUNT_TOKEN` only for internet/public mode (optional for LAN)
4. Start UI:
   - `start_ui.bat`
5. Open:
   - `http://localhost:3000`

## 3. Quick Local Test

1. In Web UI, choose map and `LAN Only (sv_lan 1)`.
2. Click **START SERVER**.
3. Open CS2 console and connect:
   - `connect nitron.local:27015` (host PC is named `nitron`; mDNS name works on the LAN)
   - or `connect <YOUR_LAN_IP>:27015`
4. In-game chat:
   - `!ws`
5. Use UI controls (warmup/bots/CFG buttons) to confirm RCON works.

## 4. Internet/Public Test (Optional)

1. Set `STEAM_ACCOUNT_TOKEN` in `.env`.
2. In UI choose `Internet / Public (sv_lan 0)`.
3. Open router/firewall for port `27015` (TCP+UDP).
4. Friend connects:
   - `connect <PUBLIC_IP>:27015`

If token is missing, server starts anonymously and external players will be rejected (`LANRESTRICT`).
UI selection is the source of truth for mode: LAN => `sv_lan 1`, Internet => `sv_lan 0`.

## 5. Common Fixes

### `start_ui.bat` closes or fails
- Check `start_ui.log` in repo root (launcher writes detailed output there).
- Ensure `node -v` and `npm -v` work in a new Command Prompt.

### Players can't join after a CS2 update / plugins stopped working
- Every CS2 patch requires the server to be updated **and** usually new MetaMod/CounterStrikeSharp/Inventory Simulator builds.
- Bump the versions at the top of `repair_skins_plugin.bat` (`METAMOD_VERSION`, `COUNTERSTRIKESHARP_VERSION`, `INVENTORYSIM_VERSION`) and run `setup_cs2_lan.bat`.
- Check the installed CS2 version in `C:\cs2server\game\csgo\steam.inf` (`PatchVersion`).

### Web UI commands fail (`RCON failed ...`)
- Do not put `rcon_password` in `cfg/server.cfg`: it runs after launch args and overrides `RCON_PASSWORD` from `.env`.
- The start scripts launch with `-usercon +ip 0.0.0.0` so RCON listens on `127.0.0.1` too.

### "Acesso negado" / Access denied when starting the server
- FACEIT Anti-Cheat blocks the dedicated `cs2.exe`. Exit FACEIT and run `sc stop FACEITService` as Administrator.

### MetaMod/CounterStrikeSharp not loading
- Re-run `setup_cs2_lan.bat`.
- Verify `C:\cs2server\game\csgo\gameinfo.gi` contains:
  - `Game csgo/addons/metamod`
- This line must be present before launching server.

### RCON not responding (`ECONNREFUSED`)
- Start the server first and wait map load.
- Confirm `RCON_PASSWORD` in `.env` matches server startup password.

### Internet mode selected but still behaves as LAN
- Ensure there is **no** `sv_lan` line in `cfg/server.cfg` (launch argument must control this).
- Restart server after config changes.

### Server crashes when player uses `!ws`
- Run `setup_cs2_lan.bat` again to reinstall current plugin builds.
- This repo now uses stability-first defaults in `cfg/InventorySimulator/config.cfg`:
  - `invsim_ws_immediately false`
  - `invsim_ws_cooldown 30`
  - `invsim_minmodels 1`
- Restart the dedicated server after applying setup/config changes.

### Server exits instantly
- Close Faceit Anti-Cheat before launching dedicated server.

## 6. Main Scripts

- `start_ui.bat` — main entrypoint (recommended)
- `setup_cs2_lan.bat` — update CS2 server (steamcmd) + install/repair MetaMod + CounterStrikeSharp + InventorySimulator
- `start_cs2_lan_competitive.bat` — direct competitive start (advanced/manual)
- `start_cs2_lan_deathmatch_bots.bat` — direct deathmatch+bots start (advanced/manual)

## 7. Updating for a new CS2 patch (Claude Code)

This repo ships a Claude Code skill at `.claude/skills/update-cs2/`. In Claude Code, ask
"atualiza o cs2" (or run `/update-cs2`): it finds the latest MetaMod / CounterStrikeSharp /
Inventory Simulator, bumps the pins in `repair_skins_plugin.bat`, runs the setup and validates RCON.

## 8. Security Notes

- `.env` is gitignored: keep secrets there only.
- Do not commit real tokens/passwords.
- `steam_account_token.txt` is legacy fallback; prefer `.env`.
