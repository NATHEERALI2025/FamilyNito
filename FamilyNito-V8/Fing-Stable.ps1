# فاميلي نيتو — تثبيت خدمة Fing حتى لا تتوقف ولا يتغيّر مفتاح Local API
# يضبط خدمة Fing لتبدأ تلقائيًا بعد جاهزية الشبكة، وتعيد التشغيل تلقائيًا إذا توقفت.
$ErrorActionPreference = 'Stop'
$log = Join-Path $PSScriptRoot 'fing-stable-log.txt'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @(
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
    exit
}

Start-Transcript -LiteralPath $log -Force | Out-Null
[void][Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms')
try {
    $services = @(Get-Service | Where-Object { $_.Name -like '*fing*' -or $_.DisplayName -like '*fing*' })
    if (-not $services.Count) { throw 'لم أجد خدمة Fing على هذا الكمبيوتر. ثبّت Fing Desktop أولًا.' }
    foreach ($service in $services) {
        Write-Host "الخدمة: $($service.Name) ($($service.DisplayName))"
        & sc.exe config $service.Name start= delayed-auto | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "تعذر ضبط بدء التشغيل للخدمة $($service.Name)." }
        & sc.exe failure $service.Name reset= 86400 actions= restart/30000/restart/60000/restart/60000 | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "تعذر ضبط إعادة التشغيل للخدمة $($service.Name)." }
        & sc.exe failureflag $service.Name 1 | Out-Host
        if ((Get-Service -Name $service.Name).Status -ne 'Running') {
            Start-Service -Name $service.Name
            (Get-Service -Name $service.Name).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
        }
        Write-Host "OK: $($service.Name)"
    }
    Write-Host 'FING STABLE DONE'
    Stop-Transcript | Out-Null
    [Windows.Forms.MessageBox]::Show(
        "تم ✅`n`nخدمة Fing الآن:`n• تبدأ تلقائيًا مع ويندوز بعد جاهزية الشبكة`n• تعيد تشغيل نفسها إذا توقفت`n`nالصق مفتاح Local API الحالي في فاميلي نيتو مرة واحدة.",
        'فاميلي نيتو — تثبيت Fing') | Out-Null
} catch {
    Write-Host "FAILED: $($_.Exception.Message)"
    Stop-Transcript | Out-Null
    [Windows.Forms.MessageBox]::Show("تعذر الضبط:`n$($_.Exception.Message)`n`nأخبر Claude.", 'فاميلي نيتو — تثبيت Fing') | Out-Null
    exit 1
}
