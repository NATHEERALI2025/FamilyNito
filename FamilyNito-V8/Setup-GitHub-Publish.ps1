# One-time setup: stores your GitHub token encrypted (Windows DPAPI, this Windows user only).
# After this, Build-Hybrid.ps1 publishes every build to GitHub automatically.
# The token is typed here by you and is never shown or sent anywhere except to api.github.com.
$ErrorActionPreference = 'Stop'
try { Add-Type -AssemblyName System.Security.Cryptography.ProtectedData -ErrorAction Stop } catch { Add-Type -AssemblyName System.Security }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$folder = Join-Path $env:LOCALAPPDATA 'FamilyNitoReleaseSigning'
$tokenFile = Join-Path $folder 'github-token.dpapi'
Write-Host ''
Write-Host '=== FamilyNito: one-time GitHub publishing setup ==='
Write-Host ''
Write-Host '1) Open this page in your browser and sign in:'
Write-Host '   https://github.com/settings/personal-access-tokens/new'
Write-Host '2) Fill it like this:'
Write-Host '   - Token name:        FamilyNito publish'
Write-Host '   - Expiration:        1 year'
Write-Host '   - Repository access: Only select repositories -> FamilyNito'
Write-Host '   - Permissions:       Repository permissions -> Contents -> Read and write'
Write-Host '3) Press "Generate token" and copy the token (it starts with github_pat_).'
Write-Host ''
$secure = Read-Host 'Paste the token here and press Enter (it will not be displayed)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if ($token.Length -lt 20) { Write-Host 'That does not look like a token. Nothing was saved.'; exit 1 }
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'FamilyNito-Setup' }
try {
    $repo = Invoke-RestMethod -Uri 'https://api.github.com/repos/NATHEERALI2025/FamilyNito' -Headers $headers
} catch {
    Write-Host 'GitHub rejected this token or cannot see the FamilyNito repository. Nothing was saved.'
    Write-Host 'Check that the token is for the FamilyNito repository only and has Contents: Read and write.'
    exit 1
}
if ($repo.permissions -and -not $repo.permissions.push) {
    Write-Host 'The token can read the repository but cannot write to it. Choose Contents: Read and write. Nothing was saved.'
    exit 1
}
$bytes = [Text.Encoding]::ASCII.GetBytes($token)
try {
    $encrypted = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [void][IO.Directory]::CreateDirectory($folder)
    [IO.File]::WriteAllBytes($tokenFile, $encrypted)
} finally { [Array]::Clear($bytes, 0, $bytes.Length) }
$token = $null
Write-Host ''
Write-Host 'DONE. The token is saved encrypted on this computer only.'
Write-Host 'From now on every build publishes itself to GitHub. You can close this window.'
