param(
    [string]$Installer,
    [string]$Output,
    [string]$KeyFile = (Join-Path $env:LOCALAPPDATA 'FamilyNitoReleaseSigning/ed25519.dpapi')
)

$ErrorActionPreference = 'Stop'
# حماية المفتاح الخاص بـ DPAPI: الاسم يختلف بين Windows PowerShell 5.1 (System.Security) وPowerShell 7
try { Add-Type -AssemblyName System.Security.Cryptography.ProtectedData -ErrorAction Stop } catch { Add-Type -AssemblyName System.Security }
$script = Join-Path $PSScriptRoot 'release-signing.cjs'
$publicPath = Join-Path $PSScriptRoot 'update-public.pem'
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
if (!(Test-Path -LiteralPath $KeyFile)) {
    if (Test-Path -LiteralPath $publicPath) { throw 'The private key for the pinned release is missing from the selected location.' }
    $generated = & node $script generate
    if ($LASTEXITCODE -ne 0) { throw 'Could not generate the release signing key.' }
    $bytes = [Text.Encoding]::ASCII.GetBytes(($generated -join "`n") + "`n")
    try {
        $encrypted = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent ([IO.Path]::GetFullPath($KeyFile))))
        $keyOutput = [IO.File]::Open($KeyFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
        try { $keyOutput.Write($encrypted, 0, $encrypted.Length) } finally { $keyOutput.Dispose() }
    } finally { [Array]::Clear($bytes, 0, $bytes.Length) }
}
$private = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($KeyFile), $null, $scope)
try {
    $pem = [Text.Encoding]::ASCII.GetString($private)
    $publicLines = $pem | & node $script public
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the release public key.' }
    $public = ($publicLines -join "`n") + "`n"
    if (Test-Path -LiteralPath $publicPath) {
        if ([IO.File]::ReadAllText($publicPath).Trim() -ne $public.Trim()) { throw 'This signing key does not match the pinned release trust.' }
    } else { [IO.File]::WriteAllText($publicPath, $public, [Text.Encoding]::ASCII) }
    if (!$Installer) { Write-Output 'Release public key initialized.'; exit 0 }
    $exe = Get-Item -LiteralPath $Installer
    $info = $exe.VersionInfo
    $version = '{0}.{1}.{2}' -f $info.FileMajorPart,$info.FileMinorPart,$info.FileBuildPart
    if ($info.ProductName -ne 'FamilyNito V8' -or $version -notmatch '^8\.\d+\.\d+$') { throw 'This file is not a FamilyNito V8 installer.' }
    if (!$Output) { $Output = Join-Path $exe.DirectoryName "FamilyNito-V8-$version.fnupdate" }
    $pem | & node $script sign $exe.FullName $version $Output
    if ($LASTEXITCODE -ne 0) { throw 'Could not sign the update.' }
    Write-Output (Get-Item -LiteralPath $Output).FullName
} finally { [Array]::Clear($private, 0, $private.Length) }
