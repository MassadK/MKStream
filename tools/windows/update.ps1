# update.cmd: the newest version from GitHub, on this PC and on the TV.
. (Join-Path $PSScriptRoot 'common.ps1')
$Release = 'https://github.com/MassadK/mkstream/releases/download/tv-app'
$BuildMinutes = 20
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'  # downloads are many times slower with the bar
Write-Host ''
$tv = Get-Tv

Say 'Getting the newest version...'
$ErrorActionPreference = 'Continue'
$git = (git -C $Root pull --ff-only 2>&1 | ForEach-Object { "$_" }) -join "`n"
$pulled = $LASTEXITCODE -eq 0
$commit = "$(git -C $Root rev-parse HEAD)".Trim()
$ErrorActionPreference = 'Stop'
if (-not $pulled) { Stop-With "GitHub said: $git" }

# GitHub builds the TV app after every change; right after one it may still be busy.
function Get-Build {
  try {
    $text = (New-Object System.Net.WebClient).DownloadString("$Release/build.json?$(Get-Random)")
    return $text | ConvertFrom-Json
  } catch { return $null }
}
$began = Get-Date
$told = $false
while ($true) {
  $build = Get-Build
  if ($build -and $build.commit -eq $commit) { break }
  if (((Get-Date) - $began).TotalMinutes -gt $BuildMinutes) { Stop-With 'GitHub has not finished building this version. Tell Claude. Nothing on the TV was changed.' }
  if (-not $told) { Say 'GitHub is still building this version. This takes a few minutes...'; $told = $true }
  Start-Sleep -Seconds 15
}
Say "Version $($build.version)."

$ipk = Join-Path $Work 'mkstream.ipk'
Invoke-WebRequest -UseBasicParsing "$Release/mkstream.ipk?$(Get-Random)" -OutFile $ipk
if ((Get-FileHash $ipk -Algorithm SHA256).Hash -ne $build.sha256) { Stop-With 'The download is damaged or a newer build just arrived. Run update.cmd again.' }

Stop-Server
Start-Server
Enable-Autostart
Say 'Installing on the TV (about a minute)...'
Send-Tv $tv $ipk '/tmp/mkstream.ipk'
$out = Invoke-TvApp $tv 'install'
if (-not (Test-Line $out 'installed')) { Stop-With "The TV did not install it. The details are in $Data\tv-install.log." }
if (-not (Test-Line $out 'running')) { Stop-With "It is installed, but it did not stay open. The details are in $Data\tv-install.log." }
Write-Host "  MKStream $($build.version) is open on the TV." -ForegroundColor Green
