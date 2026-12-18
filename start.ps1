$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
node web/build.mjs
if($LASTEXITCODE -ne 0){throw 'Build failed'}
python -m http.server 8765 --bind 127.0.0.1 --directory web/dist
