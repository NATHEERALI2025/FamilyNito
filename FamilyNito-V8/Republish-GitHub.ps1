# Re-publishes the release that was already built (no rebuild). Use it if the automatic publish failed.
$ErrorActionPreference = 'Stop'
$app = $PSScriptRoot
$release = Join-Path (Split-Path -Parent (Split-Path -Parent $app)) 'release'
$version = (Get-Content -Raw -LiteralPath (Join-Path $app 'package.json') | ConvertFrom-Json).version
Write-Host "Publishing version $version from $release ..."
try {
    & (Join-Path $app 'Publish-GitHub.ps1') -Release $release -Version $version
    Write-Host 'DONE.'
} catch {
    Write-Host "PUBLISH FAILED: $($_.Exception.Message)"
}
