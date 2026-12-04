<div align="center">

<img src="docs/images/logo.png" alt="CS2 LAN Host logo" width="120">

# CS2 LAN Host

**Host a Counter-Strike 2 server for your friends in one click, with skins, a live scoreboard, stats and map vetoes.**

[![Download](https://img.shields.io/github/v/release/pcanabarro/cs2-lan-server-with-skins?label=download&color=6f8f5c&style=for-the-badge)](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-5b9bd5?style=for-the-badge&logo=windows)
[![License: MIT](https://img.shields.io/badge/license-MIT-e0a84a?style=for-the-badge)](LICENSE)

[Download](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest) · [App docs](app/README.md) · [Report a bug](https://github.com/pcanabarro/cs2-lan-server-with-skins/issues)

<img src="docs/images/friends-scoreboard.png" alt="Live scoreboard on the friends page" width="900">

</div>

---

## What it is

A Windows desktop app, **CS2 LAN Host**, that installs, updates, repairs and runs a CS2 dedicated server with
[MetaMod](https://www.sourcemm.net/), [CounterStrikeSharp](https://github.com/roflmuffin/CounterStrikeSharp) and
[Inventory Simulator](https://github.com/ianlucas/cs2-inventory-simulator-plugin) (your skins from
[inventory.cstrike.app](https://inventory.cstrike.app), refreshed in game with `!ws`).

| | |
|---|---|
| **One-click server** | First-run wizard, Start/Stop, LAN or Internet mode, maps and game modes. |
| **Doctor** | Finds and fixes what breaks a server: CS2/plugin versions, `gameinfo.gi`, FACEIT, firewall, ports. |
| **Friends page** | `http://<your-pc>.local/` on any phone, PC or TV: **Join** button, live **scoreboard**, **stats** and the **map veto** (run from the app's Veto tab). |
| **Matches** | Every match saved with round restore points, demos, delete and restore. |
| **Self-updating** | The app and the plugin versions update themselves. |

## Screenshots

**The app:** start the server, check its health and keep every match with round restore points.

<p align="center">
  <img src="docs/images/app-server.png" alt="Server tab" width="49%">
  <img src="docs/images/app-health.png" alt="Health checks" width="49%">
</p>
<p align="center"><img src="docs/images/app-matches.png" alt="Match history with restore points" width="90%"></p>

**The friends page** (`http://<your-pc>.local/`): join button, live scoreboard, stats and map veto, on any device.

<p align="center">
  <img src="docs/images/friends-stats.png" alt="Stats: leaderboard and records" width="68%">
  <img src="docs/images/friends-phone.png" alt="Friends page on a phone" width="25%">
</p>
<p align="center"><img src="docs/images/friends-veto.png" alt="Map veto" width="90%"></p>

## Quick start

1. Download and run the installer from [Releases](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest).
2. Follow the wizard: it downloads the CS2 server to `C:\cs2server` and installs the plugins.
3. Click **Start**. Friends open `http://<your-pc>.local/` and press **Join**.

Playing over the internet: choose **Internet** mode, add a Steam game server token
([steamcommunity.com/dev/managegameservers](https://steamcommunity.com/dev/managegameservers), app 730) and forward
port `27015` TCP+UDP on your router.

## Repository layout

```
.
├── app/                 CS2 LAN Host (Electron + Express, TypeScript)
│   ├── src/core/        server logic: setup, doctor, RCON, matches, stats, veto, live log parser
│   ├── src/server/      control panel API (127.0.0.1:3000) and friends page (port 80)
│   ├── src/electron/    desktop shell, tray, auto-update
│   ├── ui/              control panel; ui/live/ is the public friends page
│   └── test/            vitest
├── cfg/                 server configs copied into the CS2 server (server.cfg, Inventory Simulator)
├── scripts/             manual alternative to the app (Windows .bat)
├── docs/                plan and design decisions
├── manifest.json        pinned plugin versions the app installs
└── .env.example         RCON password / Steam token for the scripts and dev mode
```

## Scripts (without the app)

Run from a Command Prompt **as Administrator**, after `copy .env.example .env` and setting `RCON_PASSWORD`
(and `STEAM_ACCOUNT_TOKEN` for internet mode):

| Script | What it does |
|---|---|
| `scripts\setup-server.bat` | Updates the CS2 server (steamcmd) and installs MetaMod, CounterStrikeSharp and Inventory Simulator. `--skip-cs2-update` reinstalls plugins only. |
| `scripts\start-competitive.bat [map] [sv_lan]` | Starts a competitive server. `sv_lan`: `1` LAN (default), `0` internet. |
| `scripts\start-deathmatch-bots.bat [map] [sv_lan]` | Starts deathmatch with bots. |

## Troubleshooting

<details>
<summary><b>Players can't join after a CS2 update / plugins stopped working</b></summary>

Every CS2 patch needs the server updated **and** usually new plugin builds. The app's Doctor handles it; with the
scripts, bump the versions at the top of `scripts\setup-server.bat` and run it. In Claude Code, `/update-cs2` does it
for you (`.claude/skills/update-cs2/`).
</details>

<details>
<summary><b>"Access denied" when starting the server</b></summary>

FACEIT Anti-Cheat blocks the dedicated `cs2.exe`. Exit FACEIT and run `sc stop FACEITService` as Administrator
(the Doctor offers this fix).
</details>

<details>
<summary><b>RCON fails</b></summary>

Do not put `rcon_password` in `cfg/server.cfg`: it overrides the launch password. Start the server and wait for the
map to load before sending commands.
</details>

<details>
<summary><b>Internet mode still behaves like LAN</b></summary>

There must be **no** `sv_lan` line in `cfg/server.cfg`; the launch argument controls it. Without a Steam token,
players from outside are rejected (`LANRESTRICT`).
</details>

<details>
<summary><b>Server crashes when someone types <code>!ws</code></b></summary>

Reinstall the plugins (Doctor or `scripts\setup-server.bat --skip-cs2-update`). The repo ships stability-first
Inventory Simulator settings in `cfg/InventorySimulator/config.cfg`.
</details>

## Security

- Secrets live in `.env` (scripts) or the app settings (token encrypted with Windows DPAPI). Never commit them.
- The friends page exposes no RCON, settings or SteamIDs. The map veto is run by the host in the app; the page only shows it. Event mode delays public match data. The control panel only answers on the host PC.

Skins come from Inventory Simulator. Valve's server guidelines do not allow them on public servers: this project is
meant for LAN parties and private games between friends.

## Credits

Made by **[pcanabarro](https://github.com/pcanabarro)**.

Built on [MetaMod:Source](https://www.sourcemm.net/), [CounterStrikeSharp](https://github.com/roflmuffin/CounterStrikeSharp)
and [CS2 Inventory Simulator](https://github.com/ianlucas/cs2-inventory-simulator-plugin). Thanks to their authors.

Released under the [MIT License](LICENSE). Not affiliated with Valve. Counter-Strike is a trademark of Valve Corporation.
