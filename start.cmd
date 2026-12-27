@echo off
rem Starts MKStream on this PC and opens it on the TV, without updating. Double-click it.
cd /d "%~dp0"
title MKStream start
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows\start.ps1"
echo.
pause
