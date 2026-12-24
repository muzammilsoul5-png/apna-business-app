@echo off
cd /d "%~dp0"
echo Starting Apna Business Manager Offline App...
echo Browser will open at http://localhost:5173
start "" http://localhost:5173
npm.cmd run dev
pause
