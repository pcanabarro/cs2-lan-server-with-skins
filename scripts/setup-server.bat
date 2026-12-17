@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM Usage:
REM   scripts\setup-server.bat                    Update CS2 server + reinstall plugins
REM   scripts\setup-server.bat --skip-cs2-update  Only reinstall plugins (no steamcmd)

set "SKIP_CS2_UPDATE=0"
for %%A in (%*) do (
  if /I "%%~A"=="--skip-cs2-update" set "SKIP_CS2_UPDATE=1"
)

if /I not "%~1"=="--inner" (
  set "REPAIR_LOG=%~dp0setup-server.log"
  echo ===== setup-server.bat started %date% %time% ===== > "!REPAIR_LOG!"
  echo Running... this can take several minutes when CS2 needs an update.
  echo Progress is being written to "!REPAIR_LOG!"
  cmd /c ""%~f0" --inner !SKIP_CS2_UPDATE! >> "!REPAIR_LOG!" 2>&1"
  set "WRAP_EXIT=!ERRORLEVEL!"
  echo.
  echo Skins repair wrapper finished with exit code: !WRAP_EXIT!
  echo Log file: "!REPAIR_LOG!"
  echo.
  echo Last log lines:
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Content -Path '!REPAIR_LOG!' -Tail 40"
  echo.
  pause
  exit /b !WRAP_EXIT!
)

set "SKIP_CS2_UPDATE=%~2"
if not defined SKIP_CS2_UPDATE set "SKIP_CS2_UPDATE=0"

setlocal DisableDelayedExpansion

set "SERVER_DIR=C:\cs2server"
set "TOOLS_DIR=%SERVER_DIR%\tools"
set "TEMP_DIR=%TOOLS_DIR%\tmp"
set "STEAMCMD_DIR=%TOOLS_DIR%\steamcmd"
set "STEAMCMD_EXE=%STEAMCMD_DIR%\steamcmd.exe"
set "STEAMCMD_ZIP=%TEMP_DIR%\steamcmd.zip"
set "STEAMCMD_URL=https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip"
set "CSGO_DIR=%SERVER_DIR%\game\csgo"
set "GAMEINFO_FILE=%CSGO_DIR%\gameinfo.gi"
for %%I in ("%~dp0..") do set "REPO_DIR=%%~fI\"

set "METAMOD_ZIP=%TEMP_DIR%\metamod.zip"
set "CSS_ZIP=%TEMP_DIR%\counterstrikesharp.zip"
set "INVENTORYSIM_ZIP=%TEMP_DIR%\inventorysimulator.zip"

set "FAILED_STEP=not-set"

REM ==== PLUGIN VERSIONS (update these when CS2 gets a new patch) ====
REM Verified on 2026-12-01 against GitHub releases.
set "METAMOD_VERSION=2.0.0-git1494"
set "COUNTERSTRIKESHARP_VERSION=1.0.381"
set "INVENTORYSIM_VERSION=3.8.3"
REM ==================================================================

set "METAMOD_URL=https://mms.alliedmods.net/mmsdrop/2.0/mmsource-%METAMOD_VERSION%-windows.zip"
set "COUNTERSTRIKESHARP_URL=https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v%COUNTERSTRIKESHARP_VERSION%/counterstrikesharp-with-runtime-windows-%COUNTERSTRIKESHARP_VERSION%.zip"
set "INVENTORYSIM_URL=https://github.com/ianlucas/cs2-css-inventory-simulator/releases/download/%INVENTORYSIM_VERSION%/InventorySimulator-v%INVENTORYSIM_VERSION%.zip"

echo [1/9] Preparing folders...
set "FAILED_STEP=1/9 prepare folders"
if not exist "%SERVER_DIR%" (
  echo ERROR: "%SERVER_DIR%" was not found.
  echo Install the CS2 dedicated server first, then run this repair.
  goto :error
)
if not exist "%TOOLS_DIR%" mkdir "%TOOLS_DIR%" || goto :error
if not exist "%TEMP_DIR%" mkdir "%TEMP_DIR%" || goto :error

where powershell >nul 2>&1
if errorlevel 1 (
  echo ERROR: PowerShell was not found. This script requires Windows PowerShell.
  goto :error
)

echo [2/9] Stopping running CS2 dedicated server (if any)...
set "FAILED_STEP=2/9 stop dedicated server"
set "CS2_TARGET_EXE=%SERVER_DIR%\game\bin\win64\cs2.exe"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop'; $target=[IO.Path]::GetFullPath($env:CS2_TARGET_EXE); $rows=@(Get-CimInstance Win32_Process -Filter 'Name=''cs2.exe'''); foreach($p in $rows){ if(-not $p.CommandLine){ throw 'Cannot inspect CS2 identity; refusing setup.' }; if($p.CommandLine -notmatch '(^|\s)-dedicated(\s|$)'){ continue }; if(-not $p.ExecutablePath){ throw 'Cannot inspect dedicated executable; refusing setup.' }; if([IO.Path]::GetFullPath($p.ExecutablePath) -ne $target){ continue }; $port=27015; if($p.CommandLine -match '(?i)(?:^|\s)-port\s+(\d+)(?:\s|$)'){ $port=[int]$matches[1] }; if($port -ne 27015){ continue }; Write-Host ('Stopping this instance PID ' + $p.ProcessId); Stop-Process -Id $p.ProcessId -Force }" || goto :error

if "%SKIP_CS2_UPDATE%"=="1" (
  echo [3/9] Skipping CS2 server update ^(--skip-cs2-update^).
  goto :after_cs2_update
)

echo [3/9] Updating CS2 dedicated server via steamcmd ^(app 730^)...
set "FAILED_STEP=3/9 update CS2 server with steamcmd"
if not exist "%STEAMCMD_EXE%" (
  echo steamcmd not found. Downloading to "%STEAMCMD_DIR%"...
  if not exist "%STEAMCMD_DIR%" mkdir "%STEAMCMD_DIR%" || goto :error
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri '%STEAMCMD_URL%' -OutFile '%STEAMCMD_ZIP%'" || goto :error
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%STEAMCMD_ZIP%' -DestinationPath '%STEAMCMD_DIR%' -Force" || goto :error
)

REM steamcmd sometimes fails on first run while it self-updates; retry a few times.
set "STEAMCMD_TRY=0"
:steamcmd_retry
set /a STEAMCMD_TRY+=1
echo steamcmd attempt %STEAMCMD_TRY% of 3...
set "STEAMCMD_OUT=%TEMP_DIR%\steamcmd_output.txt"
"%STEAMCMD_EXE%" +force_install_dir "%SERVER_DIR%" +login anonymous +app_update 730 validate +quit > "%STEAMCMD_OUT%" 2>&1
set "STEAMCMD_EXIT=%ERRORLEVEL%"
type "%STEAMCMD_OUT%"
echo steamcmd exit code: %STEAMCMD_EXIT%
findstr /C:"Success! App '730'" "%STEAMCMD_OUT%" >nul
if not errorlevel 1 goto :steamcmd_ok
if %STEAMCMD_TRY% LSS 3 goto :steamcmd_retry
echo ERROR: steamcmd failed 3 times. Check your internet connection and disk space.
goto :error
:steamcmd_ok
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$inf='%CSGO_DIR%\steam.inf'; if(Test-Path $inf){ Get-Content $inf | Select-String -Pattern '^(PatchVersion|VersionDate)=' | ForEach-Object { Write-Host ('CS2 server ' + $_.Line) } }"

:after_cs2_update
if not exist "%CSGO_DIR%" (
  echo ERROR: "%CSGO_DIR%" was not found.
  echo Install the CS2 dedicated server first, then run this repair.
  goto :error
)

echo [4/9] Downloading MetaMod %METAMOD_VERSION%, CounterStrikeSharp %COUNTERSTRIKESHARP_VERSION%, and Inventory Simulator %INVENTORYSIM_VERSION%...
set "FAILED_STEP=4/9 download plugin packages"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri '%METAMOD_URL%' -OutFile '%METAMOD_ZIP%'" || goto :error
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri '%COUNTERSTRIKESHARP_URL%' -OutFile '%CSS_ZIP%'" || goto :error
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri '%INVENTORYSIM_URL%' -OutFile '%INVENTORYSIM_ZIP%'" || goto :error

echo [5/9] Installing MetaMod + CounterStrikeSharp...
set "FAILED_STEP=5/9 install MetaMod and CounterStrikeSharp"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%METAMOD_ZIP%' -DestinationPath '%CSGO_DIR%' -Force" || goto :error
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%CSS_ZIP%' -DestinationPath '%CSGO_DIR%' -Force" || goto :error

echo [6/9] Ensuring MetaMod is enabled in gameinfo.gi...
REM CS2 updates (and steamcmd validate) overwrite gameinfo.gi, so this must run after every update.
set "FAILED_STEP=6/9 patch gameinfo.gi"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$p='%GAMEINFO_FILE%';" ^
  "if(!(Test-Path $p)){ throw 'gameinfo.gi not found after server install.' }" ^
  "$c=Get-Content -Raw $p;" ^
  "if($c -notmatch '(?im)^\s*Game\s+csgo/addons/metamod\s*$'){" ^
  "  $updated=$c -replace '(?m)(Game_LowViolence\s+csgo_lv\s*//.*\r?\n)', \"`$1`t`t`tGame`tcsgo/addons/metamod`r`n\";" ^
  "  if($updated -eq $c){ throw 'Failed to inject MetaMod search path into gameinfo.gi.' }" ^
  "  $utf8NoBom=New-Object System.Text.UTF8Encoding($false);" ^
  "  [System.IO.File]::WriteAllText($p,$updated,$utf8NoBom);" ^
  "  Write-Host 'gameinfo.gi patched.';" ^
  "} else { Write-Host 'gameinfo.gi already contains MetaMod.' }" || goto :error

echo [7/9] Installing Inventory Simulator skins plugin...
set "FAILED_STEP=7/9 install Inventory Simulator"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%INVENTORYSIM_ZIP%' -DestinationPath '%CSGO_DIR%' -Force" || goto :error

echo [8/9] Disabling legacy plugins + configuring CounterStrikeSharp and cfg templates...
set "FAILED_STEP=8/9 configure plugins and cfg templates"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$plugins='%CSGO_DIR%\addons\counterstrikesharp\plugins';" ^
  "$legacy=@('MatchZy','MenuManagerCore','PlayerSettings','WeaponPaints');" ^
  "foreach($name in $legacy){" ^
  "  $src=Join-Path $plugins $name;" ^
  "  $dst=Join-Path $plugins ($name + '.disabled');" ^
  "  if((Test-Path $src) -and -not (Test-Path $dst)){ Move-Item -Force $src $dst }" ^
  "}" || goto :error

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$corePath='%CSGO_DIR%\addons\counterstrikesharp\configs\core.json';" ^
  "if(Test-Path $corePath){" ^
  "  $json=Get-Content -Raw $corePath | ConvertFrom-Json;" ^
  "  $json | Add-Member -NotePropertyName FollowCS2ServerGuidelines -NotePropertyValue $false -Force;" ^
  "  $utf8NoBom=New-Object System.Text.UTF8Encoding($false);" ^
  "  [System.IO.File]::WriteAllText($corePath, ($json | ConvertTo-Json -Depth 20), $utf8NoBom);" ^
  "} else {" ^
  "  Write-Host 'WARNING: core.json was not found. Start the server once and rerun this repair if Inventory Simulator does not load.';" ^
  "}" || goto :error

if not exist "%CSGO_DIR%\cfg" mkdir "%CSGO_DIR%\cfg" || goto :error
xcopy "%REPO_DIR%cfg\*" "%CSGO_DIR%\cfg\" /E /I /Y >nul
if errorlevel 1 goto :error

echo [9/9] Repair complete.
echo.
echo Installed:
echo - MetaMod:Source %METAMOD_VERSION%
echo - CounterStrikeSharp v%COUNTERSTRIKESHARP_VERSION%
echo - Inventory Simulator v%INVENTORYSIM_VERSION%
echo.
echo Disabled legacy crash-prone plugins:
echo - MatchZy
echo - MenuManagerCore
echo - PlayerSettings
echo - WeaponPaints
echo.
echo Next steps:
echo 1) Start the server from the PixelLan Host app (or scripts\start-competitive.bat)
echo 2) Join the server in CS2
echo 3) Type "meta list" and "css_plugins list" in the server console to confirm plugins loaded
echo 4) Use !ws in chat to refresh skins
goto :eof

:error
echo.
echo Skins repair failed at step: %FAILED_STEP%
echo Fix the error above and run again.
exit /b 1
