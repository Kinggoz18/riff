Set-Location $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  $ans = Read-Host "Node was not found. Install it with winget? [y/N]"
  if ($ans -eq "y" -or $ans -eq "Y") {
    winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
  } else {
    Write-Host "Install Node 22.13 or newer, then run npm run setup."
    exit 0
  }
}
npm run setup
