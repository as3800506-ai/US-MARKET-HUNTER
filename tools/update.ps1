param([switch]$NoTest)
$ErrorActionPreference = 'Stop'
$Repo = 'C:\arena_projects\US-Market-Hunter'
if (-not (Test-Path (Join-Path $Repo '.git'))) { throw "Project folder not found: $Repo" }
Set-Location $Repo
git pull --ff-only
if ($LASTEXITCODE -ne 0) { throw 'git pull failed.' }
if (-not $NoTest) {
  npm test
  if ($LASTEXITCODE -ne 0) { throw 'Unit tests failed.' }
}
Write-Host 'Restart US Market Hunter with C:\arena_projects\US-Market-Hunter\tools\start.ps1, then refresh the browser.'
