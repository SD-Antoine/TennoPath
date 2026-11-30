@echo off
title TennoPath
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js est requis : https://nodejs.org  (version 18 ou plus)
  pause
  exit /b 1
)
start "" "http://localhost:4377"
node server\server.js
pause
