param(
    [string]$RuntimeArchive = (Join-Path ([IO.Path]::GetTempPath()) 'FamilyNito-node-v24.23.0-win-x64.zip'),
    [switch]$Slim,   # light update: leaves out Node.js and the router tools; the installer copies them from the existing installation
    [string]$Output = (Join-Path (Split-Path -Parent $PSScriptRoot) ('FamilyNito-V8-Setup-' + ((Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'package.json') | ConvertFrom-Json).version) + '.exe'))
)

$ErrorActionPreference = 'Stop'
$runtimeHash = '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772'
if ((Get-FileHash -LiteralPath $RuntimeArchive).Hash -ne $runtimeHash) {
    throw 'Provide the official Node.js v24.23.0 Windows x64 ZIP with its published checksum.'
}
$framework = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$files = @('server.cjs', 'engine.cjs', 'access.cjs', 'gateway.cjs', 'family-communication.cjs', 'device-identification.cjs', 'device-dns-sd.cjs', 'device-upnp.cjs',
    'device-fing.cjs', 'device-fingerbank.cjs', 'device-dhcp.cjs', 'device-portal.cjs', 'device-wake.cjs', 'router-catalog.cjs', 'router-knowledge.cjs', 'router-diagnose.cjs', 'assistant.cjs', 'knowledge-update.cjs', 'oui-vendors.txt.gz', 'THIRD-PARTY-NOTICES.txt', 'router-discovery.cjs', 'router-auth.cjs', 'router-service.cjs',
    'local-dns-policy.cjs', 'local-dns-filter.cjs', 'Read-LocalFilterPeers.ps1',
    'index.html', 'app.js', 'styles.css', 'logo.png', 'logo-dark.png', 'Fing-Stable.ps1', 'Read-SystemHealth.ps1', 'Fix-SystemHealth.ps1', 'login.html', 'login.js', 'Start-FamilyNito.cmd',
    'README-AR.txt', 'TEST-RESULTS.txt', 'Algorithms.md', 'design-tokens.json', 'remote-access.cjs', 'phone-setup.cjs',
    'push.cjs', 'sw.js', 'manifest.webmanifest', 'mobile-install.js', 'app-icon-192.png', 'app-icon-512.png',
    'Enable-PhoneAccess.cmd', 'Enable-PhoneAccess.ps1',
    'Enable-HomePhoneAccess.cmd', 'Enable-HomePhoneAccess.ps1',
    'package.json', 'package-lock.json', 'backup.cjs', 'presence.cjs', 'update-package.cjs', 'update-launcher.cjs', 'update-check.cjs',
    'update-public.pem', 'Apply-Signed-Update.cmd', 'Apply-Signed-Update.ps1',
    'app-icon-maskable-512.png', 'apple-touch-icon.png', 'fonts/IBMPlexSansArabic-Regular.ttf', 'fonts/IBMPlexSansArabic-Medium.ttf', 'fonts/IBMPlexSansArabic-SemiBold.ttf', 'fonts/IBMPlexSansArabic-Bold.ttf', 'fonts/OFL-IBMPlexSansArabic.txt')
$routerTools = [ordered]@{
    'MawaeedAlNet-Setup-1.7.1.exe' = 'D4B92A3D441FC0CB3A8C0FC63340C51D939F0CA5266A03669C384643CAEBA452'
    'FamilyNito-V8-OpenWrt-8.0.31.zip' = '37AB85B68F2CFB7D7D9FBFCF02791808A03394D6A2D38BA0C6DF36E1EE5F2F38'
}
$workspace = Split-Path -Parent $PSScriptRoot
foreach ($tool in $routerTools.Keys) {
    if ((Get-FileHash -LiteralPath (Join-Path $workspace $tool)).Hash -ne $routerTools[$tool]) {
        throw "Router tool does not match the verified release: $tool"
    }
}
if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'update-public.pem'))) {
    throw 'Run Publish-Signed-Update.ps1 to pin the dedicated public release key before building.'
}
$modules = Join-Path $PSScriptRoot 'node_modules'
if (!(Test-Path -LiteralPath (Join-Path $modules 'web-push/package.json'))) {
    throw 'Run npm ci --omit=dev --ignore-scripts in the FamilyNito source directory first.'
}
$slimBase = New-Object System.Collections.Generic.List[string]
function Get-StreamHash([IO.Stream]$stream) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($stream)) -replace '-', '') } finally { $sha.Dispose() }
}
$tempDirectory = [IO.Path]::GetTempPath()
$payloadFile = Join-Path $tempDirectory ('FamilyNito-payload-' + [Guid]::NewGuid().ToString('N') + '.zip')
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

try {
    $runtime = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $RuntimeArchive).Path)
    try {
        $payload = [IO.Compression.ZipFile]::Open($payloadFile, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($file in $files) {
                [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($payload, (Join-Path $PSScriptRoot $file), $file)
            }
            # Optional assistant server address: packaged only when the file exists.
            $assistantConfig = Join-Path $PSScriptRoot 'assistant-config.json'
            if (Test-Path -LiteralPath $assistantConfig) {
                [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($payload, $assistantConfig, 'assistant-config.json')
            }
            foreach ($tool in $routerTools.Keys) {
                if ($tool.EndsWith('.zip')) {
                    if ($Slim) { $slimBase.Add("router-tools/$tool|" + (Get-FileHash -LiteralPath (Join-Path $workspace $tool)).Hash) }
                    else { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($payload, (Join-Path $workspace $tool), "router-tools/$tool") }
                }
            }
            # Reuse the Huawei runtime from the digest-pinned setup bundle.
            $legacyTool = [Reflection.Assembly]::LoadFile((Join-Path $workspace 'MawaeedAlNet-Setup-1.7.1.exe'))
            $legacyArchive = [IO.Compression.ZipArchive]::new($legacyTool.GetManifestResourceStream('HomeInternet.Payload'))
            try {
                if (!$legacyArchive.GetEntry('python/python.exe') -or !$legacyArchive.GetEntry('python/python314._pth')) {
                    throw 'The router setup bundle does not include its verified Python runtime.'
                }
                foreach ($entry in $legacyArchive.Entries) {
                    $relative = $entry.FullName.Replace('\', '/')
                    if (!$entry.Name -or !$relative.StartsWith('python/', [StringComparison]::Ordinal)) { continue }
                    $inputStream = $entry.Open()
                    try {
                        if ($Slim) { $slimBase.Add("router-auth/$relative|" + (Get-StreamHash $inputStream)); continue }
                        $outputStream = $payload.CreateEntry("router-auth/$relative", [IO.Compression.CompressionLevel]::Optimal).Open()
                        try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
                    } finally { $inputStream.Dispose() }
                }
            } finally { $legacyArchive.Dispose() }
            foreach ($helper in 'control.py', 'huawei_b315.py', 'huawei_ax3.py', 'huawei_connector.py', 'familynito_router_check.py', 'familynito_huawei_service.py', 'familynito_wifi.py', 'familynito_dhcp_dns.py') {
                $file = Join-Path $workspace "home-internet-control/$helper"
                [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($payload, $file, "router-auth/python/$helper")
            }
            foreach ($dependency in (Get-ChildItem -LiteralPath $modules -Directory | Where-Object Name -ne '.bin')) {
                foreach ($file in (Get-ChildItem -LiteralPath $dependency.FullName -File -Recurse)) {
                    $relative = $file.FullName.Substring($PSScriptRoot.Length + 1).Replace('\', '/')
                    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($payload, $file.FullName, $relative)
                }
            }
            foreach ($file in @('node.exe', 'LICENSE')) {
                $entry = $runtime.GetEntry("node-v24.23.0-win-x64/$file")
                if ($null -eq $entry) { throw "The Node.js ZIP is missing $file." }
                $name = if ($file -eq 'LICENSE') { 'NODE-LICENSE.txt' } else { $file }
                $inputStream = $entry.Open()
                try {
                    if ($Slim -and $file -eq 'node.exe') { $slimBase.Add("$name|" + (Get-StreamHash $inputStream)); continue }
                    $outputStream = $payload.CreateEntry($name, [IO.Compression.CompressionLevel]::Optimal).Open()
                    try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
                } finally { $inputStream.Dispose() }
            }
            if ($Slim) {
                $listEntry = $payload.CreateEntry('slim-base.txt', [IO.Compression.CompressionLevel]::Optimal)
                $writer = New-Object IO.StreamWriter($listEntry.Open(), (New-Object Text.UTF8Encoding($false)))
                try { $writer.Write(($slimBase -join "`n") + "`n") } finally { $writer.Dispose() }
            }
        } finally { $payload.Dispose() }
    } finally { $runtime.Dispose() }

    & $compiler /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ "/out:$([IO.Path]::GetFullPath($Output))" `
        "/resource:$payloadFile,FamilyNito.Payload" `
        ("/resource:" + (Join-Path $PSScriptRoot 'setup-banner.png') + ",FamilyNito.Banner") `
        ("/win32icon:" + (Join-Path $PSScriptRoot 'FamilyNito.ico')) `
        /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
        ("/reference:" + (Join-Path $framework 'System.IO.Compression.dll')) `
        (Join-Path $PSScriptRoot 'WindowsInstaller.cs') (Join-Path $PSScriptRoot 'WindowsLauncher.cs')
    if ($LASTEXITCODE -ne 0) { throw 'FamilyNito installer compilation failed.' }
} finally {
    if ([IO.File]::Exists($payloadFile)) { [IO.File]::Delete($payloadFile) }
}
