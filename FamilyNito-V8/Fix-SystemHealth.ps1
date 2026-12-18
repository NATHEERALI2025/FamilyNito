param([switch]$Elevated, [switch]$Quiet)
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
# 0) مهمة صيانة مرفوعة الصلاحية: بعد موافقة ويندوز هذه المرة، يستطيع البرنامج تشغيل الإصلاح لاحقًا بلا نافذة.
try {
    $taskName = 'FamilyNito Maintenance'
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $PSCommandPath + '" -Elevated -Quiet')
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
    Register-ScheduledTask -TaskName $taskName -Action $action -Settings $settings -Principal $principal -Force | Out-Null
    $done += 'مهمة الصيانة التلقائية مسجّلة (لن يُطلب إذن ويندوز في المرات القادمة)'
} catch {}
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

# 4) جدار الحماية: السماح لأجهزة البيت بالوصول إلى خادم DNS الخاص بالبرنامج (منفذ 53) وإزالة أي حظر سابق لـ FamilyNito
try {
    foreach ($filter in @(Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object { [string]$_.Program -match 'FamilyNito' })) {
        $rule = $filter | Get-NetFirewallRule -ErrorAction SilentlyContinue
        if ($rule -and $rule.Direction -eq 'Inbound' -and $rule.Action -eq 'Block') { Remove-NetFirewallRule -Name $rule.Name -ErrorAction SilentlyContinue }
    }
    $scope = @{ Direction = 'Inbound'; Action = 'Allow'; Profile = 'Any'; LocalPort = 53; RemoteAddress = 'LocalSubnet'; Enabled = 'True' }
    foreach ($proto in 'UDP', 'TCP') {
        $name = if ($proto -eq 'UDP') { 'FamilyNitoDns' } else { 'FamilyNitoDnsTcp' }
        if (Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue) { Set-NetFirewallRule -Name $name -Protocol $proto @scope }
        else { New-NetFirewallRule -Name $name -DisplayName "FamilyNito DNS ($proto)" -Protocol $proto @scope | Out-Null }
    }
    $done += 'جدار الحماية يسمح لأجهزة البيت بالوصول إلى فلترة DNS'
} catch {}

if (-not $Quiet) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show(("تم ضبط الكمبيوتر للتشغيل الدائم:`n- " + ($done -join "`n- ")), 'FamilyNito') | Out-Null
}
