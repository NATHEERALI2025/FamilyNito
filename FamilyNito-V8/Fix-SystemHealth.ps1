param([switch]$Elevated)
$ErrorActionPreference = 'Continue'

# يحتاج صلاحية المدير؛ يطلبها مرة واحدة عبر نافذة ويندوز.
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    if ($Elevated) { exit 1 }
    Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -ArgumentList @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Elevated')
    exit 0
}

$done = @()
# 1) ساعات النشاط: من 6 صباحًا حتى 12 منتصف الليل (أقصى مدة يسمح بها ويندوز 18 ساعة)
try {
    $key = 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'
    New-Item -Path $key -Force | Out-Null
    Set-ItemProperty -Path $key -Name ActiveHoursStart -Value 6 -Type DWord
    Set-ItemProperty -Path $key -Name ActiveHoursEnd -Value 0 -Type DWord
    Set-ItemProperty -Path $key -Name SmartActiveHoursState -Value 0 -Type DWord -ErrorAction SilentlyContinue
    $done += 'ساعات النشاط: 6 صباحًا - 12 ليلًا'
} catch {}

# 2) عدم الدخول في السكون عند التوصيل بالكهرباء
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
$done += 'إيقاف السكون على الكهرباء'

# 3) منع ويندوز من إطفاء بطاقة الشبكة لتوفير الطاقة
try {
    $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 | Sort-Object RouteMetric | Select-Object -First 1
    $adapter = Get-NetAdapter -InterfaceIndex $route.InterfaceIndex
    Set-NetAdapterPowerManagement -Name $adapter.Name -AllowComputerToTurnOffDevice Disabled -ErrorAction Stop
    $done += 'بطاقة الشبكة لا تنطفئ لتوفير الطاقة'
} catch {}

Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.MessageBox]::Show(("تم ضبط الكمبيوتر للتشغيل الدائم:`n- " + ($done -join "`n- ")), 'FamilyNito') | Out-Null
