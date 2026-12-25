@echo off
title Golden Hour Trails
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo This game needs Node.js, a free helper program.
  echo Install the LTS version from https://nodejs.org and then double-click Play again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo First start: getting things ready. This takes a minute or two.
  call npm install
  if errorlevel 1 goto failed
)

if not exist dist (
  echo Building the game...
  call npm run build
  if errorlevel 1 goto failed
)

echo.
echo The game opens in your browser. Keep this window open while you play.
echo Close this window to stop.
echo.
call npm run preview -- --open
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo Something went wrong. The message above says what.
echo If the game is already running in another window, use that one.
pause
exit /b 1
