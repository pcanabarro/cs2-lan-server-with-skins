CS2 LAN setup with Web UI + Inventory Simulator
===============================================

Quick start (recommended)
-------------------------
1) Run `setup_cs2_lan.bat` once (as Administrator).
2) Copy `.env.example` to `.env`.
3) Edit `.env`:
   - Set `RCON_PASSWORD` (required for Web UI controls).
   - Set `STEAM_ACCOUNT_TOKEN` only if players will join from outside your LAN.
4) Run `start_ui.bat`.
5) Open `http://localhost:3000` and start the server from the UI.

Requirements
------------
- Windows with Node.js installed
- Run scripts from elevated Command Prompt
- Internet access for initial downloads
- CS2 dedicated server installed at `C:\cs2server`

Main scripts
------------
- `setup_cs2_lan.bat`: setup entrypoint (calls `repair_skins_plugin.bat`)
- `start_ui.bat`: installs Web UI dependencies (first run) and starts the control panel
- `start_cs2_lan_competitive.bat`: direct competitive server start (optional/manual path)
- `start_cs2_lan_deathmatch_bots.bat`: direct deathmatch + bots start (optional/manual path)

Notes
-----
- `.env` is ignored by git. Do not commit secrets/tokens.
- `steam_account_token.txt` is treated as legacy fallback; prefer `.env`.
- If `!ws` does nothing, confirm:
  `C:\cs2server\game\csgo\addons\counterstrikesharp\plugins\InventorySimulator` exists.
