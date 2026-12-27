# start.cmd: MKStream on this PC, then the app on the TV.
. (Join-Path $PSScriptRoot 'common.ps1')
Write-Host ''
$tv = Get-Tv
Start-Server
Say 'Opening MKStream on the TV...'
$out = Invoke-TvApp $tv 'open'
if (Test-Line $out 'not on the TV') { Stop-With 'The app is not on the TV yet. Double-click update.cmd to put it there.' }
if (-not (Test-Line $out 'running')) { Stop-With "The app did not stay open on the TV. The details are in $Data\tv-install.log." }
Write-Host '  MKStream is open on the TV.' -ForegroundColor Green
