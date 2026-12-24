# PixelLan Host (app)

Until 1.1.3 the app was called **CS2 LAN Host**. The settings folder, the app id, the Windows executable, the firewall
rules, the `.deb` package (`cs2-lan-host`) and the systemd service keep the old name so updates work in place.

Electron app that replaces the `.bat` scripts (`../scripts/`): installs/updates the CS2 server, installs plugins,
starts/stops the server and controls it via RCON. Plan: `../AI/PLAN-lan-host-app.md`.

On Windows, run these from a Windows terminal (PowerShell/cmd), not WSL (npm from WSL breaks the win32 binaries).
On Linux they run natively (see **Linux** below).

```powershell
cd app
npm install
npm test          # unit tests (core)
npm start         # build + open the desktop app (http://localhost:3000 inside the window)
npm run serve     # same panel without Electron, in the browser
npm run dist      # build the installer into app/release/ (no publish)
npm run icon      # regenerate build/icon.ico and assets/icon.ico
```

- Settings: `%APPDATA%\CS2 LAN Host\settings.json` (Steam token encrypted with Windows DPAPI;
  Linux: `~/.config/CS2 LAN Host/settings.json`, keyring).
  In dev, the RCON password and token are imported from the repo's `.env`.
- Plugin versions: `../manifest.json` (fetched from GitHub `master` first, bundled copy as fallback).
- Port: set `CS2_LAN_HOST_PORT` (app) or `PORT` (serve) if 3000 is busy.

## Linux

The app also runs on Linux (x64) with the **native Linux CS2 dedicated server** (`game/bin/linuxsteamrt64/cs2`),
not Wine. `src/core/paths.ts` picks the layout by OS (`HOST_PLATFORM`); default server folder `~/cs2server`.

Control it from the panel (Electron app, or a browser with `npm run serve` on headless machines) or from a terminal
with **`cs2lan`** (`src/cli/`, see below).

```bash
cd app
npm ci
npm test
npm run build-linux  # same as dist:linux: release/PixelLan-Host-<version>-x86_64.AppImage and -amd64.deb
npm run serve        # headless panel (servers without a desktop); see scripts/linux/cs2-lan-host.service
```

- **steamcmd** (`steamcmd_linux.tar.gz`, `steamcmd.sh`) is 32-bit: it needs `lib32gcc-s1` (Debian/Ubuntu).
  The doctor checks it and its fix installs it through `pkexec` (password prompt).
- **Plugins:** MetaMod `-linux.tar.gz` and CounterStrikeSharp `-with-runtime-linux-` zip, verified against
  `sha256Linux` in `manifest.json`. `.tar.gz` is extracted
  with the system `tar` after the listing is checked (no links, no paths outside the folder).
- **Start:** the server is spawned detached (own session, survives the app quitting) with
  `LD_LIBRARY_PATH=game/bin/linuxsteamrt64`; its console goes to `<serverDir>/lan-host/cs2-console.log`
  (previous run: `.log.1`). `~/.steam/sdk64/steamclient.so` is copied from steamcmd before each start.
  The engine rebuilds its command line from argv without our quotes, so the hostname and the log URL go in a
  generated `cfg/lanhost_launch.cfg` (`+exec` right after `server.cfg`, no secrets) instead of argv.
- **Processes / ports:** `/proc` (comm `cs2` + `-dedicated`, exe and `-port` must match) and `ss`. Stop = SIGTERM, then
  SIGKILL after 10 s. FACEIT and Windows Firewall checks do not exist on Linux (open UDP 27015 in ufw/firewalld yourself
  if you use one). Port 80 needs root, so the friends' page lands on 3001 unless you run
  `sudo bash scripts/linux/setup-lan-name.sh` once: it lowers `ip_unprivileged_port_start` to 80 and makes Windows PCs
  find this PC by name (`lan.local` via avahi/mDNS, `lan` via LLMNR in systemd-resolved and NetBIOS via nmbd; smbd stays
  off), then opens the ports in ufw when it is active. Friends type `lan/` in the browser and `connect lan` in CS2.
- **CLI `cs2lan`** (`src/cli/cli.ts`, pure helpers in `src/cli/args.ts`): a client of the panel API on
  `127.0.0.1:3000` (`CS2_LAN_HOST_PORT`), so it works over SSH and with the GUI open. `scripts/linux/cs2lan` (builds
  on first run) is the entry point; `cs2lan install` writes `~/.config/systemd/user/cs2-lan-host.service` (absolute
  node path, `KillMode=process`) and links `~/.local/bin/cs2lan` (`--no-enable`: not on boot). Without the service,
  `cs2lan app start` runs `standalone.js` detached (pid/log in `~/.local/state/cs2-lan-host/`).
  Commands: `app start|stop|restart|status|logs|enable|disable`, `up`/`down`, `status`, `start [map] [--mode]
  [--lan|--internet]` (waits for setup and readiness), `stop`, `restart`, `setup [log]`, `doctor [fix id|all]`,
  `config [set k v...]` (secrets asked hidden), `live [--watch]`, `players`, `map`, `exec`, `warmup-end`, `pause`,
  `knife`, `matches`, `logs [-f]`, `rcon`, `console`. Full list: `cs2lan help`.
- Releases: `.github/workflows/release-app.yml` also publishes the AppImage/.deb (`latest-linux.yml`), so the AppImage
  auto-updates like the Windows app.

Doctor (`src/core/doctor.ts`): checks disk, FACEIT, CS2 install/version (Steam API), plugins vs manifest,
gameinfo.gi, rcon_password in cfgs, skins/guidelines, legacy plugins, port 27015, firewall and internet-mode risks.
"Check & Fix" applies the safe fixes and runs Setup when needed; admin fixes (FACEIT, firewall) show the UAC prompt.
Start runs the doctor first and updates CS2/plugins automatically before launching.

Friends page (`src/server/live.ts`, `ui/live/`): one read-only page for the LAN at `http://<pc>.local/` (port 80; embedded in the app's Public page tab with `?embed=1`, which hides the Join card;
3001 when 80 is taken; force one with `CS2_LAN_HOST_LIVE_PORT` / `LIVE_PORT`). It shows the server (online, map,
players) with a **Join** button (`steam://connect/<ip>:27015`, the IP the friend reached the page on) and a copyable
`connect` command, plus the live scoreboard. Opened by name (`http://lan/`), the command is `connect lan` (port left out
when it is 27015). The top bar has a **Skins** button (`https://skin.pcanabarro.com`) and a gear to `/config`: the control
panel on the same port. The host PC opens it directly; other PCs get a password page (`ui/live/login.html`, setting
`adminPassword`, empty by default = off, set in Settings) and then an HttpOnly/SameSite=Strict session cookie (12 h, in
memory; 10 wrong passwords per IP lock logins for 5 min).
**Server password** (`serverPassword`, Settings > Internet mode): `sv_password`, internet mode only, sent by RCON when changed
on a running server. The panel's invite includes it; the public page only knows that there is one (`passwordRequired`) and
has a field whose value goes into `steam://connect/<ip>/<password>` and `connect ...; password ...` (kept in the visitor's
browser). Letters, digits, `.`, `_` and `-` only, so it is safe in the launch line, console and link.
In internet mode the Join uses the **public IP** (`src/core/publicIp.ts`: ipify, AWS checkip, icanhazip; cached 10 min);
visitors on the host's network also see the LAN `connect`, since many routers have no NAT hairpin. The Public page tab (Share drawer)
shows the public `connect` command for the host to send to friends outside the house. The CS2 server POSTs its log to `http://127.0.0.1:<port>/log/<token>`.

The page has four public tabs (`#score`, `#matches`, `#stats`, `#veto`; scripts `common.js`, `live.js`, `join.js`, `stats.js`, `matches.js`, `veto.js`):
- **Scoreboard:** score, alive players per side, round history (24 slots, win reason icons), HP bars, +/-, ADR, HS%, rating
  (HLTV 1.0), money, kill feed with HS/wallbang/no-scope tags. Shows the veto's series when one finished.
- **Matches** (`GET /api/public-matches`): the matches the host made public with the *Public* switch in the panel's Matches page
  (`POST /api/matches/:id/public`, saved in `<serverDir>/lan-host/public-matches.json`). Matches are private by default. Only public
  ones count on this page: here (with their demo to download, once it is no longer being recorded) and everywhere in Stats.
- **Stats** (`src/core/stats.ts`, `GET /api/stats`): at every round end the app also writes
  `<serverDir>/lan-host/stats/<matchId>.json` from the log (headshots, damage, grenade damage, opening kills, 1K-5K,
  clutches, plants/defuses, kills per weapon, wallbangs/no-scopes/through smoke). The report merges these with the match
  archive (backup-only matches count K/D/A and MVPs): totals, sortable leaderboard with player details, records, maps
  (CT/T round split), weapons, match history. Names only: SteamIDs stay on disk. Deleting a match deletes its stats file.
- **Veto** (`src/core/veto.ts`): read-only here (`GET /api/veto`); the host runs it in the panel's **Veto** tab
  (`ui/veto.js`, `/api/host/veto*`) and bans/picks for both teams. One session persisted in `lan-host/veto.json`.
  Pool + BO1/BO3/BO5/BO7, ban & pick (two bans, picks, remaining bans, decider; the other team picks the side, or knife)
  or random draw. **Load on server** (panel) sets `mp_teamname_1/2` and runs `changelevel`.
- **Language** (`ui/live/i18n.js`, loaded by the friends' page and the panel): English is the source and the default;
  Brazilian Portuguese is a translation layer applied as texts reach the page (MutationObserver), keyed by the English
  text, with patterns for texts that have variable parts. User content (player/team names, commands, logs) is never
  translated, and the layer never re-translates its own output. Setting `language` (`en` | `pt-BR`); the friends' page
  follows it via `GET /api/lang` unless the visitor picked EN/PT in its footer. The Electron tray and dialogs follow it too.
- **Knife round** (`src/core/knife.ts`, panel Live match / Controls, `/api/live/knife/*`): saves the cvars it
  changes, runs one knives-only round, reads the winner from the log and pauses the server. The host enters the
  winners' choice in the panel only (in a series also which team won, so the app knows who starts CT; the series map
  gets that side). Then cvars are restored, `mp_swapteams` if they switch, team names set and `mp_restartgame 3`.
  The knife round's own match records are dropped from Matches/Stats. The public page only shows its status.

Matches (`src/core/matches.ts`): every 20 s (and before each start) the app copies new round backups
(`game/csgo/backup_roundNN.txt`, overwritten by CS2 on the next match) into `<serverDir>/lan-host/matches/<id>/`.
Round 0, another map or a 60 min gap starts a new match. CS2 writes these files only when launched with `-allow_round_backup_files` (the launcher passes it). Demos are paired by map and time. "Restore" copies the
backup to `game/csgo/lanhost_restore.txt` and runs `mp_backup_restore_load_file` (server must be on the same map).
Demo length comes from the demo's DEM_FileInfo block (written when the recording closes; missing = "CUT").
Under 3 min, or under 5 MB without a length, counts as a test demo and is hidden by default. "Mark as match" turns
such a demo into a match card (flags in `<serverDir>/lan-host/demo-flags.json`).
The app also saves every match from the server log (`saveLogMatch`, at each round end and game over) as a `source: "log"`
record: stats only, no restore points. It covers matches where CS2 writes no backups; a backup record of the same
match replaces it. The match being played shows on top with a LIVE tag.
Trash on each card: opens a confirm bar (delete match, or match + demo files). Deleted ids and their backup rounds go to
`<serverDir>/lan-host/deleted.json`, so neither the archiver nor the log recorder brings them back.
Panel in a browser: `http://localhost/config` or `http://<pc>/config`, on the friends-page port (opens Settings). Host PC only
(loopback or one of its own addresses): from other machines
`/config` is a 403 and the panel's `/api/*` a 404, because the panel holds the RCON password and the GSLT.

Release (auto-update for everyone who installed): bump `version` in `package.json`, commit, then
`git tag vX.Y.Z && git push origin vX.Y.Z`. `.github/workflows/release-app.yml` builds and publishes
the installer to GitHub Releases; installed apps download it and ask to restart.

Layout: `src/core` (pure logic, tested in `test/`), `src/server` (HTTP API), `src/electron` (window), `ui/` (front-end).

Current branch reliability/event changes and the required Windows verification checklist:
[`AI/QA-reliability-fixes.md`](../AI/QA-reliability-fixes.md). Event mode is configured in Settings;
public spectator data (scoreboard, stats, series results) is delayed.
Setup now verifies plugin hashes and keeps recoverable backups of plugins/configs, not Steam's game content.
