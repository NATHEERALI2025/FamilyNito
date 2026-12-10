param(
    [string]$Output = (Join-Path (Split-Path -Parent $PSScriptRoot) 'MawaeedAlNet-Setup.exe'),
    [string]$PythonRuntime
)

$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
if (-not (Test-Path -LiteralPath (Join-Path $framework 'csc.exe'))) {
    $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
}
$compiler = Join-Path $framework 'csc.exe'
$files = @(
    'control.py', 'familynito_content.py', 'home-internet.init', 'install-from-computer.sh', 'install-openwrt.sh',
    'README.md', 'setup-windows.ps1', 'router-catalog.ps1', 'router-profiles.json', 'openwrt-catalog.json',
    'huawei_b315.py', 'huawei_connector.py', 'setup-web', 'web'
) | ForEach-Object { Join-Path $PSScriptRoot $_ }
if ($PythonRuntime) {
    $runtime = Get-Item -LiteralPath $PythonRuntime
    if ($runtime.Name -ne 'python' -or -not (Test-Path -LiteralPath (Join-Path $runtime.FullName 'python.exe'))) {
        throw 'Provide the prepared embeddable runtime folder named python.'
    }
    $files += $runtime.FullName
}
$archive = Join-Path ([IO.Path]::GetTempPath()) ('mawaeed-al-net-' + [Guid]::NewGuid().ToString('N') + '.zip')
$Output = [IO.Path]::GetFullPath($Output)
try {
    Compress-Archive -LiteralPath $files -DestinationPath $archive
    & $compiler /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ "/out:$Output" "/resource:$archive,HomeInternet.Payload" `
        ("/reference:" + (Join-Path $framework 'System.IO.Compression.dll')) `
        /reference:System.Windows.Forms.dll (Join-Path $PSScriptRoot 'WindowsInstaller.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Windows installer compilation failed.' }
} finally {
    if ([IO.File]::Exists($archive)) { [IO.File]::Delete($archive) }
}
