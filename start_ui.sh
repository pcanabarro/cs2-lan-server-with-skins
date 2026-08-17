#!/bin/bash

# Get the directory where the script is located
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"

echo "=============================================="
echo "CS2 LAN Server - Web Control Panel"
echo "=============================================="

# Check if web-ui folder exists
if [ ! -d "$SCRIPT_DIR/web-ui" ]; then
    echo "[ERROR] Folder not found: $SCRIPT_DIR/web-ui"
    exit 1
fi

# Check for node
if ! command -v node &> /dev/null; then
    echo "[ERROR] Node.js is not installed or not on PATH."
    echo "[HINT] Install Node.js (LTS) and try again."
    exit 1
fi

# Check for npm
if ! command -v npm &> /dev/null; then
    echo "[ERROR] npm is not installed or not on PATH."
    echo "[HINT] Reinstall Node.js (LTS) and try again."
    exit 1
fi

cd "$SCRIPT_DIR/web-ui" || exit 1

# Check for .env file
if [ ! -f "$SCRIPT_DIR/.env" ]; then
    echo "[WARN] .env not found at repo root."
    echo "[WARN] Copy .env.example to .env and set RCON_PASSWORD (and optional STEAM_ACCOUNT_TOKEN)."
fi

# Install dependencies if node_modules is missing
if [ ! -d "node_modules" ]; then
    echo "[INFO] First run detected. Installing dependencies..."
    npm install
    if [ $? -ne 0 ]; then
        echo "[ERROR] Failed to install dependencies."
        exit 1
    fi
fi

echo "[INFO] Starting Web UI Server..."
echo "[INFO] Open http://localhost:3000 in your browser."
echo ""

node server.js
