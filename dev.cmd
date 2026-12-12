@echo off
rem takeone dev launcher (AI/terminal use): keeps a visible log; CI=true keeps electron-vite alive in background shells
set ELECTRON_RUN_AS_NODE=
set CI=true
cd /d %~dp0
node node_modules\electron-vite\bin\electron-vite.js . > "%TEMP%\ev-dev.log" 2>&1
