$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

# فحص قراءة فقط لجاهزية التشغيل 24 ساعة؛ لا يغيّر أي إعداد.
$result = [ordered]@{}

# 1) ساعات النشاط لتحديثات ويندوز (لا يعيد التشغيل خلالها)
$ux = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings'
$start = $ux.ActiveHoursStart; $end = $ux.ActiveHoursEnd
if ($null -ne $start -and $null -ne $end) {
    $span = ($end - $start + 24) % 24
    if ($span -eq 0) { $span = 24 }
    $result.activeHours = @{ start = [int]$start; end = [int]$end; span = [int]$span }
}

# 2) تسجيل الدخول التلقائي (حتى يعمل البرنامج بعد إعادة التشغيل)
$winlogon = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
$result.autoLogon = ($winlogon.AutoAdminLogon -eq '1')

# 3) نوع الاتصال بالراوتر (سلك أو واي فاي) للمنفذ الذي عليه البوابة الافتراضية
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 | Sort-Object RouteMetric | Select-Object -First 1
if ($route) {
    $adapter = Get-NetAdapter -InterfaceIndex $route.InterfaceIndex
    $wireless = ($adapter.PhysicalMediaType -match '802\.11|Wireless') -or ($adapter.InterfaceDescription -match 'Wi-?Fi|Wireless|WLAN|802\.11')
    $result.connection = @{ wired = (-not $wireless); name = [string]$adapter.Name }
    # 4) توفير طاقة بطاقة الشبكة (قد تكون بطيئة؛ نحدّها بعشر ثوانٍ)
    $job = Start-Job -ScriptBlock { param($name) Get-NetAdapterPowerManagement -Name $name } -ArgumentList $adapter.Name
    if (Wait-Job $job -Timeout 10) {
        $power = Receive-Job $job
        if ($power) { $result.adapterPowerSaving = ([string]$power.AllowComputerToTurnOffDevice -eq 'Enabled') }
    }
    Remove-Job $job -Force
}

# 5) السكون عند التوصيل بالكهرباء (0 = لا يدخل السكون)
$sleep = powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE 2>$null | Select-String 'AC Power Setting Index|إعداد فهرس طاقة التيار المتردد'
if ($sleep) {
    $hex = ($sleep.Line -split ':')[-1].Trim()
    try { $result.sleepAcSeconds = [Convert]::ToInt32($hex, 16) } catch {}
}

# 7) جدار الحماية: هل يسمح لأجهزة البيت بالوصول إلى خادم DNS (منفذ 53)؟ نستخدم netsh لأنه فوري (أوامر CIM تستغرق دقائق).
try {
    $allow = $false; $block = $false
    $own = & netsh advfirewall firewall show rule name=FamilyNitoDns 2>$null
    if ($own -and ($own -join "`n") -match '(?m)^\s*(Enabled|ممكّن|مفعّل)\s*:\s*(Yes|نعم)') { $allow = $true }
    $all = & netsh advfirewall firewall show rule name=all dir=in verbose 2>$null
    if ($all) {
        $text = $all -join "`n"
        # كل قاعدة تبدأ بسطر Rule Name؛ نبحث في القواعد التي تخص برنامج FamilyNito
        foreach ($chunk in ($text -split '(?m)^\s*(?:Rule Name|اسم القاعدة)\s*:')) {
            if ($chunk -match 'FamilyNito' -and $chunk -match '(?m)^\s*(Program|البرنامج)\s*:.*FamilyNito') {
                if ($chunk -match '(?m)^\s*(Action|الإجراء)\s*:\s*(Block|حظر)') { $block = $true }
                elseif ($chunk -match '(?m)^\s*(Action|الإجراء)\s*:\s*(Allow|السماح)' -and $chunk -match '(?m)^\s*(Enabled|ممكّن)\s*:\s*(Yes|نعم)' -and ($chunk -match '(?m)^\s*(LocalPort|المنفذ المحلي)\s*:\s*(53|Any|أي)')) { $allow = $true }
            }
        }
    }
    $result.dnsFirewall = if ($block) { 'blocked' } elseif ($allow) { 'allowed' } else { 'missing' }
} catch {}

# 6) التشغيل مع ويندوز
$startup = [Environment]::GetFolderPath('Startup')
$result.startup = [bool](Get-ChildItem -Path $startup -Filter '*FamilyNito*' -ErrorAction SilentlyContinue)

$result | ConvertTo-Json -Compress -Depth 4
