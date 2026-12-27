@echo off
rem Gets the newest MKStream, starts it on this PC and puts it on the TV. Double-click it.
rem One block, so Windows has read it all before git changes this file.
(
  cd /d "%~dp0"
  title MKStream update
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows\update.ps1"
  echo.
  pause
  exit /b
)
