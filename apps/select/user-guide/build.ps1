# Prints guide.html to ../public/help/Risansi_Select_User_Guide.pdf with Microsoft Edge
# (headless). The portal serves it at /help/Risansi_Select_User_Guide.pdf - sidebar >
# Help > User Guide. Run from anywhere:  powershell -File apps/select/user-guide/build.ps1
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $here "guide.html"
$outDir = Join-Path $here "..\public\help"
New-Item -ItemType Directory -Force $outDir | Out-Null
$out = (Join-Path (Resolve-Path $outDir) "Risansi_Select_User_Guide.pdf")

$edge = @(
  "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
  "C:\Program Files\Microsoft\Edge\Application\msedge.exe",
  "C:\Program Files\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { throw "Microsoft Edge or Google Chrome is needed to print the guide." }

$uri = ([System.Uri](Resolve-Path $src).Path).AbsoluteUri
& $edge --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="$out" $uri | Out-Null
Start-Sleep -Milliseconds 500
if (-not (Test-Path $out)) { throw "The PDF was not written." }
"Written: $out ($([math]::Round((Get-Item $out).Length / 1KB)) KB)"
