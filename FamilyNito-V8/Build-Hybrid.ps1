# بناء وتثبيت فاميلي نيتو (الهجين) — رقم الإصدار يُقرأ من package.json
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot          # ...\source
$app = $PSScriptRoot                              # ...\source\FamilyNito-V8
$release = Join-Path (Split-Path -Parent $src) 'release'
$log = Join-Path $app 'build-log.txt'
$version = (Get-Content -Raw -LiteralPath (Join-Path $app 'package.json') | ConvertFrom-Json).version
Start-Transcript -LiteralPath $log -Force | Out-Null
try {
    Write-Host '[1/5] Preparing router tools...'
    foreach ($tool in 'MawaeedAlNet-Setup-1.7.1.exe', 'FamilyNito-V8-OpenWrt-8.0.31.zip') {
        $target = Join-Path $src $tool
        if (!(Test-Path -LiteralPath $target)) { Copy-Item -LiteralPath (Join-Path $release $tool) -Destination $target }
    }
    Write-Host '[2/5] Downloading official Node.js (one time only)...'
    $node = Join-Path ([IO.Path]::GetTempPath()) 'FamilyNito-node-v24.23.0-win-x64.zip'
    if (!(Test-Path -LiteralPath $node) -or (Get-FileHash -LiteralPath $node).Hash -ne '7F8CB5585B380E593928948C25F94DEDEA987F5F5A8D51FBBF3B2A1511CC8772') {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v24.23.0/node-v24.23.0-win-x64.zip' -OutFile $node
    }
    Write-Host '[3/5] Building the installer...'
    $output = Join-Path $release "FamilyNito-V8-Setup-$version.exe"
    & (Join-Path $app 'Build-Installer.ps1') -RuntimeArchive $node -Output $output
    if (!(Test-Path -LiteralPath $output)) { throw 'The installer file was not created.' }
    Write-Host "BUILD OK: $output"
    Write-Host '[4/5] Signing the update package and writing latest.json...'
    try {
        $nodeDir = $null
        if (Get-Command node -ErrorAction SilentlyContinue) { $nodeDir = Split-Path -Parent (Get-Command node).Source }
        else {
            $installedNode = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs\FamilyNito') -Directory -Filter 'V8-*' -ErrorAction SilentlyContinue |
                ForEach-Object { Join-Path $_.FullName 'node.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
            if ($installedNode) { $nodeDir = Split-Path -Parent $installedNode }
        }
        if (-not $nodeDir) { throw 'node.exe not found for signing the update.' }
        $env:Path = "$nodeDir;$env:Path"
        $bundle = Join-Path $release "FamilyNito-V8-$version.fnupdate"
        if (Test-Path -LiteralPath $bundle) { Remove-Item -LiteralPath $bundle -Force }
        # Light update (a few MB): Node.js and the router tools are copied from the installed version instead of being re-sent.
        # Put a file named FULL-UPDATE in the release folder to force a complete update package.
        $updateExe = $output
        if (!(Test-Path -LiteralPath (Join-Path $release 'FULL-UPDATE'))) {
            try {
                $slimExe = Join-Path $release "FamilyNito-V8-Update-$version.exe"
                if (Test-Path -LiteralPath $slimExe) { Remove-Item -LiteralPath $slimExe -Force }
                & (Join-Path $app 'Build-Installer.ps1') -RuntimeArchive $node -Output $slimExe -Slim
                if (Test-Path -LiteralPath $slimExe) { $updateExe = $slimExe; Write-Host ("LIGHT UPDATE built: {0:N1} MB" -f ((Get-Item -LiteralPath $slimExe).Length / 1MB)) }
            } catch { Write-Host "LIGHT UPDATE skipped, using the full package: $($_.Exception.Message)" }
        }
        & (Join-Path $app 'Publish-Signed-Update.ps1') -Installer $updateExe -Output $bundle | Out-Null
        if (!(Test-Path -LiteralPath $bundle)) { throw 'The signed update file was not created.' }
        $hash = (Get-FileHash -LiteralPath $bundle -Algorithm SHA256).Hash.ToLower()
        $size = (Get-Item -LiteralPath $bundle).Length
        $notesFile = Join-Path $release "README-$version.md"
        [string]$notes = if (Test-Path -LiteralPath $notesFile) { [IO.File]::ReadAllText($notesFile, [Text.Encoding]::UTF8) } else { "الإصدار $version" }
        $manifest = [ordered]@{
            version = [string]$version
            file = "https://raw.githubusercontent.com/NATHEERALI2025/FamilyNito/main/release/FamilyNito-V8-$version.fnupdate"
            sha256 = $hash
            size = $size
            notes = [string]$notes
            publishedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
        }
        [IO.File]::WriteAllText((Join-Path $release 'latest.json'), ($manifest | ConvertTo-Json -Depth 3), [Text.UTF8Encoding]::new($false))
        Write-Host "UPDATE SIGNED: $bundle"
    } catch {
        Write-Host "UPDATE SIGN SKIPPED: $($_.Exception.Message)"
    }
    # Publish to GitHub automatically (needs the one-time Setup-GitHub-Publish.cmd).
    $signedBundle = Join-Path $release "FamilyNito-V8-$version.fnupdate"
    $tokenFile = Join-Path $env:LOCALAPPDATA 'FamilyNitoReleaseSigning\github-token.dpapi'
    if (Test-Path -LiteralPath $signedBundle) {
        if (Test-Path -LiteralPath $tokenFile) {
            Write-Host '[GitHub] Publishing the release (this can take a few minutes)...'
            try { & (Join-Path $app 'Publish-GitHub.ps1') -Release $release -Version $version }
            catch { Write-Host "PUBLISH FAILED: $($_.Exception.Message) - tell Claude and show this window." }
        } else {
            Write-Host 'GITHUB: automatic publishing is not set up yet. Run Setup-GitHub-Publish.cmd once, or tell Claude: done.'
        }
    }
    $noInstall = Join-Path $release 'NO-INSTALL'
    if ((Test-Path -LiteralPath $noInstall) -and ((Get-Content -Raw -LiteralPath $noInstall) -match 'publish only')) {
        Write-Host 'INSTALL SKIPPED: release\NO-INSTALL file found (publish-only build). All done - you can close this window.'
        Stop-Transcript | Out-Null
        exit 0
    }
    Write-Host '[5/5] Stopping the running copy...'
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
        $_.CommandLine -like '*server.cjs*' -and $_.CommandLine -notlike '*--managed*'
    } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    Start-Sleep -Seconds 2
    Write-Host '[5/5] Installing...'
    Start-Process -FilePath $output
    Start-Sleep -Seconds 8
    $desktop = [Environment]::GetFolderPath('Desktop')
    foreach ($old in 'FamilyNito-Start.cmd', 'تثبيت فاميلي نيتو.vbs', 'فاميلي نيتو.lnk', 'تثبيت Fing.cmd') {
        $path = Join-Path $desktop $old
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
    }
    foreach ($old in 'Check-FamilyNito.cmd', 'Copy-RouterConnector.cmd', 'copy-log.txt', 'start-log.txt') {
        $path = Join-Path $app $old
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
    }
    Write-Host 'INSTALL DONE'
} catch {
    Write-Host "FAILED: $($_.Exception.Message)"
    Stop-Transcript | Out-Null
    [void][Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms')
    [Windows.Forms.MessageBox]::Show("تعذّر بناء ملف التثبيت. أخبر Claude.`n`n$($_.Exception.Message)", 'FamilyNito') | Out-Null
    exit 1
}
Stop-Transcript | Out-Null
