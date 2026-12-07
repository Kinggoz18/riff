# Installs Riff, the AI video studio, on Windows. In PowerShell:
#
#   irm https://riffstudioai.com/install.ps1 | iex
#
# What it does, in order:
#   1. Uses Node.js 22.13 or newer if this computer has it. Otherwise it downloads Node.js 22 from nodejs.org into
#      %LOCALAPPDATA%\Riff\node and checks its SHA-256 checksum. No admin rights; nothing is written outside that
#      folder and your user PATH.
#   2. Downloads the latest Riff release from GitHub and checks its SHA-256 checksum.
#   3. Installs Riff's packages and builds it in %LOCALAPPDATA%\Riff\app. This takes several minutes and about 3.5 GB of disk.
#   4. Adds the riff command to %LOCALAPPDATA%\Riff\bin and puts that folder on your user PATH.
#
# Running it again updates Riff in place; your projects and files stay in %LOCALAPPDATA%\Riff\data. `riff uninstall`
# removes it. Every download is over HTTPS. The installer sends nothing about you or this computer anywhere.
#
# Optional settings:
#   $env:RIFF_HOME          where Riff goes (default %LOCALAPPDATA%\Riff)
#   $env:RIFF_RELEASE_DIR   a folder holding riff.zip and SHA256SUMS, installed instead of the latest release
#                           (to try a release before it is published)

# Everything runs inside this block, so its settings and functions never change the PowerShell window it runs in.
& {
  Set-StrictMode -Version 3
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $Repo = 'https://github.com/Kinggoz18/riff'
  $ReleaseUrl = "$Repo/releases/latest/download"
  $NodeUrl = 'https://nodejs.org/dist/latest-v22.x'
  $Again = 'run the install command again: irm https://riffstudioai.com/install.ps1 | iex'

  # One progress line for the person at the window, red for a problem. Write-Host shows it in every PowerShell and keeps it
  # out of what functions return (Get-Node returns a path); Write-Information stays hidden in Windows PowerShell 5.1.
  function Write-Step {
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingWriteHost', '', Justification = 'Progress for the person installing')]
    param([string]$Text, [switch]$Problem)
    if ($Problem) { Write-Host $Text -ForegroundColor Red } else { Write-Host $Text }
  }

  function Exit-Install([string]$Problem, [string]$Fix) {
    throw [System.InvalidOperationException]::new("Problem: $Problem`nFix: $Fix")
  }

  function Get-File([string]$Url, [string]$Path) {
    try {
      Invoke-WebRequest -Uri $Url -OutFile $Path -UseBasicParsing
    } catch {
      Exit-Install "Could not download $Url" "Check your internet connection, then $Again"
    }
  }

  function Get-Sha256([string]$Path) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
  }

  # The checksum listed for $Name in a sums file, or $null.
  function Get-ListedSum([string]$SumsPath, [string]$Name) {
    foreach ($line in Get-Content -LiteralPath $SumsPath) {
      $parts = $line -split '\s+'
      if ($parts.Count -ge 2 -and ($parts[1] -eq $Name -or $parts[1] -eq "*$Name")) { return $parts[0].ToLowerInvariant() }
    }
    return $null
  }

  function Test-NodeVersion([string]$Node) {
    try {
      & $Node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' 2>$null | Out-Null
      return $LASTEXITCODE -eq 0
    } catch {
      return $false
    }
  }

  # Riff's own Node if it has one, then this computer's, else a fresh Node.js 22 in $RiffHome\node.
  function Get-Node([string]$RiffHome, [string]$Work) {
    $own = Join-Path $RiffHome 'node\node.exe'
    if ((Test-Path -LiteralPath $own) -and (Test-NodeVersion $own)) { return $own }
    $found = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found -and (Test-NodeVersion $found.Source)) { return $found.Source }

    $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    $arch = switch ($arch) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { $null } }
    if (-not $arch) { Exit-Install "nodejs.org has no Node.js 22 for this processor ($env:PROCESSOR_ARCHITECTURE)." "Install Node.js 22.13 or newer yourself, then $Again" }
    Write-Step 'Downloading Node.js 22 from nodejs.org'
    $sums = Join-Path $Work 'node.sums'
    Get-File "$NodeUrl/SHASUMS256.txt" $sums
    $match = Select-String -LiteralPath $sums -Pattern "node-v22\.[0-9.]+-win-$arch\.zip" | Select-Object -First 1
    if (-not $match) { Exit-Install "nodejs.org lists no Node.js 22 for win-$arch." "Install Node.js 22.13 or newer yourself, then $Again" }
    $file = $match.Matches[0].Value
    $zip = Join-Path $Work $file
    Get-File "$NodeUrl/$file" $zip
    if ((Get-Sha256 $zip) -ne (Get-ListedSum $sums $file)) { Exit-Install 'The Node.js download does not match its checksum, so it was not used.' $Again }
    $unpacked = Join-Path $Work 'node'
    Expand-Archive -LiteralPath $zip -DestinationPath $unpacked
    $target = Join-Path $RiffHome 'node'
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
    Move-Item -LiteralPath (Join-Path $unpacked ([IO.Path]::GetFileNameWithoutExtension($file))) -Destination $target
    Write-Step "Node.js $(& $own --version) is in $target"
    return $own
  }

  # Puts $Bin on the user PATH, read and written as stored so entries such as %USERPROFILE%\bin stay unexpanded.
  function Add-ToPath([string]$Bin) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try {
      $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      $entries = @($raw -split ';' | Where-Object { $_ })
      if ($entries | Where-Object { $_.TrimEnd('\') -eq $Bin.TrimEnd('\') }) { return }
      $key.SetValue('Path', ((@($Bin) + $entries) -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
    } finally {
      $key.Close()
    }
    # Setting and clearing a variable through .NET tells Windows the environment changed, so new terminals see it.
    [Environment]::SetEnvironmentVariable('RIFF_PATH_CHANGED', '1', 'User')
    [Environment]::SetEnvironmentVariable('RIFF_PATH_CHANGED', $null, 'User')
    Write-Step "Added $Bin to your PATH"
  }

  function Install-Riff {
    $riffHome = if ($env:RIFF_HOME) { $env:RIFF_HOME } else { Join-Path $env:LOCALAPPDATA 'Riff' }
    if (-not [IO.Path]::IsPathRooted($riffHome)) { Exit-Install "RIFF_HOME must be a full path, and it is $riffHome." 'Set RIFF_HOME to a full path, or leave it unset.' }
    if ($riffHome -match '["%]') { Exit-Install "Riff cannot be installed in a folder whose name has a quote or % ($riffHome)." "Set RIFF_HOME to a plainer folder, then $Again" }
    Write-Step "Installing Riff in $riffHome"
    New-Item -ItemType Directory -Force -Path $riffHome | Out-Null
    $work = Join-Path $riffHome (".install-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $work | Out-Null
    $app = Join-Path $riffHome 'app'
    $next = Join-Path $riffHome 'app.new'
    $old = Join-Path $riffHome 'app.old'
    $savedHome = $env:RIFF_HOME
    try {
      $sums = Join-Path $work 'SHA256SUMS'
      if ($env:RIFF_RELEASE_DIR) {
        Write-Step "Using the release in $env:RIFF_RELEASE_DIR"
        Copy-Item -LiteralPath (Join-Path $env:RIFF_RELEASE_DIR 'SHA256SUMS') -Destination $sums
      } else {
        Get-File "$ReleaseUrl/SHA256SUMS" $sums
      }
      $want = Get-ListedSum $sums 'riff.zip'
      if (-not $want) { Exit-Install 'The release lists no checksum for riff.zip.' "Try again later, or report it at $Repo/issues" }
      $marker = Join-Path $app '.riff-release'
      $current = (Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq $want)

      if (-not $current) {
        $free = ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($riffHome))).AvailableFreeSpace
        if ($free -lt 4GB) { Exit-Install "Riff needs about 4 GB of free disk space, and only $([math]::Floor($free / 1MB)) MB is free." "Free some space, then $Again" }
      }
      $node = Get-Node $riffHome $work
      Write-Step "Using Node.js $(& $node --version) at $node"

      if ($current) {
        Write-Step 'Riff is already up to date.'
      } else {
        $zip = Join-Path $work 'riff.zip'
        if ($env:RIFF_RELEASE_DIR) {
          Copy-Item -LiteralPath (Join-Path $env:RIFF_RELEASE_DIR 'riff.zip') -Destination $zip
        } else {
          Write-Step 'Downloading the latest Riff release from GitHub'
          Get-File "$ReleaseUrl/riff.zip" $zip
        }
        if ((Get-Sha256 $zip) -ne $want) { Exit-Install 'The Riff download does not match its checksum, so it was not installed.' "$Again. If this keeps happening, report it at $Repo/issues" }
        Write-Step 'Checksum OK'
        if (Test-Path -LiteralPath $next) { Remove-Item -LiteralPath $next -Recurse -Force }
        Expand-Archive -LiteralPath $zip -DestinationPath $work
        Move-Item -LiteralPath (Join-Path $work 'riff') -Destination $next
        Write-Step 'Installing and building Riff. This takes several minutes.'
        $env:RIFF_HOME = $riffHome
        & $node (Join-Path $next 'scripts\riff.mjs') setup
        if ($LASTEXITCODE -ne 0) { Exit-Install "Riff's setup stopped before it finished. Your projects are untouched." "Read the lines above, then $Again" }
        Set-Content -LiteralPath (Join-Path $next '.riff-release') -Value $want -Encoding ascii
        # The new release replaces the old one only once it is built, so a failed update leaves the old one working.
        if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
        if (Test-Path -LiteralPath $app) {
          try { Move-Item -LiteralPath $app -Destination $old } catch { Exit-Install 'Riff is running, so it cannot be replaced.' "Close Riff, then $Again" }
        }
        Move-Item -LiteralPath $next -Destination $app
        if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }
      }

      $bin = Join-Path $riffHome 'bin'
      New-Item -ItemType Directory -Force -Path $bin | Out-Null
      $cmdHome = $riffHome
      $lines = @(
        '@echo off',
        'rem The riff command, added by Riff''s installer. Run riff help to see what it does.',
        'setlocal',
        "set `"RIFF_HOME=$cmdHome`"",
        'set "NODE=%RIFF_HOME%\node\node.exe"',
        'if not exist "%NODE%" set "NODE=node"',
        '"%NODE%" "%RIFF_HOME%\app\scripts\riff.mjs" %*'
      )
      Set-Content -LiteralPath (Join-Path $bin 'riff.cmd') -Value $lines -Encoding ascii
      Add-ToPath $bin
      if (-not (($env:Path -split ';') -contains $bin)) { $env:Path = "$bin;$env:Path" }

      Write-Step ''
      Write-Step "$(& $node (Join-Path $app 'scripts\riff.mjs') version) is installed."
      Write-Step '  riff        starts it and opens it in your browser'
      Write-Step '  riff demo   tries it with recorded takes: no keys, nothing paid'
    } finally {
      $env:RIFF_HOME = $savedHome
      Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
      if (Test-Path -LiteralPath $next) { Remove-Item -LiteralPath $next -Recurse -Force -ErrorAction SilentlyContinue }
    }
  }

  try {
    Install-Riff
  } catch [System.InvalidOperationException] {
    Write-Step $_.Exception.Message -Problem
  }
}
