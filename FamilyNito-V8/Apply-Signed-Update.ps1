$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$picker = [Windows.Forms.OpenFileDialog]::new()
try {
    $picker.Title = 'اختر ملف تحديث FamilyNito الموقّع لتثبيته'
    $picker.Filter = 'FamilyNito signed update (*.fnupdate)|*.fnupdate'
    if ($picker.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { exit 0 }
    & (Join-Path $PSScriptRoot 'node.exe') (Join-Path $PSScriptRoot 'update-launcher.cjs') $picker.FileName
    exit $LASTEXITCODE
} finally { $picker.Dispose() }
