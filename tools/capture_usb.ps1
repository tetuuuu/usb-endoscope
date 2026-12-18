param([int]$Seconds=25,[switch]$Poc,[string]$Name='cli-start-stop')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$python=(Get-Command python.exe).Source
$captureArgs=@((Join-Path $PSScriptRoot 'capture_usb.py'),'--seconds',"$Seconds",'--name',$Name)
if($Poc){$captureArgs+='--poc'}
& $python @captureArgs
