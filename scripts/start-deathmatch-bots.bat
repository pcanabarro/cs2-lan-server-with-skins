@echo off
setlocal EnableExtensions

set "SERVER_DIR=C:\cs2server"
set "CSGO_DIR=%SERVER_DIR%\game\csgo"
set "GAME_BIN=%SERVER_DIR%\game\bin\win64\cs2.exe"
set "GAMEINFO_FILE=%CSGO_DIR%\gameinfo.gi"

set "HOSTNAME=CS2 LAN - Friends Deathmatch Bots"
set "MAP=de_dust2"
set "MAXPLAYERS=12"
set "BOT_QUOTA=10"
set "PORT=27015"
set "TV_PORT=27020"
set "RCON_PASS=CHANGE_ME_RCON"
set "EXTRA_CFG_ARGS=+exec server.cfg"
set "ENV_FILE=%~dp0..\.env"
set "TOKEN_FILE=%~dp0..\steam_account_token.txt"
set "STEAM_ACCOUNT_TOKEN="

if not exist "%GAME_BIN%" (
  echo ERROR: Could not find "%GAME_BIN%"
  echo Run scripts\setup-server.bat (or Setup in the app) first.
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$match = Select-String -Path '%GAMEINFO_FILE%' -Pattern '^\s*Game\s+csgo/addons/metamod\s*$' -CaseSensitive:$false;" ^
  "if(-not $match){ exit 1 }"
if errorlevel 1 (
  echo ERROR: MetaMod is not enabled in "%GAMEINFO_FILE%".
  echo CounterStrikeSharp plugins will not load until gameinfo.gi includes: Game csgo/addons/metamod
  echo Re-run scripts\setup-server.bat or patch gameinfo.gi manually, then start the server again.
  pause
  exit /b 1
)

if exist "%ENV_FILE%" (
  for /f "usebackq tokens=1,* delims==" %%A in ("%ENV_FILE%") do (
    if /I "%%~A"=="RCON_PASSWORD" set "RCON_PASS=%%~B"
    if /I "%%~A"=="STEAM_ACCOUNT_TOKEN" set "STEAM_ACCOUNT_TOKEN=%%~B"
  )
)

if "%RCON_PASS%"=="CHANGE_ME_RCON" (
  echo WARNING: RCON_PASSWORD is still set to CHANGE_ME_RCON.
  echo Set RCON_PASSWORD in "%ENV_FILE%" before sharing this server.
)

if exist "%TOKEN_FILE%" (
  if not defined STEAM_ACCOUNT_TOKEN set /p STEAM_ACCOUNT_TOKEN=<"%TOKEN_FILE%"
)

if exist "%CSGO_DIR%\addons\counterstrikesharp\plugins\InventorySimulator" (
  set "EXTRA_CFG_ARGS=%EXTRA_CFG_ARGS% +exec InventorySimulator/config.cfg"
)

REM FACEIT Anti-Cheat blocks launching a second cs2.exe ("Access denied").
tasklist /FI "IMAGENAME eq FACEIT.exe" 2>nul | find /I "FACEIT.exe" >nul
if not errorlevel 1 goto :faceit_running
sc query FACEITService 2>nul | find /I "RUNNING" >nul
if not errorlevel 1 goto :faceit_running

pushd "%SERVER_DIR%"
if defined STEAM_ACCOUNT_TOKEN (
  echo Starting public server mode with Steam game server login token.
  start "CS2 LAN Server" "%GAME_BIN%" -dedicated -usercon -allow_round_backup_files -port %PORT% +ip 0.0.0.0 +tv_port %TV_PORT% +map %MAP% +hostname "%HOSTNAME%" +sv_setsteamaccount "%STEAM_ACCOUNT_TOKEN%" +game_type 1 +game_mode 2 +maxplayers %MAXPLAYERS% +bot_quota %BOT_QUOTA% +bot_quota_mode normal +bot_auto_vacate 1 +bot_join_team any +mp_humanteam any +mp_autoteambalance 1 +mp_limitteams 0 %EXTRA_CFG_ARGS% +rcon_password "%RCON_PASS%" +sv_lan 0
) else (
  echo WARNING: STEAM_ACCOUNT_TOKEN was not found in .env and no legacy token file was loaded.
  echo The server will log in anonymously and remote internet players will be rejected.
  echo To allow non-LAN players, set STEAM_ACCOUNT_TOKEN in "%ENV_FILE%".
  start "CS2 LAN Server" "%GAME_BIN%" -dedicated -usercon -allow_round_backup_files -port %PORT% +ip 0.0.0.0 +tv_port %TV_PORT% +map %MAP% +hostname "%HOSTNAME%" +game_type 1 +game_mode 2 +maxplayers %MAXPLAYERS% +bot_quota %BOT_QUOTA% +bot_quota_mode normal +bot_auto_vacate 1 +bot_join_team any +mp_humanteam any +mp_autoteambalance 1 +mp_limitteams 0 %EXTRA_CFG_ARGS% +rcon_password "%RCON_PASS%" +sv_lan 0
)
popd

echo Server start command sent.
echo Deathmatch defaults: map %MAP%, bot quota %BOT_QUOTA%, bots auto-vacate for human joins.
echo If needed, friends can join with: connect YOUR_LAN_IP:%PORT%
goto :eof

:faceit_running
echo ERROR: FACEIT Anti-Cheat is running and blocks the dedicated server ("Acesso negado").
echo Close FACEIT (tray icon ^> Exit) and stop the service as Administrator:
echo   sc stop FACEITService
echo If it still fails, reboot without starting FACEIT, then start the server again.
exit /b 2
