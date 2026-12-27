# Shared by setup.ps1, start.ps1 and update.ps1. Only functions and settings. Plain ASCII (Windows PowerShell 5).
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Data = Join-Path $Root 'data'
$TvFile = Join-Path $Data 'tv.json'
$PidFile = Join-Path $Data 'server.pid'
$Port = 48190
$Work = Join-Path ([System.IO.Path]::GetTempPath()) 'mkstream'
New-Item -ItemType Directory -Force -Path $Data, $Work | Out-Null

function Say([string]$text) { Write-Host "  $text" }
function Stop-With([string]$text) {
  Write-Host ''
  Write-Host "  PROBLEM: $text" -ForegroundColor Red
  exit 1
}

# Saved without a byte order mark, so every program can read it.
function Save-Text([string]$file, [string]$text) { [System.IO.File]::WriteAllText($file, $text, (New-Object System.Text.UTF8Encoding $false)) }

function Get-Tv {
  if (-not (Test-Path $TvFile)) { Stop-With 'MKStream does not know your TV yet. Double-click setup.cmd first.' }
  return Get-Content $TvFile -Raw | ConvertFrom-Json
}

function Get-SshOptions($tv) { return @('-i', $tv.key, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'StrictHostKeyChecking=accept-new') }

# Runs a command on the TV. ssh writes notes on stderr, which must not end the script.
function Invoke-Tv($tv, [string]$command) {
  $ErrorActionPreference = 'Continue'
  $options = Get-SshOptions $tv
  $out = (& ssh @options "root@$($tv.address)" $command 2>&1 | ForEach-Object { "$_" }) -join "`n"
  return [pscustomobject]@{ Ok = ($LASTEXITCODE -eq 0); Text = $out }
}

function Send-Tv($tv, [string]$file, [string]$to) {
  $ErrorActionPreference = 'Continue'
  $options = Get-SshOptions $tv
  & scp @options $file "root@$($tv.address):$to" 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-With "Could not copy to the TV at $($tv.address). Is it on? If its address changed, run setup.cmd again." }
}

function Test-Server {
  try { return (Invoke-RestMethod -UseBasicParsing -TimeoutSec 3 "http://127.0.0.1:$Port/api/ping").app -eq 'mkstream' } catch { return $false }
}

# Only the program MKStream started itself, and only while it is still that program.
function Stop-Server {
  if (-not (Test-Path $PidFile)) { return }
  $id = 0
  [void][int]::TryParse("$(Get-Content $PidFile -Raw)".Trim(), [ref]$id)
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $id -Force; Start-Sleep -Milliseconds 500 }
  Remove-Item $PidFile -Force
}

function Start-Server {
  if (Test-Server) { Say 'MKStream is running on this PC.'; return }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Stop-With 'Node.js is not installed on this PC. Get it from https://nodejs.org (version 22 or newer).' }
  $p = Start-Process node -ArgumentList 'server.js' -WorkingDirectory (Join-Path $Root 'server') -WindowStyle Minimized -PassThru
  Save-Text $PidFile "$($p.Id)"
  for ($i = 0; $i -lt 20; $i++) {
    if (Test-Server) { Say 'MKStream is running on this PC (a small window, keep it open).'; return }
    if ($p.HasExited) { break }
    Start-Sleep -Milliseconds 500
  }
  Stop-With "MKStream did not start on this PC. Is another program using port $Port?"
}

# This PC's own address on the way to the TV.
function Get-PcAddress([string]$tvAddress) {
  $udp = New-Object System.Net.Sockets.UdpClient
  try { $udp.Connect($tvAddress, 9); return $udp.Client.LocalEndPoint.Address.ToString() }
  catch { Stop-With "This PC has no network way to the TV at $tvAddress." }
  finally { $udp.Close() }
}

# Runs tools/tv/app.sh on the TV: "open", or "install <commit>" (needs /tmp/mkstream.ipk there).
function Invoke-TvApp($tv, [string]$what) {
  $config = Join-Path $Work 'server.json'
  Save-Text $config "{`"host`":`"$(Get-PcAddress $tv.address)`",`"port`":$Port}"
  $script = Join-Path $Work 'app.sh'
  Save-Text $script ((Get-Content (Join-Path $Root 'tools/tv/app.sh') -Raw) -replace "`r", '')
  Send-Tv $tv $config '/tmp/mkstream-server.json'
  Send-Tv $tv $script '/tmp/mkstream-app.sh'
  $out = (Invoke-Tv $tv "sh /tmp/mkstream-app.sh $what").Text
  Save-Text (Join-Path $Data 'tv-install.log') "$(Get-Date -Format s)`n$out`n"
  return $out
}
# A line of its own, exactly.
function Test-Line([string]$out, [string]$line) { return $out -cmatch "(?m)^$line\s*$" }
