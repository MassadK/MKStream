# Asks once for the TV's address, finds the key this PC already uses for it, checks both, and remembers them in
# data/tv.json (on this PC only).
. (Join-Path $PSScriptRoot 'common.ps1')
Write-Host ''
Write-Host '  MKStream setup' -ForegroundColor White
Write-Host ''

$old = if (Test-Path $TvFile) { (Get-Content $TvFile -Raw | ConvertFrom-Json).address } else { '' }
Say "The TV's address is in its network settings and looks like 192.168.1.20."
$address = (Read-Host "  TV address$(if ($old) { " (Enter keeps $old)" })").Trim()
if (-not $address) { $address = $old }
if ($address -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]*$') { Stop-With 'That is not an address.' }

# Every private key in this Windows user's .ssh folder is tried, the ones named after a TV first.
$folder = Join-Path $HOME '.ssh'
$keys = @(Get-ChildItem $folder -File -ErrorAction SilentlyContinue | Where-Object { (Get-Content $_.FullName -TotalCount 1 -ErrorAction SilentlyContinue) -match 'PRIVATE KEY' } |
  Sort-Object @{ Expression = { $_.Name -notmatch 'tv|webos' } }, Name)
if (-not $keys) { Stop-With "There is no key for the TV in $folder." }

Say 'Trying to reach the TV...'
foreach ($key in $keys) {
  $tv = [pscustomobject]@{ address = $address; key = $key.FullName }
  $answer = Invoke-Tv $tv 'echo mkstream-ok'
  if ($answer.Text -match 'mkstream-ok') {
    Save-Text $TvFile ($tv | ConvertTo-Json)
    Write-Host ''
    Write-Host '  Done. Now double-click update.cmd.' -ForegroundColor Green
    exit 0
  }
}
Stop-With "The TV did not let this PC in. Check that it is on and that the address is right. It said: $($answer.Text)"
