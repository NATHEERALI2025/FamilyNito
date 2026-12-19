# Publishes the already built and signed release to GitHub. Called by Build-Hybrid.ps1.
param(
    [Parameter(Mandatory = $true)][string]$Release,
    [Parameter(Mandatory = $true)][string]$Version,
    [string]$TokenFile = (Join-Path $env:LOCALAPPDATA 'FamilyNitoReleaseSigning\github-token.dpapi')
)
$ErrorActionPreference = 'Stop'
try { Add-Type -AssemblyName System.Security.Cryptography.ProtectedData -ErrorAction Stop } catch { Add-Type -AssemblyName System.Security }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (!(Test-Path -LiteralPath $TokenFile)) { throw 'GitHub publishing is not set up. Run Setup-GitHub-Publish.cmd once.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    $installedNode = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Programs\FamilyNito') -Directory -Filter 'V8-*' -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.FullName 'node.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (-not $installedNode) { throw 'node.exe not found.' }
    $env:Path = "$(Split-Path -Parent $installedNode);$env:Path"
}
$plain = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($TokenFile), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
try {
    $env:NODE_USE_SYSTEM_CA = '1'   # trust the Windows certificate store (school/antivirus filters)
    $env:FN_GITHUB_TOKEN = [Text.Encoding]::ASCII.GetString($plain).Trim()
    & node (Join-Path $PSScriptRoot 'publish-github.cjs') $Release $Version
    if ($LASTEXITCODE -ne 0) { throw 'Publishing to GitHub failed (see the message above).' }
} finally {
    Remove-Item Env:\FN_GITHUB_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:\NODE_USE_SYSTEM_CA -ErrorAction SilentlyContinue
    [Array]::Clear($plain, 0, $plain.Length)
}
