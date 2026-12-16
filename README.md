<div align="center">

<img src="docs/images/logo.png" alt="CS2 LAN Host logo" width="120">

# CS2 LAN Host

### Free one-click CS2 dedicated server for LAN parties and friends, with skins, map veto, knife round, live scoreboard and stats

**Host a Counter-Strike 2 server on your Windows or Linux PC in a few clicks.** No console commands, no config files, no
SteamCMD by hand: the app installs the CS2 dedicated server, MetaMod, CounterStrikeSharp and Inventory Simulator
(skins with `!ws`), keeps them updated after every CS2 patch, and gives your friends a web page to join, follow the
scoreboard on a TV and see the stats.

[![Download](https://img.shields.io/github/v/release/pcanabarro/cs2-lan-server-with-skins?label=download&color=6f8f5c&style=for-the-badge)](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-5b9bd5?style=for-the-badge&logo=windows)
![Linux](https://img.shields.io/badge/Linux-x64-c98a3d?style=for-the-badge&logo=linux&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-e0a84a?style=for-the-badge)](LICENSE)

[**Download for Windows or Linux**](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest) · [Website](https://pcanabarro.com/) · [Features](#features) · [How to host](#how-to-host-a-cs2-server-for-your-friends) · [FAQ](#faq) · [Em português](#em-português)

<img src="docs/images/friends-scoreboard.png" alt="CS2 live scoreboard on a web page: team names, score, round history, kill feed, ADR, HS% and HLTV rating" width="900">

</div>

---

## Features

| | |
|---|---|
| **One-click CS2 server** | First-run wizard, Start/Stop, **LAN or internet** mode, the CS2 map pool and more (Mirage, Inferno, Dust II, Nuke, Ancient, Anubis, Train, Overpass, Vertigo, Cobblestone, Cache, any other installed map) and game modes: Competitive 5v5, Wingman 2v2, Casual, Deathmatch with bots. |
| **CS2 skins on your server** | [Inventory Simulator](https://github.com/ianlucas/cs2-inventory-simulator-plugin): pick knives, gloves and skins at [inventory.cstrike.app](https://inventory.cstrike.app) and type `!ws` in game. Can be turned off. |
| **Map veto (BO1 / BO3 / BO5)** | Ban & pick or random draw, run by the host in the app. Everyone watches it live on their phone. The series then **loads the next map by itself** after each game over and records the results. |
| **Knife round** | Knives-only round to decide sides. The server pauses and the host enters **stay or switch** in the app. |
| **Live scoreboard for the TV** | `http://<your-pc>.local/` on any phone, PC or smart TV: **Join** button, score, team names per side, round history, kill feed, bomb status. Health and money are hidden by default (no ghosting from the TV). |
| **Stats and leaderboard** | K/D, **ADR, HS%, HLTV 1.0 rating**, entry kills, clutches, aces, records, maps and weapons, across every match played on your server. |
| **Match history, demos, round restore** | Every match is saved round by round with its demo. Restore any round after a crash or a mistake. |
| **Doctor: auto-fix after CS2 updates** | Checks CS2 and plugin versions, `gameinfo.gi`, FACEIT, Windows Firewall and ports, and fixes them with one click. |
| **Server commands and console** | Buttons for warmup, bots, training and nade practice, and a console for any other server command, all from the app. |
| **Server password (internet mode)** | Keeps strangers out. The invite message includes it; on the friends page each friend types it once and **Join** uses it. Change it while the server runs. |
| **Custom match length** | Reads `mp_maxrounds` from the server: MR12, MR8 or a quick MR2 all show correctly. |
| **English and Portuguese** | The app and the friends page are in English by default, with full **Brazilian Portuguese (pt-BR)** support: pick it in Settings; each visitor of the friends page can switch EN/PT in its footer. |
| **Light on the TV** | The friends page uses little CPU (about 2% of one core on a PC during a match), so it runs on smart TVs and old phones. |
| **Self-updating** | The app updates itself from GitHub Releases; plugin versions are verified for each CS2 patch. |

## Screenshots

### The app (host PC)

<p align="center"><img src="docs/images/app-live-match.png" alt="CS2 LAN Host live match: score, round history, team names per side, pause, resume, restart" width="90%"></p>

<p align="center">
  <img src="docs/images/app-controls.png" alt="CS2 server commands in one click: warmup, bots, training and nade practice, plus an RCON console" width="49%">
  <img src="docs/images/app-restore-round.png" alt="Restore any round of the CS2 match being played, with its score and time" width="49%">
</p>

<p align="center">
  <img src="docs/images/app-home.png" alt="Start a CS2 server: map, game mode, LAN or internet, next map of the series preselected" width="49%">
  <img src="docs/images/app-veto.png" alt="CS2 map veto BO3: ban and pick for both teams, side choice, veto log" width="49%">
</p>

<p align="center">
  <img src="docs/images/app-knife-round.png" alt="CS2 knife round: the winners choose stay or switch in the app" width="49%">
  <img src="docs/images/app-public-page.png" alt="The friends page embedded in the app, with a Share drawer for the link, QR code and invite" width="49%">
</p>

<p align="center">
  <img src="docs/images/app-matches.png" alt="CS2 match history with round backups, restore points and demos" width="49%">
  <img src="docs/images/app-health.png" alt="Doctor health checks: CS2 server version, plugins, FACEIT, firewall, port 27015" width="49%">
</p>

<p align="center">
  <img src="docs/images/app-server-password.png" alt="Settings of the CS2 server app: server password and Steam token for internet mode" width="49%">
</p>

### The friends page (any phone, PC or TV on your network)

<p align="center">
  <img src="docs/images/friends-stats.png" alt="CS2 stats leaderboard: ADR, HS%, HLTV rating, entry kills, clutches and records" width="68%">
  <img src="docs/images/friends-phone.png" alt="CS2 scoreboard and join button on a phone" width="25%">
</p>
<p align="center"><img src="docs/images/friends-password.png" alt="Join a password-protected CS2 server: the password typed on the page goes into the Join button and the connect command" width="90%"></p>
<p align="center"><img src="docs/images/friends-veto.png" alt="CS2 map veto followed live on the friends page" width="90%"></p>

## How to host a CS2 server for your friends

1. **Download** `CS2-LAN-Host-Setup-<version>.exe` from [Releases](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest)
   and install it. The installer is not signed: on the SmartScreen prompt click **More info → Run anyway**.
2. **Follow the wizard.** It downloads the CS2 dedicated server (about 70 GB, once) to `C:\cs2server` and installs the
   plugins.
3. Click **Start server**. Friends on the same network open `http://<your-pc>.local/` and press **Join**, or paste
   `connect <your-ip>` in the CS2 console.
4. Optional: run a **map veto** in the Veto tab, and a **knife round** from Live match.

**Playing over the internet:** choose **Internet** mode, add a Steam game server login token (GSLT,
[steamcommunity.com/dev/managegameservers](https://steamcommunity.com/dev/managegameservers), App ID 730) and
forward port `27015` TCP+UDP on your router. Set a **server password** in Settings, or anyone can join.

### Linux

Linux (x64) is supported with the **native Linux CS2 dedicated server**, no Wine. Download
`CS2-LAN-Host-<version>-x86_64.AppImage` (auto-updates) or `CS2-LAN-Host-<version>-amd64.deb` from
[Releases](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest); the server goes to `~/cs2server`.
On Debian/Ubuntu, SteamCMD needs `lib32gcc-s1` (the Doctor offers to install it).

You can control it from the desktop app, from the panel in a browser, or from a terminal, including over SSH,
with the `cs2lan` command:

```bash
git clone https://github.com/pcanabarro/cs2-lan-server-with-skins && cd cs2-lan-server-with-skins
scripts/linux/cs2lan install   # builds the app, adds a systemd user service and ~/.local/bin/cs2lan
cs2lan up de_mirage            # starts the app and the server, waits until players can join
cs2lan status                  # also: setup, doctor, config set, live, rcon, console, down... (cs2lan help)
```
Optional: `sudo bash scripts/linux/setup-lan-name.sh` lets the friends page use port 80 and lets friends reach this PC
as `lan` (`http://lan/`, `connect lan`). Details: [app/README.md](app/README.md#linux).

## FAQ

<details>
<summary><b>Is it free?</b></summary>

Yes. CS2 LAN Host is open source under the MIT license. The CS2 dedicated server is free from Steam.
</details>

<details>
<summary><b>Do my friends need to install anything?</b></summary>

No. They play with their normal CS2 and open the friends page in a browser to join and follow the match.
</details>

<details>
<summary><b>Are the skins real? Do they change my Steam inventory?</b></summary>

No. Inventory Simulator shows the skins only on your server; nothing changes in anyone's Steam inventory. Valve's
server guidelines do not allow them on public servers: this project is meant for LAN parties and private games.
You can turn skins (or all plugins) off in Settings.
</details>

<details>
<summary><b>The server stopped working after a CS2 update</b></summary>

Open **Health & updates** and click **Fix everything** (or **Setup / Update**). Every CS2 patch needs the server
updated and usually new plugin builds; if plugins are not ready yet, turn plugins off to play vanilla.
</details>

<details>
<summary><b>"Access denied" when starting the server</b></summary>

FACEIT Anti-Cheat blocks the dedicated `cs2.exe`. Close FACEIT; the Doctor offers to stop its service.
</details>

<details>
<summary><b>Friends can't join</b></summary>

On the Home tab, click **Friends can't join?**. Usually it is Windows Firewall (the Doctor adds the rule) or, in
internet mode, a missing Steam token or port forward. Without a token, players from outside are rejected (`LANRESTRICT`).
</details>

<details>
<summary><b>Is it available in Portuguese?</b></summary>

Yes. English is the default; choose **Português (Brasil)** in Settings → App → Language (or in the first-run wizard).
The friends page follows the host's language, and each visitor can switch EN/PT in its footer.
</details>

<details>
<summary><b>Can I run competitive matches with a short format, overtime, BO3 series?</b></summary>

Yes. Change `mp_maxrounds` in the console and the scoreboards follow it. Series (BO1/BO3/BO5) come from the map veto,
with automatic results and the next map loaded after each game over. Overtime (MR3) is on by default in `server.cfg`,
and match rules changed in the console (rounds, overtime, freeze time...) carry over to the next map of the series.
</details>

## Em português

**Servidor de CS2 para LAN e amigos, com skins, em um clique.** O CS2 LAN Host é um app gratuito para Windows e Linux que cria
e mantém um **servidor dedicado de Counter-Strike 2** no seu PC: instala o servidor, o MetaMod, o CounterStrikeSharp e o
Inventory Simulator (**skins com `!ws`**), atualiza tudo depois de cada patch do CS2 e corrige os problemas comuns
(FACEIT, firewall, `gameinfo.gi`).

- **Como criar um servidor de CS2 com skins:** baixe o instalador em [Releases](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest),
  siga o assistente e clique em **Start server**.
- **Linux (x64):** baixe o `.AppImage` ou o `.deb` em Releases; usa o servidor dedicado nativo do CS2 para Linux (sem Wine).
  Controle pelo app, pelo painel no navegador ou pelo terminal (também por SSH) com o comando `cs2lan`.
- **Jogar CS2 com amigos na LAN ou pela internet:** os amigos abrem `http://<seu-pc>.local/` no celular e clicam em **Join**.
- **Interface em português (pt-BR):** escolha em Configurações → App → Idioma; a página dos amigos também tem EN/PT no rodapé.
- **Veto de mapas (MD1, MD3, MD5)**, **round faca** com escolha de lado, **placar ao vivo para a TV**, **estatísticas**
  (ADR, HS%, rating HLTV, clutches) e **histórico de partidas** com demos e restauração de rounds.

## Repository layout

```
.
├── app/                 CS2 LAN Host (Electron + Express, TypeScript)
│   ├── src/core/        server logic: setup, doctor, RCON, matches, stats, veto, knife round, live log parser
│   ├── src/server/      control panel API (127.0.0.1:3000) and friends page (port 80)
│   ├── src/electron/    desktop shell, tray, auto-update
│   ├── ui/              control panel; ui/live/ is the public friends page
│   └── test/            vitest
├── cfg/                 server configs copied into the CS2 server (server.cfg, presets, Inventory Simulator)
├── scripts/             manual alternative to the app (Windows .bat)
├── AI/                  project context and plan (for contributors and AI assistants)
├── docs/                project website (GitHub Pages) and screenshots in docs/images/
├── manifest.json        pinned plugin versions the app installs
└── .env.example         RCON password / Steam token for the scripts and dev mode
```

## Scripts (without the app)

Run from a Command Prompt **as Administrator**, after `copy .env.example .env` and setting `RCON_PASSWORD`
(and `STEAM_ACCOUNT_TOKEN` for internet mode):

| Script | What it does |
|---|---|
| `scripts\setup-server.bat` | Updates the CS2 server (SteamCMD) and installs MetaMod, CounterStrikeSharp and Inventory Simulator. `--skip-cs2-update` reinstalls plugins only. |
| `scripts\start-competitive.bat [map] [sv_lan]` | Starts a competitive server. `sv_lan`: `1` LAN (default), `0` internet. |
| `scripts\start-deathmatch-bots.bat [map] [sv_lan]` | Starts deathmatch with bots. |

## Troubleshooting (scripts)

<details>
<summary><b>RCON fails</b></summary>

Do not put `rcon_password` in `cfg/server.cfg`: it overrides the launch password. Start the server and wait for the
map to load before sending commands.
</details>

<details>
<summary><b>Internet mode still behaves like LAN</b></summary>

There must be **no** `sv_lan` line in `cfg/server.cfg`; the launch argument controls it.
</details>

<details>
<summary><b>Server crashes when someone types <code>!ws</code></b></summary>

Reinstall the plugins (Doctor or `scripts\setup-server.bat --skip-cs2-update`). The repo ships stability-first
Inventory Simulator settings in `cfg/InventorySimulator/config.cfg`.
</details>

## Security

- Secrets live in `.env` (scripts) or the app settings (Steam token encrypted with Windows DPAPI). Never commit them.
- The friends page exposes no RCON, settings or SteamIDs and cannot control the server. The map veto and the knife
  round choice are made only in the app, which answers only on the host PC. Event mode delays public match data.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/pcanabarro/cs2-lan-server-with-skins/issues). If the
app saved your LAN party, a ⭐ helps other people find it.

## Credits

Made by **[pcanabarro](https://github.com/pcanabarro)**.

Built on [MetaMod:Source](https://www.sourcemm.net/), [CounterStrikeSharp](https://github.com/roflmuffin/CounterStrikeSharp)
and [CS2 Inventory Simulator](https://github.com/ianlucas/cs2-inventory-simulator-plugin). Thanks to their authors.

Released under the [MIT License](LICENSE). Not affiliated with Valve. Counter-Strike is a trademark of Valve Corporation.
