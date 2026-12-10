[CmdletBinding()]
param(
    [string]$Address,
    [ValidateRange(8, 30)][int]$PrefixLength,
    [switch]$Renew,
    [switch]$ConfigureFirewall,
    [switch]$FirewallOnly
)

$ErrorActionPreference = 'Stop'

function Test-PrivateIPv4([string]$Value) {
    $parsed = $null
    if (![Net.IPAddress]::TryParse($Value, [ref]$parsed) -or
        $parsed.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork -or
        $parsed.IPAddressToString -ne $Value) { return $false }
    $bytes = $parsed.GetAddressBytes()
    return ($bytes[0] -eq 10) -or ($bytes[0] -eq 172 -and $bytes[1] -ge 16 -and $bytes[1] -le 31) -or
        ($bytes[0] -eq 192 -and $bytes[1] -eq 168)
}

if ($Address -and !(Test-PrivateIPv4 $Address)) {
    throw 'أدخل عنوان IPv4 خاصًا لشبكة البيت.'
}

if ($FirewallOnly) {
    if (!$Address) { throw 'يلزم عنوان IPv4 لشبكة البيت.' }
    $nodePath = Join-Path $PSScriptRoot 'node.exe'
    if (![IO.File]::Exists($nodePath)) { throw 'تعذّر العثور على خادم FamilyNito المثبّت.' }
    $ruleName = 'FamilyNito-HomePhoneAccess-8818'
    $scope = @{
        Direction = 'Inbound'; Action = 'Allow'; Enabled = 'True'; Profile = 'Private'
        Protocol = 'TCP'; LocalPort = 8818; LocalAddress = $Address; RemoteAddress = 'LocalSubnet'
        Program = $nodePath; EdgeTraversalPolicy = 'Block'
    }
    if (Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue) {
        Set-NetFirewallRule -Name $ruleName @scope
    } else { New-NetFirewallRule -Name $ruleName -DisplayName 'FamilyNito Home Phone Access' @scope | Out-Null }
    return
}
if (!$Address -or !$PrefixLength) {
    $networks = Get-NetIPConfiguration | Where-Object { $_.NetAdapter.Status -eq 'Up' } | Sort-Object {
        [int]$_.NetIPv4Interface.InterfaceMetric + [int]$_.IPv4DefaultGateway.RouteMetric
    }
    $connection = foreach ($network in $networks) {
        if (!$Address -and !$network.IPv4DefaultGateway) { continue }
        $network.IPv4Address | Where-Object {
            ($Address -and $_.IPAddress -eq $Address) -or (!$Address -and (Test-PrivateIPv4 $_.IPAddress))
        }
    }
    $selected = $connection | Select-Object -First 1
    if (!$selected) { throw 'تعذّر تحديد عنوان شبكة البيت. اتصل بشبكة واي فاي المنزل أو أدخل العنوان والبادئة يدويًا.' }
    if (!$Address) { $Address = $selected.IPAddress }
    if (!$PrefixLength) { $PrefixLength = [int]$selected.PrefixLength }
}
if ($PrefixLength -lt 8 -or $PrefixLength -gt 30) { throw 'تعذّر تحديد بادئة شبكة IPv4 منزلية صالحة.' }

$data = if ($env:FAMILYNITO_DATA) { [IO.Path]::GetFullPath($env:FAMILYNITO_DATA) } else {
    Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'FamilyNito'
}
[void][IO.Directory]::CreateDirectory($data)
$configPath = Join-Path $data 'home-access.json'
$homeUrl = "https://${Address}:8818/"

function Show-HomePhoneInstructions([string]$publicCertificate) {
    if ($ConfigureFirewall) {
        try {
            $windowsPowerShell = Join-Path $PSHOME 'powershell.exe'
            $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'), '-FirewallOnly', '-Address', $Address)
            $firewall = Start-Process -FilePath $windowsPowerShell -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait -PassThru
            if ($firewall.ExitCode -ne 0) { throw 'تعذّر ضبط جدار الحماية.' }
            Write-Host 'ضُبط جدار حماية ويندوز للسماح بالوصول المحلي فقط في ملف شبكة «خاصة».'
        } catch {
            Write-Output 'FAMILYNITO_HOME_FIREWALL_PENDING'
            Write-Warning 'أُعدت شهادة FamilyNito. لم يُضبط جدار الحماية. أعد تشغيل أداة الربط ووافق على طلب ويندوز للسماح بالاتصال من شبكة البيت.'
        }
    }
    Write-Host "رابط الجوال على شبكة البيت: $homeUrl"
    Write-Host "انقل ملف الشهادة العام إلى الجوال وثبّته كشهادة مرجع مصدّق: $publicCertificate"
    Write-Host 'تحقق من سماح جدار حماية ويندوز بالاتصال الوارد على المنفذ 8818 من الشبكة المنزلية الخاصة.'
    Write-Host 'أوقف خدمة FamilyNito ثم افتح البرنامج مجددًا. يظهر رمز QR في مشاركة الجوال.'
}

if (!$Renew -and [IO.File]::Exists($configPath)) {
    try {
        $oldConfig = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
        if ($oldConfig.address -eq $Address -and $oldConfig.prefixLength -eq $PrefixLength -and
            $oldConfig.pfxFile -match '^FamilyNito-Home-[a-f0-9]{32}\.pfx$' -and
            (Test-Path -LiteralPath (Join-Path $data $oldConfig.pfxFile))) {
            $existingRoot = Join-Path $data ([IO.Path]::ChangeExtension($oldConfig.pfxFile, '.cer'))
            $publicRoot = [Security.Cryptography.X509Certificates.X509Certificate2]::new($existingRoot)
            try { $canReuse = $publicRoot.NotAfter -gt (Get-Date).AddDays(30) }
            finally { $publicRoot.Dispose() }
        }
    } catch { $canReuse = $false }
    if ($canReuse) { Show-HomePhoneInstructions $existingRoot; return }
}

$id = [Guid]::NewGuid().ToString('N')
$staging = Join-Path $data "home-cert-$id"
$rootStaged = Join-Path $staging 'root.cer'
$configStaged = Join-Path $staging 'config.json'
$priorConfig = Join-Path $staging 'prior-config.json'
$pfxName = "FamilyNito-Home-$id.pfx"
$pfxStaged = Join-Path $staging 'leaf.pfx'
$pfxPath = Join-Path $data $pfxName
$rootPath = Join-Path $data ([IO.Path]::ChangeExtension($pfxName, '.cer'))
$rootKey = $leafKey = $root = $publicLeaf = $leaf = $null
$finished = $rootPublished = $pfxPublished = $false

try {
    [void][IO.Directory]::CreateDirectory($staging)
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $access = Get-Acl -LiteralPath $staging
    $access.SetAccessRuleProtection($true, $false)
    $access.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($owner,
        'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    Set-Acl -LiteralPath $staging -AclObject $access

    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] 32
        $serial = New-Object byte[] 16
        $random.GetBytes($bytes)
        $random.GetBytes($serial)
        $passphrase = [Convert]::ToBase64String($bytes)
    } finally { $random.Dispose() }
    $serial[0] = ($serial[0] -band 0x7f) -bor 1
    $today = [DateTimeOffset]::Now
    $sha256 = [Security.Cryptography.HashAlgorithmName]::SHA256
    $padding = [Security.Cryptography.RSASignaturePadding]::Pkcs1
    $rootKey = [Security.Cryptography.RSA]::Create(2048)
    $rootRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=FamilyNito Home $id", $rootKey, $sha256, $padding)
    $rootRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true, $true, 0, $true))
    $rootRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new(
        [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign, $true))
    $root = $rootRequest.CreateSelfSigned($today.AddMinutes(-10), $today.AddDays(366))

    $leafKey = [Security.Cryptography.RSA]::Create(2048)
    $leafRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new("CN=$Address", $leafKey, $sha256, $padding)
    $altNames = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $altNames.AddIpAddress([Net.IPAddress]::Parse($Address))
    $leafRequest.CertificateExtensions.Add($altNames.Build())
    $leafRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false, $false, 0, $true))
    $usage = [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor
        [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment
    $leafRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new($usage, $true))
    $purposes = [Security.Cryptography.OidCollection]::new()
    [void]$purposes.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
    $leafRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($purposes, $false))
    $publicLeaf = $leafRequest.Create($root, $today.AddMinutes(-5), $today.AddDays(365), $serial)
    $leaf = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey($publicLeaf, $leafKey)
    [IO.File]::WriteAllBytes($rootStaged, $root.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert))
    [IO.File]::WriteAllBytes($pfxStaged, $leaf.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $passphrase))

    $json = @{ address = $Address; prefixLength = $PrefixLength; passphrase = $passphrase; pfxFile = $pfxName } | ConvertTo-Json
    [IO.File]::WriteAllText($configStaged, $json, [Text.UTF8Encoding]::new($false))
    [IO.File]::Move($pfxStaged, $pfxPath)
    $pfxPublished = $true
    [IO.File]::Move($rootStaged, $rootPath)
    $rootPublished = $true
    if ([IO.File]::Exists($configPath)) { [IO.File]::Replace($configStaged, $configPath, $priorConfig) }
    else { [IO.File]::Move($configStaged, $configPath) }
    $finished = $true
} finally {
    foreach ($material in @($leaf, $publicLeaf, $root, $leafKey, $rootKey)) { if ($material) { $material.Dispose() } }
    if (!$finished -and $rootPublished) { [IO.File]::Delete($rootPath) }
    if (!$finished -and $pfxPublished) { [IO.File]::Delete($pfxPath) }
    foreach ($temporary in @($rootStaged, $configStaged, $pfxStaged, $priorConfig)) {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
    if ([IO.Directory]::Exists($staging)) { [IO.Directory]::Delete($staging) }
}

Show-HomePhoneInstructions $rootPath
