param()
$ErrorActionPreference = 'Stop'
$Repo = 'C:\arena_projects\US-Market-Hunter'
Set-Location $Repo
node --env-file-if-exists=.env server/start.js
exit $LASTEXITCODE
