$ErrorActionPreference = 'Stop'

function Read-TailscaleStatus($arguments) {
    $output = & $tailscale @arguments
    if ($LASTEXITCODE -ne 0) { throw 'تعذرت قراءة حالة Tailscale.' }
    return ($output -join "`n" | ConvertFrom-Json)
}

function Read-Field($object, [string]$name) {
    if ($null -ne $object) {
        $property = $object.PSObject.Properties[$name]
        if ($null -ne $property) { return $property.Value }
    }
}

try {
    $tailscale = Join-Path $env:ProgramFiles 'Tailscale/tailscale.exe'
    if (!(Test-Path -LiteralPath $tailscale)) {
        $command = Get-Command tailscale.exe -ErrorAction SilentlyContinue
        if (!$command) {
            Write-Output 'FAMILYNITO_TAILSCALE_MISSING'
            throw 'ثبّت Tailscale من موقعه الرسمي وسجّل الدخول على الكمبيوتر والجوال أولًا.'
        }
        $tailscale = $command.Source
    }
    if (($env:FAMILYNITO_URL -and $env:FAMILYNITO_URL.TrimEnd('/') -ne 'http://127.0.0.1:8817') -or
        ($env:FAMILYNITO_BIND -and $env:FAMILYNITO_BIND -ne '127.0.0.1')) {
        throw 'استخدم إعداد FamilyNito المحلي الافتراضي للربط الخاص، أو أدر عنوان HTTPS المخصص مباشرةً.'
    }
    $status = Read-TailscaleStatus @('status', '--json')
    if ($status.BackendState -ne 'Running' -or !$status.Self.DNSName) {
        Write-Output 'FAMILYNITO_TAILSCALE_SIGN_IN'
        throw 'افتح Tailscale على الكمبيوتر وسجّل الدخول إلى شبكتك الخاصة أولًا.'
    }
    $dnsName = $status.Self.DNSName.TrimEnd('.').ToLowerInvariant()
    if ($dnsName -notmatch '^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$') { throw 'اسم Tailscale لهذا الكمبيوتر غير صالح.' }
    $hostPort = $dnsName + ':443'
    $target = 'http://127.0.0.1:8817'
    $serve = Read-TailscaleStatus @('serve', 'status', '--json')
    if (Read-Field $serve.AllowFunnel $hostPort) { throw 'العنوان يستخدم نشرًا عامًا عبر Funnel. اختر جهازًا أو عنوانًا خاصًا.' }
    $web = Read-Field $serve.Web $hostPort
    $handler = Read-Field $web.Handlers '/'
    if (($handler -and (!$handler.Proxy -or $handler.Proxy.TrimEnd('/') -ne $target)) -or
        (!$web -and (Read-Field $serve.TCP '443'))) { throw 'يستخدم برنامج آخر منفذ Tailscale المطلوب.' }
    if (!$handler) {
        & $tailscale serve --bg --https=443 $target
        if ($LASTEXITCODE -ne 0) {
            Write-Output 'FAMILYNITO_TAILSCALE_ENABLE_HTTPS'
            throw 'تعذر إعداد رابط Tailscale. راجع طلب تفعيل HTTPS إن ظهر.'
        }
    }
    $serve = Read-TailscaleStatus @('serve', 'status', '--json')
    $verified = Read-Field (Read-Field $serve.Web $hostPort).Handlers '/'
    if (!$verified.Proxy -or $verified.Proxy.TrimEnd('/') -ne $target -or (Read-Field $serve.AllowFunnel $hostPort)) {
        throw 'لم يؤكد Tailscale وجود مسار HTTPS خاص للبرنامج.'
    }
    $origin = 'https://' + $dnsName
    $directory = if ($env:FAMILYNITO_DATA) { $env:FAMILYNITO_DATA } else { Join-Path $env:LOCALAPPDATA 'FamilyNito' }
    [void][IO.Directory]::CreateDirectory($directory)
    $file = Join-Path $directory 'phone-access.json'
    $staging = $file + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    try {
        [IO.File]::WriteAllText($staging, (@{ origin = $origin } | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
        if ([IO.File]::Exists($file)) { [IO.File]::Replace($staging, $file, $null) }
        else { [IO.File]::Move($staging, $file) }
    } finally { if ([IO.File]::Exists($staging)) { [IO.File]::Delete($staging) } }
    Write-Output "اكتمل إعداد الرابط الخاص. أعد تشغيل FamilyNito وافتح الرابط من الجوال المتصل بـ Tailscale."
    Write-Output $origin
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
