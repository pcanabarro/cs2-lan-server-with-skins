<div align="center">

<img src="docs/images/logo.png" alt="PixelLan logo: an orange crosshair" width="120">

# PixelLan

### Free one-click CS2 dedicated server for LAN parties and friends, with skins, map veto, knife round, live scoreboard and stats

**Host a Counter-Strike 2 server on your Windows or Linux PC in a few clicks.** No console commands, no config files, no
SteamCMD by hand: the app installs the CS2 dedicated server, MetaMod, CounterStrikeSharp and PixelSkins
(skins with `!ws`), helps you update them after a CS2 patch, and gives your friends a web page to join, follow the
scoreboard and the live radar on a TV, and see the stats.

[![Download](https://img.shields.io/github/v/release/pcanabarro/cs2-lan-server-with-skins?label=download&color=ff803b&style=for-the-badge)](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-5b9bd5?style=for-the-badge&logo=windows)
![Linux](https://img.shields.io/badge/Linux-x64-c98a3d?style=for-the-badge&logo=linux&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-e0a84a?style=for-the-badge)](LICENSE)

[**Download for Windows or Linux**](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest) · [Website](https://pcanabarro.com/) · [Tour of the app](#pixellan-host-the-control-panel) · [How to host](#how-to-host-a-cs2-server-for-your-friends) · [FAQ](#faq) · [Em português](#em-português)

<img src="docs/images/friends-scoreboard.png" alt="PixelLan Server, the public page: join button, BO3 series, live CS2 score on Inferno, live radar and player stats" width="900">

</div>

---

PixelLan has two parts:

| | Who uses it | Where |
|---|---|---|
| **PixelLan Host** | You, the host: start the server, run the match and the veto, fix problems. | The desktop app, or `http://<your-pc>.local/config` from another PC (with the admin password you set in Settings). |
| **PixelLan Server** | Everyone else: join, follow the match, see the stats. | `http://<your-pc>.local/` on any phone, PC or TV on your network. Nothing to install. |

> **Used it before 1.2.0?** PixelLan is the new name of **CS2 LAN Host**. Your settings, matches and stats are kept.

## Contents

- **PixelLan Host:** [Home](#home) · [Live match](#live-match) ([Overview](#overview), [Controls](#controls), [Rounds](#rounds), [Series](#series), [Knife round](#knife-round)) · [Public page](#public-page) · [Veto](#veto) · [Matches](#matches) · [Health & updates](#health--updates) · [Settings](#settings)
- **PixelLan Server:** [Scoreboard](#scoreboard) · [Live radar](#live-radar) · [Stats](#stats) · [Veto](#veto-public-page) · [On a phone](#on-a-phone) · [Joining with a password](#joining-with-a-password)
- [PixelSkins](#pixelskins-the-skins-site) · [How to host](#how-to-host-a-cs2-server-for-your-friends) · [Linux](#linux) · [FAQ](#faq) · [Security](#security)

# PixelLan Host: the control panel

## Home

Pick the **map**, the **game mode** (Competitive 5v5, Wingman 2v2, Casual or Deathmatch with bots) and the **network**
(LAN only or internet), then press **Start server**. In a series, the next map is already selected.

<p align="center"><img src="docs/images/app-home.png" alt="PixelLan Host, Home tab: map, game mode, network and the Start server button" width="90%"></p>

While the server runs, Home shows the map, the players with their ping, the address to share and the **Stop** button.
**Friends can't join?** walks through the usual causes.

<p align="center"><img src="docs/images/app-home-live.png" alt="PixelLan Host, Home tab with a match live: ten players with ping, public page address and Stop button" width="90%"></p>

## Live match

This tab appears when the server is on, with the name of the map. The top always shows the score, the round and the
buttons that fit the moment (end warmup, pause, resume, restart), then the current mode, the round history and the
series. Below that there are four tabs.

### Overview

Both teams with kills, deaths, assists, ADR, headshot % and rating. Dead players are dimmed.

<p align="center"><img src="docs/images/app-live-match.png" alt="Live match, Overview: Inferno 9 to 7, pause, resume and restart, round history and both teams" width="90%"></p>

### Controls

Server commands without typing. **Presets** set up a LAN match, nades practice, a warmup deathmatch or a knife round.
Below them are **on/off switches** that show what is on right now: overtime, friendly fire, buy anywhere, infinite ammo,
nade preview, frozen bots and more. Anything else goes in the **console**. If practice settings or cheats are still on
during a match, a notice says so.

<p align="center"><img src="docs/images/app-controls.png" alt="Live match, Controls: presets, warmup, bots, match rules, buying and training switches, and the console" width="90%"></p>

### Rounds

Every round is saved. **Restore** goes back to the start of any round, with its score and money, after a crash or a
mistake. If the app itself closes during a match, open it again and it carries on with the same match.

<p align="center"><img src="docs/images/app-restore-round.png" alt="Live match, Rounds: a Restore button for each round with its score and time" width="90%"></p>

### Series

The maps of the BO1, BO3, BO5, BO7 or Selected series. Results are recorded by themselves and the next map loads after each game over. You can
also fix a result or load a map by hand.

<p align="center"><img src="docs/images/app-series.png" alt="Live match, Series: BO3 with the result of Mirage, Inferno being played and Dust II next" width="90%"></p>

### Knife round

A knives-only round to decide sides. The server pauses when it ends: say which team won and whether they **stay or
switch**, and the match starts.

<p align="center"><img src="docs/images/app-knife-round.png" alt="Knife round over: choose which team won and whether it stays or switches sides" width="90%"></p>

## Public page

A preview of what your friends see. **Share** opens the link, a QR code for phones and an invite message ready for your
group chat (in internet mode, it includes the server password). **Show health & money** and **Show live radar** choose
what the page gives away; both are off by default.

<p align="center"><img src="docs/images/app-public-page.png" alt="Public page tab with the Share drawer: link, QR code, invite message and WhatsApp button" width="90%"></p>

## Veto

Choose the two teams, the map pool and BO1, BO3, BO5 or BO7, then click the maps as the teams **ban, pick and choose sides**,
or let the app draw them at random. **Selected** plays every map you choose, whatever the score: in the order you clicked
them, in a random order or with picks. Everyone follows it live on the public page. When it ends, the series is ready.

<p align="center"><img src="docs/images/app-veto.png" alt="Map veto BO3 in PixelLan Host: banned, picked and available maps, the series and the veto log" width="90%"></p>

## Matches

Every match played on your server, with its score, players and demo. Filter by player, map or date, download the demo, or
restore a round of an older match.

<p align="center"><img src="docs/images/app-matches.png" alt="Matches tab: match history with filters, players, demo download and restore points" width="90%"></p>

## Health & updates

Checks the CS2 version, the plugins, `gameinfo.gi`, disk space, the port and, on Windows, FACEIT and the firewall.
**Fix everything** repairs what it can. **Setup / Update** installs or updates the CS2 server and the plugins: run it
after a CS2 patch. It installs the plugin versions verified to work; **New plugin releases** tells you when an author
published something newer.

<p align="center"><img src="docs/images/app-health.png" alt="Health and updates tab: versions of CS2 and the plugins, a list of checks and the Setup / Update button" width="90%"></p>

## Settings

Server name, remote admin password, server folder, **skins** and **plugins** on or off, event mode (delays the public
scoreboard), the **server password** and Steam token for internet mode, and the language (English or Brazilian
Portuguese).

<p align="center"><img src="docs/images/app-settings.png" alt="Settings tab: server name, passwords, server folder, skins, plugins, event mode, internet mode and language" width="90%"></p>

# PixelLan Server: the public page

Read-only: it cannot control the server.

## Scoreboard

The image at the top of this page. A **Join server** button that opens CS2, the `connect` command to copy, the series,
the live score, the [radar](#live-radar), who is alive, the round history, player stats and the kill feed. Made to stay open on a TV: health and
money are hidden by default, so nobody gets an advantage from looking at it.

The live **Rating** is a local estimate inspired by HLTV Rating 3.0, not an official HLTV number. The Stats tab shows
it next to the HLTV 1.0 formula, so the two can differ. Matches played before version 1.3.0 only have the 1.0.

## Live radar

Players and where they look, the C4, grenades in the air, smokes, fire, explosions and who is flashed, on the map of the
match. Each viewer can resize or collapse it.

It is **off by default**, because it shows both teams: turn on **Show live radar** in the **Public page** tab. For serious
matches, use event mode (it delays the page) or leave the radar off.

<p align="center"><img src="docs/images/friends-radar.png" alt="Live radar on Inferno: both teams, the C4 carrier, a smoke, a molotov and a flashed player" width="90%"></p>

## Matches

The matches you made public, with their rounds, players and **demo** to download. Every match is **private by default**:
turn on **Public** on a match in the **Matches** tab of PixelLan Host to show it here and count it in Stats.

## Stats

Leaderboard with win rate, K/D, ADR, headshot %, entry kills, clutches, aces and both ratings (1.0 and 3.0), plus records, maps and weapons
across the public matches. Click a player for details. **Filter** by period (today, 7 days, 30 days or your own dates) and by
matches (the last 1, 5 or 10, or the ones you choose).

<p align="center"><img src="docs/images/friends-stats.png" alt="Stats tab: filters by period and matches, leaderboard, records, maps and weapons" width="90%"></p>

<h2 id="veto-public-page">Veto (public page)</h2>

The bans and picks as the host makes them, with the series and the log.

<p align="center"><img src="docs/images/friends-veto.png" alt="Map veto followed live on the PixelLan Server public page" width="90%"></p>

## On an old TV

Smart TVs with an old browser get a simpler scoreboard that fits the screen. It opens by itself; the address is
`http://<your-pc>.local/live-assets/tv.html`.

## On a phone

The same page, sized for the phone: scan the QR code, then press **Join** or follow the match.

<p align="center"><img src="docs/images/friends-phone.png" alt="PixelLan Server on a phone: join button, series, live score and player stats" width="300"></p>

## Joining with a password

In internet mode with a server password, each friend types it once. The **Join** button and the `connect` command then
include it.

<p align="center"><img src="docs/images/friends-password.png" alt="Public page with the server password typed in: the Join button and the connect command include it" width="90%"></p>

# PixelSkins: the skins site

Sign in with Steam at [skin.pcanabarro.com](https://skin.pcanabarro.com), equip knives, gloves and skins, and type `!ws` in
game. You can also copy skins from other players. The app installs the server plugin by itself, and the skins show only on
your server. Code and self-hosting: [pcanabarro/pixelskins](https://github.com/pcanabarro/pixelskins).

<p align="center"><img src="docs/images/pixelskins.png" alt="PixelSkins inventory: weapon categories, other players to copy skins from, and the equipped knife, gloves and skins" width="90%"></p>

## What else it does

- **Maps:** Mirage, Inferno, Dust II, Nuke, Ancient, Anubis, Train, Overpass, Vertigo, Cobblestone, Cache and any other
  installed map.
- **Match length:** read from the server (`mp_maxrounds`), so MR12, MR8 or a quick MR2 all show correctly.
- **Terminal control on Linux**, also over SSH: the [`cs2lan`](#linux) command.
- **App updates** come from GitHub Releases (Windows installer and Linux AppImage).

## How to host a CS2 server for your friends

1. **Download** `PixelLan-Host-Setup-<version>.exe` from [Releases](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest)
   and install it. The installer is not signed: on the SmartScreen prompt click **More info → Run anyway**.
2. **Follow the wizard.** It downloads the CS2 dedicated server (about 70 GB, once; keep 80 GB free) to `C:\cs2server` and installs the
   plugins.
3. Click **Start server**. Friends on the same network open `http://<your-pc>.local/` and press **Join**, or paste
   `connect <your-ip>` in the CS2 console.
4. Optional: run a **map veto** in the Veto tab, and a **knife round** from Live match.

**Playing over the internet:** choose **Internet** mode, add a Steam game server login token (GSLT,
[steamcommunity.com/dev/managegameservers](https://steamcommunity.com/dev/managegameservers), App ID 730) and
forward port `27015` TCP+UDP on your router. Set a **server password** in Settings, or anyone can join.

### Linux

Linux (x64) is supported with the **native Linux CS2 dedicated server**, no Wine. Download
`PixelLan-Host-<version>-x86_64.AppImage` (auto-updates) or `PixelLan-Host-<version>-amd64.deb` from
[Releases](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest); the server goes to `~/cs2server`.
On Debian/Ubuntu, SteamCMD needs `lib32gcc-s1` (the Doctor offers to install it).

You can control it from the desktop app, from the panel in a browser, or from a terminal, including over SSH,
with the `cs2lan` command:

```bash
git clone --recurse-submodules https://github.com/pcanabarro/cs2-lan-server-with-skins && cd cs2-lan-server-with-skins
scripts/linux/cs2lan install   # builds the app, adds a systemd user service and ~/.local/bin/cs2lan
cs2lan up de_mirage            # starts the app and the server, waits until players can join
cs2lan status                  # also: setup, doctor, config set, live, rcon, console, down... (cs2lan help)
```
Optional: `sudo bash scripts/linux/setup-lan-name.sh` lets the public page use port 80 and lets friends reach this PC
as `lan` (`http://lan/`, `connect lan`). Details: [app/README.md](app/README.md#linux).

## FAQ

<details>
<summary><b>Is it free?</b></summary>

Yes. PixelLan is open source under the MIT license. The CS2 dedicated server is free from Steam.
</details>

<details>
<summary><b>Do my friends need to install anything?</b></summary>

No. They play with their normal CS2 and open the public page in a browser to join and follow the match.
</details>

<details>
<summary><b>Are the skins real? Do they change my Steam inventory?</b></summary>

No. PixelSkins shows the skins only on your server; nothing changes in anyone's Steam inventory. Valve's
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
The public page follows the host's language, and each visitor can switch EN/PT in its footer.
</details>

<details>
<summary><b>Can I run competitive matches with a short format, overtime, BO3 series?</b></summary>

Yes. Change `mp_maxrounds` in the console and the scoreboards follow it. Series (BO1/BO3/BO5/BO7) come from the map veto,
with automatic results and the next map loaded after each game over. Overtime (MR3) is on by default in `server.cfg`,
and match rules changed in the console (rounds, overtime, freeze time...) carry over to the next map of the series.
</details>

## Em português

[Site completo em português](https://pcanabarro.com/pt-br/) · o PixelLan é o novo nome do CS2 LAN Host.

**Servidor de CS2 para LAN e amigos, com skins, em um clique.** O PixelLan é um app gratuito para Windows e Linux que cria
e mantém um **servidor dedicado de Counter-Strike 2** no seu PC: instala o servidor, o MetaMod, o CounterStrikeSharp e o
PixelSkins (**skins com `!ws`**), atualiza tudo depois de cada patch do CS2 e corrige os problemas comuns
(FACEIT, firewall, `gameinfo.gi`).

- **Como criar um servidor de CS2 com skins:** baixe o instalador em [Releases](https://github.com/pcanabarro/cs2-lan-server-with-skins/releases/latest),
  siga o assistente e clique em **Start server** (**Ligar servidor** em português).
- **Linux (x64):** baixe o `.AppImage` ou o `.deb` em Releases; usa o servidor dedicado nativo do CS2 para Linux (sem Wine).
  Controle pelo app, pelo painel no navegador ou pelo terminal (também por SSH) com o comando `cs2lan`.
- **Jogar CS2 com amigos na LAN ou pela internet:** os amigos abrem `http://<seu-pc>.local/` no celular e clicam em **Join**.
- **Interface em português (pt-BR):** escolha em Configurações → App → Idioma; a página pública também tem EN/PT no rodapé.
- **Veto de mapas (MD1, MD3, MD5, MD7)**, **round faca** com escolha de lado, **placar e radar ao vivo para a TV**, **estatísticas**
  (ADR, HS%, rating HLTV, clutches, com filtros por período e partidas) e **histórico de partidas** com demos e restauração de rounds.

## Repository layout

```
.
├── app/                 PixelLan Host (Electron + Express, TypeScript)
│   ├── src/core/        server logic: setup, doctor, RCON, matches, stats, veto, knife round, live log parser
│   ├── src/server/      control panel API (127.0.0.1:3000) and public page (port 80)
│   ├── src/electron/    desktop shell, tray, auto-update
│   ├── ui/              control panel; ui/live/ is the public page
│   └── test/            vitest
├── cfg/                 server configs copied into the CS2 server (server.cfg, presets, PixelSkins)
├── plugin/              our CounterStrikeSharp plugin: PixelLanRadar (live radar)
├── pixelskins/          skins site and plugin, a submodule: github.com/pcanabarro/pixelskins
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
| `scripts\setup-server.bat` | Updates the CS2 server (SteamCMD) and installs MetaMod, CounterStrikeSharp and PixelSkins. `--skip-cs2-update` reinstalls plugins only. |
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
PixelSkins settings in `cfg/PixelSkins/config.cfg`.
</details>

## Security

- Secrets live in `.env` (scripts) or the app settings (Steam token encrypted with Windows DPAPI). Never commit them.
- The public page exposes no RCON, settings or SteamIDs and cannot control the server. Event mode delays public match
  data.
- The control panel also opens from other PCs on your network at `/config`, behind the **remote admin password**. It is
  off until you set one in Settings (8 characters or more), or with `cs2lan config set admin-password`.

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/pcanabarro/cs2-lan-server-with-skins/issues). If the
app saved your LAN party, a ⭐ helps other people find it.

## Credits

Made by **[pcanabarro](https://github.com/pcanabarro)**.

Built on [MetaMod:Source](https://www.sourcemm.net/), [CounterStrikeSharp](https://github.com/roflmuffin/CounterStrikeSharp)
and CS2 Inventory Simulator by Ian Lucas ([site](https://github.com/ianlucas/cs2-inventory-simulator),
[plugin](https://github.com/ianlucas/cs2-css-inventory-simulator)), which PixelSkins is based on. Thanks to their authors.

Released under the [MIT License](LICENSE). Not affiliated with Valve. Counter-Strike is a trademark of Valve Corporation.
