$ErrorActionPreference='Stop'
$statePath=Join-Path $PSScriptRoot '.local-server\state.json'
if(-not (Test-Path -LiteralPath $statePath)){Write-Output 'No LAN server state found';return}
$lanState=Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
$lanProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$($lanState.pid)"
if(-not $lanProcess){Write-Output 'LAN server is already stopped';return}
$expectedScript=Join-Path $PSScriptRoot 'tools\serve_lan.py'
if(-not $lanProcess.CommandLine.Contains($expectedScript)){throw 'PID belongs to a different process; refusing to stop it'}
Stop-Process -Id $lanState.pid
Write-Output 'Dearsee LAN HTTPS server stopped'
