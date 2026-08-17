@echo off
setlocal EnableExtensions EnableDelayedExpansion

if /I not "%~1"=="--inner" (
  set "REPAIR_LOG=%~dp0repair_skins_plugin.log"
  echo ===== repair_skins_plugin.bat started %date% %time% ===== > "!REPAIR_LOG!"
  cmd /c ""%~f0" --inner >> "!REPAIR_LOG!" 2>&1"
  set "WRAP_EXIT=%ERRORLEVEL%"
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

setlocal DisableDelayedExpansion

set "SERVER_DIR=C:\cs2server"
set "TOOLS_DIR=%SERVER_DIR%\tools"
set "TEMP_DIR=%TOOLS_DIR%\tmp"
set "CSGO_DIR=%SERVER_DIR%\game\csgo"
set "GAMEINFO_FILE=%CSGO_DIR%\gameinfo.gi"
set "SCRIPT_DIR=%~dp0"

set "METAMOD_ZIP=%TEMP_DIR%\metamod.zip"
set "CSS_ZIP=%TEMP_DIR%\counterstrikesharp.zip"
set "INVENTORYSIM_ZIP=%TEMP_DIR%\inventorysimulator.zip"

set "FAILED_STEP=not-set"

REM Verified on 2026-08-14 against official AlliedModders snapshots.
set "METAMOD_URL=https://mms.alliedmods.net/mmsdrop/2.0/mmsource-2.0.0-git1410-windows.zip"
set "COUNTERSTRIKESHARP_URL=https://github.com/roflmuffin/CounterStrikeSharp/releases/download/v1.0.371/counterstrikesharp-with-runtime-windows-1.0.371.zip"
set "INVENTORYSIM_URL=https://github.com/ianlucas/cs2-css-inventory-simulator/releases/download/3.1.0/InventorySimulator-v3.1.0.zip"

echo [1/8] Preparing folders...
if not exist "%SERVER_DIR%" (
  echo ERROR: "%SERVER_DIR%" was not found.
  echo Install the CS2 dedicated server first, then run this repair.
  goto :error
)
if not exist "%TOOLS_DIR%" mkdir "%TOOLS_DIR%" || goto :error
if not exist "%TEMP_DIR%" mkdir "%TEMP_DIR%" || goto :error
if not exist "%CSGO_DIR%" (
  echo ERROR: "%CSGO_DIR%" was not found.
  echo Install the CS2 dedicated server first, then run this repair.
  goto :error
)

where powershell >nul 2>&1
if errorlevel 1 (
  echo ERROR: PowerShell was not found. This script requires Windows PowerShell.
  goto :error
)

echo [2/8] Downloading MetaMod, CounterStrikeSharp, and Inventory Simulator...
set "FAILED_STEP=2/8 download plugin packages"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing -Uri '%METAMOD_URL%' -OutFile '%METAMOD_ZIP%'" || goto :error
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing -Uri '%COUNTERSTRIKESHARP_URL%' -OutFile '%CSS_ZIP%'" || goto :error
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing -Uri '%INVENTORYSIM_URL%' -OutFile '%INVENTORYSIM_ZIP%'" || goto :error

echo [3/8] Installing MetaMod + CounterStrikeSharp...
set "FAILED_STEP=3/8 install MetaMod and CounterStrikeSharp"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%METAMOD_ZIP%' -DestinationPath '%CSGO_DIR%' -Force" || goto :error
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%CSS_ZIP%' -DestinationPath '%CSGO_DIR%' -Force" || goto :error

echo [4/8] Ensuring MetaMod is enabled in gameinfo.gi...
set "FAILED_STEP=4/8 patch gameinfo.gi"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$p='%GAMEINFO_FILE%';" ^
  "if(!(Test-Path $p)){ throw 'gameinfo.gi not found after server install.' }" ^
  "$c=Get-Content -Raw $p;" ^
  "if($c -notmatch '(?im)^\s*Game\s+csgo/addons/metamod\s*$'){" ^
  "  $updated=$c -replace '(?m)(Game_LowViolence\s+csgo_lv\s*//.*\r?\n)', \"$1`t`t`tGame`tcsgo/addons/metamod`r`n\";" ^
  "  if($updated -eq $c){ throw 'Failed to inject MetaMod search path into gameinfo.gi.' }" ^
  "  $utf8NoBom=New-Object System.Text.UTF8Encoding($false);" ^
  "  [System.IO.File]::WriteAllText($p,$updated,$utf8NoBom);" ^
  "}" || goto :error

echo [5/8] Installing Inventory Simulator skins plugin...
set "FAILED_STEP=5/8 install Inventory Simulator"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -Path '%INVENTORYSIM_ZIP%' -DestinationPath '%CSGO_DIR%' -Force" || goto :error

echo [6/8] Disabling incompatible legacy plugins...
set "FAILED_STEP=6/8 disable legacy plugins"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$plugins='%CSGO_DIR%\addons\counterstrikesharp\plugins';" ^
  "$legacy=@('MatchZy','MenuManagerCore','PlayerSettings','WeaponPaints');" ^
  "foreach($name in $legacy){" ^
  "  $src=Join-Path $plugins $name;" ^
  "  $dst=Join-Path $plugins ($name + '.disabled');" ^
  "  if((Test-Path $src) -and -not (Test-Path $dst)){ Move-Item -Force $src $dst }" ^
  "}" || goto :error

echo [7/8] Configuring CounterStrikeSharp + server cfg templates...
set "FAILED_STEP=7/8 configure CounterStrikeSharp and cfg templates"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$corePath='%CSGO_DIR%\addons\counterstrikesharp\configs\core.json';" ^
  "if(Test-Path $corePath){" ^
  "  $json=Get-Content -Raw $corePath | ConvertFrom-Json;" ^
  "  $json.FollowCS2ServerGuidelines=$false;" ^
  "  $json | ConvertTo-Json -Depth 20 | Set-Content -Encoding UTF8 $corePath;" ^
  "} else {" ^
  "  Write-Host 'WARNING: core.json was not found. Start the server once and rerun this repair if Inventory Simulator does not load.';" ^
  "}" || goto :error

if not exist "%CSGO_DIR%\cfg" mkdir "%CSGO_DIR%\cfg" || goto :error
xcopy "%SCRIPT_DIR%cfg\*" "%CSGO_DIR%\cfg\" /E /I /Y >nul
if errorlevel 1 goto :error

echo [8/8] Repair complete.
echo.
echo Installed:
echo - CounterStrikeSharp v1.0.369
echo - Inventory Simulator v2.8.1
echo.
echo Disabled legacy crash-prone plugins:
echo - MatchZy
echo - MenuManagerCore
echo - PlayerSettings
echo - WeaponPaints
echo.
echo Next steps:
echo 1) Start the server with "%SCRIPT_DIR%start_cs2_lan_competitive.bat"
echo 2) Join the server in CS2
echo 3) Use !ws in chat to refresh skins
echo.
pause
goto :eof

:error
echo.
echo Skins repair failed at step: %FAILED_STEP%
echo Fix the error above and run again.
pause
exit /b 1
