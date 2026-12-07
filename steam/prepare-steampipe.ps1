param(
  [Parameter(Mandatory=$true)][ValidateRange(1,4294967295)][long]$AppId,
  [Parameter(Mandatory=$true)][ValidateRange(1,4294967295)][long]$DepotId,
  [switch]$Preview
)
$ErrorActionPreference = 'Stop'
if ($AppId -eq 480) { throw 'Use your actual Steam AppID, not Spacewar 480.' }
$Root = Split-Path -Parent $PSScriptRoot
$Content = Join-Path $Root 'dist/win-unpacked'
if (!(Test-Path (Join-Path $Content 'CausewayZero.exe'))) { throw 'Run npm run dist:steam first.' }
if (!(Test-Path (Join-Path $Content 'steam_api64.dll'))) { throw 'Steam redistributable missing.' }
if (Test-Path (Join-Path $Content 'steam_appid.txt')) { throw 'Remove development steam_appid.txt from production content.' }
$Generated = Join-Path $PSScriptRoot 'generated'
New-Item -ItemType Directory -Force $Generated | Out-Null
$PreviewValue = if ($Preview) { '1' } else { '0' }
$App = @"
"AppBuild"
{
  "AppID" "$AppId"
  "Desc" "Causeway Zero 2.1.0 Windows x64"
  "ContentRoot" "../../dist/win-unpacked"
  "BuildOutput" "../../dist/steam-build-output"
  "Preview" "$PreviewValue"
  "Depots"
  {
    "$DepotId" "depot_build_$DepotId.vdf"
  }
}
"@
$Depot = @"
"DepotBuild"
{
  "DepotID" "$DepotId"
  "FileMapping"
  {
    "LocalPath" "*"
    "DepotPath" "."
    "Recursive" "1"
  }
  "FileExclusion" "steam_appid.txt"
  "FileExclusion" "*.pdb"
}
"@
Set-Content -Path (Join-Path $Generated "app_build_$AppId.vdf") -Value $App -Encoding ascii
Set-Content -Path (Join-Path $Generated "depot_build_$DepotId.vdf") -Value $Depot -Encoding ascii
Write-Host "SteamPipe VDF ready. No credentials, upload or SetLive operation were performed."
Write-Host (Join-Path $Generated "app_build_$AppId.vdf")
