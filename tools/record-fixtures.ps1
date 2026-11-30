param()
$ErrorActionPreference = 'Stop'
$Repo = 'C:\arena_projects\US-Market-Hunter'
if (-not (Test-Path (Join-Path $Repo '.git'))) { throw "Project folder not found: $Repo" }
$Email = Read-Host 'SEC contact email (used only for requests)'
if ($Email -notmatch '^[\w.+-]+@[\w.-]+\.[a-z]{2,}$') { throw 'Invalid email.' }
$Out = Join-Path $Repo '.cache\recorded'
New-Item -ItemType Directory -Path $Out -Force | Out-Null
$Companies = [ordered]@{ AAPL = '0000320193'; MSFT = '0000789019'; JPM = '0000019617'; XOM = '0000034088' }
foreach ($Ticker in $Companies.Keys) {
  $CIK = $Companies[$Ticker]
  foreach ($Kind in @('submissions', 'api/xbrl/companyfacts')) {
    Start-Sleep -Milliseconds 200
    $Name = ($Kind -split '/')[-1]
    $File = Join-Path $Out "$Ticker-$Name.json"
    $Temp = "$File.tmp"
    try {
      Invoke-WebRequest -UseBasicParsing -UserAgent "US Market Hunter $Email" -Uri "https://data.sec.gov/$Kind/CIK$CIK.json" -TimeoutSec 30 -OutFile $Temp
      Move-Item -Force $Temp $File
    } finally {
      if (Test-Path $Temp) { Remove-Item $Temp }
    }
  }
}
Write-Host "Recorded SEC responses in $Out. Nothing was committed or uploaded."
