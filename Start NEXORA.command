#!/bin/bash
# Double-click this file on a Mac to start NEXORA. Close the Terminal window (or press Control+C) to stop it.
cd "$(dirname "$0")" || exit 1
clear
echo "=============================================="
echo "  NEXORA AI — starting on this computer"
echo "=============================================="
if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "Node.js is not installed yet."
  echo "1. Go to https://nodejs.org and download the 'LTS' version."
  echo "2. Open the downloaded file and click through the installer."
  echo "3. Double-click 'Start NEXORA' again."
  open "https://nodejs.org"
  read -r -p "Press Enter to close this window..." _
  exit 1
fi
echo "Node.js $(node -v) found."
echo ""
if [ ! -d node_modules ]; then echo "First run: installing NEXORA's building blocks (takes 1–3 minutes)..."; else echo "Checking NEXORA's building blocks are up to date..."; fi
npm install --no-audit --no-fund || { echo "Install failed. See the message above."; read -r -p "Press Enter to close..." _; exit 1; }
npm run setup || { read -r -p "Press Enter to close..." _; exit 1; }
echo ""
echo "Opening NEXORA in your browser at http://localhost:3000 ..."
echo "Keep this window open while you use NEXORA. Close it to stop."
( sleep 6; open "http://localhost:3000" ) &
npm run dev
