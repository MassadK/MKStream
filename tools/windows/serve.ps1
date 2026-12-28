# Windows runs this after a sign-in (Enable-Autostart in common.ps1): MKStream on this PC, without touching the TV.
. (Join-Path $PSScriptRoot 'common.ps1')
Start-Server
