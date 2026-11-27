@echo off
setlocal
cd /d "%~dp0"
title Yingdan - local movie requests
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 24 and try again.
  pause
  exit /b 1
)
echo Default preview: http://127.0.0.1:3210/
echo Admin: http://127.0.0.1:3210/admin
echo Keep this window open. Press Ctrl+C to stop.
node.exe server.mjs
if errorlevel 1 pause
