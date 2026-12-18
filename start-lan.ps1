param([string]$BindAddress='',[int]$Port=8443,[string]$Subnet='')
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
node web/build.mjs
if($LASTEXITCODE -ne 0){throw 'Build failed'}
$cliArgs=@('tools/serve_lan.py','--port',$Port)
if($BindAddress){$cliArgs+=@('--bind',$BindAddress)}
if($Subnet){$cliArgs+=@('--subnet',$Subnet)}
python @cliArgs
