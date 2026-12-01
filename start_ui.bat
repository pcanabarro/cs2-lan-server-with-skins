@echo off
setlocal EnableExtensions EnableDelayedExpansion

if /I not "%~1"=="--inner" (
    set "UI_LOG=%~dp0start_ui.log"
    echo ===== start_ui.bat started %date% %time% ===== > "!UI_LOG!"
    cmd /c ""%~f0" --inner >> "!UI_LOG!" 2>&1"
    set "WRAP_EXIT=!ERRORLEVEL!"
    echo.
    echo Web UI launcher finished with exit code: !WRAP_EXIT!
    echo Log file: "!UI_LOG!"
    echo.
    echo Last log lines:
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Content -Path '!UI_LOG!' -Tail 60"
    echo.
    pause
    exit /b !WRAP_EXIT!
)

title CS2 Web Control Panel Launcher
echo ==============================================
echo CS2 LAN Server - Web Control Panel
echo ==============================================

if not exist "%~dp0web-ui\" (
    echo [ERROR] Folder not found: "%~dp0web-ui"
    exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not on PATH.
    echo [HINT] Install Node.js ^(LTS^) and reopen Command Prompt.
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm is not installed or not on PATH.
    echo [HINT] Reinstall Node.js ^(LTS^) and reopen Command Prompt.
    exit /b 1
)

cd /d "%~dp0web-ui" || exit /b 1

if not exist "..\.env" (
    echo [WARN] .env not found at repo root.
    echo [WARN] Copy .env.example to .env and set RCON_PASSWORD ^(and optional STEAM_ACCOUNT_TOKEN^).
)

if not exist "node_modules\" (
    echo [INFO] First run detected. Installing dependencies...
    npm install
    if errorlevel 1 (
        echo [ERROR] Failed to install dependencies.
        exit /b 1
    )
)

echo [INFO] Starting Web UI Server...
echo [INFO] Opening http://localhost:3000 in your browser...
echo.

node server.js
exit /b %ERRORLEVEL%
