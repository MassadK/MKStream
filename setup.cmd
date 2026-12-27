@echo off
rem Run once: tells MKStream where the TV is. Double-click it.
cd /d "%~dp0"
title MKStream setup
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows\setup.ps1"
echo.
pause
