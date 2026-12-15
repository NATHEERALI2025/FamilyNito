# بناء وتثبيت فاميلي نيتو 8.0.34 (الهجين)
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $PSScriptRoot          # ...\source
$app = $PSScriptRoot                              # ...\source\FamilyNito-V8
$release = Join-Path (Split-Path -Parent $src) 'release'
$log = Join-Path $app 'build-log.txt'
Start-Transcript -LiteralPath $log -Force | Out-Null
try {
    Write-Host '1) تجهيز أدوات الراوتر...'
    foreach ($tool in 'MawaeedAlNet-Setup-1.7.1.exe', 'FamilyNito-V8-OpenWrt-8.0.31.zip') {
        $target = Join-Path $src $tool
        if (!(Test-Path -LiteralPath $target)) { Copy-Item -LiteralPath (Join-Path $release $tool) -Destination $target }
    }
    Write-Host '2) تنزيل Node.js الرسمي (مرة واحدة)...'
    $node = Join-Path ([IO.Path]::GetTempPath()) 'FamilyNito-node-v24.23.0-win-x64.zip'
    if (!(Test-Path -LiteralPath $node) -or (Get-FileHash -LiteralPath $node).Hash -ne '7F8CB5585B380E593928948C25F94DEDEA987F5F5A8D51FBBF3B2A1511CC8772') {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v24.23.0/node-v24.23.0-win-x64.zip' -OutFile $node
    }
    Write-Host '3) بناء ملف التثبيت...'
    $output = Join-Path $release 'FamilyNito-V8-Setup-8.0.34.exe'
    & (Join-Path $app 'Build-Installer.ps1') -RuntimeArchive $node -Output $output
    if (!(Test-Path -LiteralPath $output)) { throw 'لم يُنشأ ملف التثبيت.' }
    Write-Host "BUILD OK: $output"
    Write-Host '4) إيقاف النسخة التجريبية...'
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
        $_.CommandLine -like '*server.cjs*' -and $_.CommandLine -notlike '*--managed*'
    } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    Start-Sleep -Seconds 2
    Write-Host '5) التثبيت...'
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
