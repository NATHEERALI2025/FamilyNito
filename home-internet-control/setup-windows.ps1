param(
    [switch]$Worker,
    [switch]$NoBrowser,
    [switch]$Demo,
    [switch]$VerifyOpenWrt,
    [string]$RouterAddress,
    [int]$SshPort = 22,
    [string]$JobPath,
    [int]$Port = 0
)

$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
. (Join-Path $PSScriptRoot 'router-catalog.ps1')

function Test-RouterAddress([string]$Address) {
    $ip = $null
    if (-not [Net.IPAddress]::TryParse($Address, [ref]$ip) -or $ip.ToString() -ne $Address -or
        $ip.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork) { return $false }
    $octets = $ip.GetAddressBytes()
    $a, $b = $octets[0], $octets[1]
    return $a -eq 10 -or ($a -eq 192 -and $b -eq 168) -or ($a -eq 172 -and $b -ge 16 -and $b -le 31)
}

function Test-RouterSsh([string]$Address, [int]$RemotePort) {
    $client = [Net.Sockets.TcpClient]::new()
    try {
        $attempt = $client.ConnectAsync($Address, $RemotePort)
        if (-not $attempt.Wait(2500) -or -not $client.Connected) { return $false }
        $stream = $client.GetStream()
        $stream.ReadTimeout = 1000
        $buffer = [byte[]]::new(256)
        $length = $stream.Read($buffer, 0, $buffer.Length)
        return [Text.Encoding]::ASCII.GetString($buffer, 0, $length) -match '(?m)^SSH-(?:2\.0|1\.99)-'
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Read-RouterPage([string]$Address, [string]$Path, [switch]$Https, [switch]$StatusOnly) {
    $scheme = if ($Https) { 'https' } else { 'http' }
    $request = [Net.HttpWebRequest]::Create("${scheme}://$Address/$Path")
    $request.Timeout = 3000
    $request.ReadWriteTimeout = 2500
    $request.AllowAutoRedirect = $false
    $request.Proxy = $null
    $request.CachePolicy = [Net.Cache.RequestCachePolicy]::new([Net.Cache.RequestCacheLevel]::NoCacheNoStore)
    try {
        $reply = $request.GetResponse()
        try {
            $status = [int]$reply.StatusCode
            if ($StatusOnly -or $status -ne 200) { return @{ status = $status } }
            $reader = [IO.StreamReader]::new($reply.GetResponseStream())
            try {
                $buffer = [char[]]::new(8192)
                $count = $reader.ReadBlock($buffer, 0, $buffer.Length)
                return @{ status = $status; body = [string]::new($buffer, 0, $count) }
            } finally { $reader.Dispose() }
        } finally { $reply.Dispose() }
    } catch {
        $errorCause = $_.Exception.GetBaseException()
        if ($errorCause -is [Net.WebException]) {
            $answer = $errorCause.Response
            if ($answer) {
                try { return @{ status = [int]$answer.StatusCode } } finally { $answer.Dispose() }
            }
            if ($errorCause.Status -eq [Net.WebExceptionStatus]::TrustFailure) {
                return @{ certificateUntrusted = $true }
            }
        }
        return @{}
    }
}

function Get-RouterNetwork([string]$Address) {
    try {
        $localAddress = Find-NetRoute -RemoteIPAddress $Address -ErrorAction Stop |
            Where-Object { $_.IPAddress } | Select-Object -First 1
        if ($localAddress) {
            $profile = Get-NetConnectionProfile -InterfaceIndex $localAddress.InterfaceIndex -ErrorAction SilentlyContinue |
                Select-Object -First 1
            return @{
                index = $localAddress.InterfaceIndex
                localAddress = $localAddress.IPAddress
                name = $profile.Name
                interface = $localAddress.InterfaceAlias
            }
        }
    } catch {}
    return $null
}

function Get-PublicRouterIdentity([string]$Info) {
    foreach ($field in @('modelname', 'device_model', 'devicemodel', 'modelnumber', 'model', 'devicename')) {
        if ($Info -match "(?i)<$field>\s*([A-Z][0-9]{3}[A-Z]{0,2}-[0-9A-Z]{2,10})\s*</$field>") {
            $model = $Matches[1]
            $profile = $vendorRouterProfiles | Where-Object { $_.model -eq $model } | Select-Object -First 1
            if ($profile) { $model = $profile.model }
            return @{ model = $model; vendor = [string]$profile.vendor; source = $field;
                      supportsControl = $profile.status -eq 'supportedConnector' }
        }
    }
    return $null
}

function Find-Router([string]$Address, [int]$RemotePort) {
    $router = @{ address = $Address; sshPort = $RemotePort; kind = 'unavailable' }
    if ($Demo) {
        $router.network = @{ name = 'شبكة تجريبية'; interface = 'Wi-Fi' }
        switch ($Address) {
            '192.168.8.1' {
                $router.kind = 'hilink'
                $router += Get-PublicRouterIdentity '<devicename>H168-383</devicename>'
            }
            '192.168.8.2' {
                $router.kind = 'hilink'
                $router += Get-PublicRouterIdentity '<modelname>B315s-936</modelname>'
            }
            '192.168.1.1' {
                $router.kind = 'hilink'
                $router += Get-PublicRouterIdentity '<devicename>H138-380</devicename>'
            }
            '192.168.50.2' {}
            '192.168.50.3' {}
            default { $router.kind = 'openwrt' }
        }
        return $router
    }
    $router.network = Get-RouterNetwork $Address
    $info = (Read-RouterPage $Address 'api/device/basic_information').body
    $identity = Get-PublicRouterIdentity $info
    if ($identity) {
        $router.kind = 'hilink'
        return $router + $identity
    }
    $page = (Read-RouterPage $Address 'cgi-bin/luci/').body
    if (Test-RouterSsh $Address $RemotePort) {
        if ($page -match '(?i)\b(?:OpenWrt|LuCI)\b') { $router.kind = 'openwrt' }
        else { $router.kind = 'ssh' }
    } elseif ($page -match '(?i)\b(?:OpenWrt|LuCI)\b') {
        $router.kind = 'openwrtNoSsh'
    }
    return $router
}

function Get-RouterCompatibility([hashtable]$Router) {
    $details = @{ web = 'unavailable'; ssh = 'unavailable' }
    if ($Demo) {
        $details.web = if ($Router.address -eq '192.168.50.3') { 'unavailable' } else { 'http' }
    } else {
        $http = Read-RouterPage $Router.address '' -StatusOnly
        if (($http.status -ge 200 -and $http.status -lt 400) -or $http.status -in @(401, 403)) {
            $details.web = 'http'
        } else {
            $https = Read-RouterPage $Router.address '' -Https -StatusOnly
            if (($https.status -ge 200 -and $https.status -lt 400) -or $https.status -in @(401, 403)) {
                $details.web = 'https'
            }
            elseif ($https.certificateUntrusted) { $details.web = 'untrustedHttps' }
        }
    }
    if ($Router.kind -in @('openwrt', 'ssh') -or
        ($Router.kind -eq 'hilink' -and -not $Demo -and (Test-RouterSsh $Router.address $Router.sshPort))) {
        $details.ssh = 'available'
    }
    return $details
}

function Set-JobState([string]$Path, [hashtable]$Info) {
    $file = Join-Path $Path 'state.json'
    $temporary = Join-Path $Path 'state.tmp'
    [IO.File]::WriteAllText($temporary, ($Info | ConvertTo-Json -Compress), $utf8)
    if ([IO.File]::Exists($file)) { [IO.File]::Replace($temporary, $file, [NullString]::Value) }
    else { [IO.File]::Move($temporary, $file) }
}

if ($Worker) {
    if (-not (Test-RouterAddress $RouterAddress) -or $SshPort -notin (1..65535) -or
        -not (Test-Path -LiteralPath $JobPath -PathType Container)) { exit 1 }
    $failed = $false
    try {
        $ssh = Join-Path $env:WINDIR 'System32\OpenSSH\ssh.exe'
        $scp = Join-Path $env:WINDIR 'System32\OpenSSH\scp.exe'
        if (-not (Test-Path -LiteralPath $ssh) -or -not (Test-Path -LiteralPath $scp)) {
            Set-JobState $JobPath @{ phase = 'sshMissing' }
            exit 1
        }
        $target = "root@$RouterAddress"
        if ($VerifyOpenWrt) {
            Set-JobState $JobPath @{ phase = 'verifyingOpenWrt' }
            Write-Host 'Sign in to verify OpenWrt before copying setup files.'
            & $ssh -T -p $SshPort -o ConnectTimeout=10 $target 'test -f /etc/openwrt_release && command -v fw4 >/dev/null'
            if ($LASTEXITCODE -ne 0) {
                Set-JobState $JobPath @{ phase = 'openwrtVerificationFailed' }
                exit 1
            }
        }
        $folder = 'home-internet-' + [Guid]::NewGuid().ToString('N')
        $stage = Join-Path $JobPath $folder
        New-Item -Path $stage -ItemType Directory | Out-Null
        foreach ($file in @('control.py', 'familynito_content.py', 'install-openwrt.sh', 'install-from-computer.sh', 'home-internet.init', 'web')) {
            Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $stage -Recurse
        }
        Set-JobState $JobPath @{ phase = 'upload' }
        Write-Host "OpenWrt setup for $RouterAddress. Sign in with the router's root password if prompted."
        & $scp -O -P $SshPort -o ConnectTimeout=10 -r $stage "${target}:/tmp/"
        if ($LASTEXITCODE -ne 0) {
            Set-JobState $JobPath @{ phase = 'connectionFailed' }
            exit 1
        }
        Set-JobState $JobPath @{ phase = 'installing' }
        Write-Host 'Sign in again if prompted. Keep the new admin password shown after the first install.'
        $result = @{ phase = 'installFailed' }
        $reportedAddress = $null
        $certificate = $null
        $remote = 'sh /tmp/{0}/install-from-computer.sh; result=$?; rm -f /tmp/{0}/control.py /tmp/{0}/familynito_content.py /tmp/{0}/*.sh /tmp/{0}/home-internet.init /tmp/{0}/web/app.js /tmp/{0}/web/style.css /tmp/{0}/web/index.html; rmdir /tmp/{0}/web /tmp/{0}; exit $result' -f $folder
        & $ssh -T -p $SshPort -o ConnectTimeout=10 $target $remote | ForEach-Object {
            if ($_ -match '^HOME_ADDRESS=(.+)$') { $reportedAddress = $Matches[1].Trim() }
            elseif ($_ -match '^HOME_CA=([A-Za-z0-9+/=]+)$') { $certificate = $Matches[1] }
            elseif ($_ -eq 'HOME_UNSUPPORTED') { $result.phase = 'unsupported' }
            elseif ($_ -eq 'HOME_OFFLOADING') { $result.phase = 'offloading' }
            elseif ($_ -eq 'HOME_DEPENDENCIES') { Set-JobState $JobPath @{ phase = 'dependencies' } }
            else { Write-Host $_ }
        }
        if ($LASTEXITCODE -eq 0 -and $reportedAddress -and (Test-RouterAddress $reportedAddress) -and $certificate) {
            [IO.File]::WriteAllBytes((Join-Path $JobPath 'phone-ca.crt'), [Convert]::FromBase64String($certificate))
            $result = @{ phase = 'ready'; routerUrl = "https://${reportedAddress}:8443/" }
        } else {
            $failed = $true
        }
        Set-JobState $JobPath $result
    } catch {
        $failed = $true
        Set-JobState $JobPath @{ phase = 'installFailed' }
        Write-Host $_.Exception.Message
    } finally {
        [void](Read-Host 'Press Enter to close this setup window')
    }
    if ($failed) { exit 1 }
    exit 0
}

$setupSessionFile = $null
$setupInstance = [Guid]::NewGuid().ToString('N')
if (-not $Demo -and -not $NoBrowser) {
    $setupDirectory = Join-Path $env:LOCALAPPDATA 'MawaeedAlNet'
    [void][IO.Directory]::CreateDirectory($setupDirectory)
    $setupSessionFile = Join-Path $setupDirectory 'setup-session.json'
    try {
        $previous = [IO.File]::ReadAllText($setupSessionFile) | ConvertFrom-Json
        if ($previous.folder -eq $PSScriptRoot -and $previous.port -in (1..65535) -and $previous.instance -match '^[a-f0-9]{32}$') {
            $previousOrigin = "http://127.0.0.1:$($previous.port)"
            $health = [Net.HttpWebRequest]::Create("$previousOrigin/health")
            $health.Timeout = 1200
            $health.Proxy = $null
            $health.AllowAutoRedirect = $false
            $reply = $health.GetResponse()
            try {
                $reader = [IO.StreamReader]::new($reply.GetResponseStream())
                try {
                    $buffer = [char[]]::new(33)
                    $count = $reader.ReadBlock($buffer, 0, $buffer.Length)
                    $instance = [string]::new($buffer, 0, $count)
                } finally { $reader.Dispose() }
            } finally { $reply.Dispose() }
            if ($instance -eq $previous.instance) {
                Start-Process "$previousOrigin/"
                exit 0
            }
        }
    } catch {}
}

$gateway = ''
if (-not $Demo) {
    try {
        $route = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction Stop |
            Where-Object { Test-RouterAddress $_.NextHop } |
            Sort-Object { $_.RouteMetric + $_.InterfaceMetric } |
            Select-Object -First 1
        if ($route) { $gateway = $route.NextHop }
    } catch {}
}
if ($Demo) { $gateway = '192.168.50.1' }

if ($Port -eq 0) {
    $probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $probe.Start()
    try { $Port = $probe.LocalEndpoint.Port } finally { $probe.Stop() }
}
$origin = "http://127.0.0.1:$Port"
$listener = [Net.HttpListener]::new()
$listener.Prefixes.Add("$origin/")
$listener.Start()
$active = $null
$activeConnector = $false
$job = $null
$session = $null
$demoResult = $null
$router = $null
$savedUrl = $null
$openedUrl = $null
$nextPageCheck = [DateTime]::MinValue

function Write-Response($Context, [int]$Status, [string]$Mime, [byte[]]$Bytes) {
    $response = $Context.Response
    $response.StatusCode = $Status
    $response.ContentType = $Mime
    $response.Headers['Cache-Control'] = 'no-store'
    $response.Headers['Referrer-Policy'] = 'no-referrer'
    $response.Headers['X-Content-Type-Options'] = 'nosniff'
    $response.Headers['Content-Security-Policy'] = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    $response.ContentLength64 = $Bytes.Length
    $response.OutputStream.Write($Bytes, 0, $Bytes.Length)
}

function Write-Json($Context, [int]$Status, [hashtable]$Data) {
    Write-Response $Context $Status 'application/json; charset=utf-8' ($utf8.GetBytes(($Data | ConvertTo-Json -Compress)))
}

function Read-Job {
    if ($Demo -and $demoResult) { return $demoResult }
    if (-not $job) { return @{ phase = 'idle' } }
    $file = Join-Path $job 'state.json'
    if ([IO.File]::Exists($file)) {
        $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
        $stream = [IO.File]::Open($file, [IO.FileMode]::Open, [IO.FileAccess]::Read, $share)
        $reader = [IO.StreamReader]::new($stream)
        try { $data = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
        $running = $active -and -not $active.HasExited
        if ($data.phase -notin @('verifyingOpenWrt', 'upload', 'installing', 'dependencies', 'huaweiStarting', 'huaweiReady', 'huaweiStopping') -or $running) {
            $result = @{ phase = $data.phase }
            if ($data.routerUrl) { $result.routerUrl = $data.routerUrl }
            if ($data.phoneUrl) { $result.phoneUrl = $data.phoneUrl }
            if ($data.phase -eq 'huaweiReady' -and $data.launchUrl) { $result.launchUrl = $data.launchUrl }
            if ($data.phase -eq 'huaweiFailed' -and $data.detail) { $result.detail = $data.detail }
            return $result
        }
        if ($activeConnector) {
            if ($data.phase -in @('huaweiReady', 'huaweiStopping')) { return @{ phase = 'huaweiStopped' } }
            return @{ phase = 'huaweiFailed' }
        }
    }
    if ($active -and $active.HasExited) { return @{ phase = 'connectionFailed' } }
    return @{ phase = 'starting' }
}

function Start-RouterConnector([string]$Python, [hashtable]$Router, [string]$Mac, [string]$RemoteHost,
                               [string]$Path, [string]$Username, [string]$Password) {
    $data = Join-Path $env:LOCALAPPDATA "MawaeedAlNet/Huawei-$($Router.model)"
    $script = Join-Path $PSScriptRoot 'huawei_connector.py'
    $stateFile = Join-Path $Path 'state.json'
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $Python
    $info.WorkingDirectory = $PSScriptRoot
    $info.Arguments = "-B `"$script`" --router $($Router.address) --model $($Router.model) --protected-mac $Mac --state-dir `"$data`" --job-state `"$stateFile`" --credentials-stdin"
    if ($RemoteHost) { $info.Arguments += " --public-host $RemoteHost" }
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    Set-JobState $Path @{ phase = 'huaweiStarting' }
    $worker = $null
    try {
        $worker = [Diagnostics.Process]::Start($info)
        $credentials = @{ username = $Username; password = $Password } | ConvertTo-Json -Compress
        $worker.StandardInput.WriteLine([Convert]::ToBase64String($utf8.GetBytes($credentials)))
        $worker.StandardInput.Flush()
        return $worker
    } catch {
        if ($worker) {
            $worker.StandardInput.Close()
            $worker.Dispose()
        }
        Set-JobState $Path @{ phase = 'huaweiFailed' }
        throw
    }
}

function Save-MainPage([string]$Url, [string]$Desktop) {
    if (-not [IO.Directory]::Exists($Desktop)) { return $false }
    $shortcut = Join-Path $Desktop 'مواعيد النت.url'
    try {
        [IO.File]::WriteAllText($shortcut, "[InternetShortcut]`r`nURL=$Url`r`n", [Text.Encoding]::ASCII)
        return $true
    } catch {
        Write-Warning $_.Exception.Message
        return $false
    }
}

function Test-MainPage([string]$Url) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $probe = [Net.HttpWebRequest]::Create($Url)
    $probe.Timeout = 1800
    $probe.Proxy = $null
    $probe.AllowAutoRedirect = $false
    try {
        $answer = $probe.GetResponse()
        try { return $false } finally { $answer.Dispose() }
    } catch [Net.WebException] {
        $answer = $_.Exception.Response
        if (-not $answer) { return $false }
        try {
            return $answer.StatusCode -eq [Net.HttpStatusCode]::Unauthorized -and
                $answer.Headers['WWW-Authenticate'] -like 'Basic realm="Home Internet Admin"*'
        } finally { $answer.Dispose() }
    }
}

try {
    if ($setupSessionFile) {
        $sessionInfo = @{ folder = $PSScriptRoot; port = $Port; instance = $setupInstance }
        [IO.File]::WriteAllText($setupSessionFile, ($sessionInfo | ConvertTo-Json -Compress), $utf8)
    }
    Write-Host "Setup page: $origin/"
    Write-Host 'Keep this window open until setup is complete.'
    if (-not $NoBrowser) { Start-Process "$origin/" }
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        try {
            $request = $context.Request
            if ($request.UserHostName -ne "127.0.0.1:$Port" -or -not [Net.IPAddress]::IsLoopback($request.RemoteEndPoint.Address)) {
                Write-Json $context 403 @{ error = 'localOnly' }
                continue
            }
            $path = $request.Url.AbsolutePath
            if ($request.HttpMethod -eq 'GET' -and $path -eq '/health') {
                Write-Response $context 200 'text/plain; charset=utf-8' ($utf8.GetBytes($setupInstance))
            } elseif ($request.HttpMethod -eq 'GET' -and $path -eq '/api/state') {
                $state = Read-Job
                $state.gateway = $gateway
                $state.demo = [bool]$Demo
                $state.router = $router
                if ($state.phase -in @('ready', 'huaweiReady') -and -not $Demo) {
                    $url = $state.routerUrl
                    if ($state.phase -eq 'ready' -and $savedUrl -ne $url) {
                        $desktop = [Environment]::GetFolderPath('DesktopDirectory')
                        if (Save-MainPage $url $desktop) { $savedUrl = $url }
                    }
                    if (-not $NoBrowser -and $openedUrl -ne $url -and [DateTime]::UtcNow -ge $nextPageCheck) {
                        $nextPageCheck = [DateTime]::UtcNow.AddSeconds(4)
                        if (Test-MainPage $url) {
                            try {
                                $launchTarget = if ($state.launchUrl) { $state.launchUrl } else { $url }
                                Start-Process $launchTarget
                                $openedUrl = $url
                            } catch { Write-Warning $_.Exception.Message }
                        }
                    }
                    $state.shortcutSaved = $savedUrl -eq $url
                    $state.mainOpened = $openedUrl -eq $url
                }
                Write-Json $context 200 $state
            } elseif ($request.HttpMethod -eq 'POST' -and $path -eq '/api/stop') {
                if ($request.Headers['Origin'] -ne $origin -or $request.Headers['X-Home-Setup'] -ne '1' -or
                    $request.ContentType -ne 'application/json' -or $request.ContentLength64 -gt 0) {
                    Write-Json $context 403 @{ error = 'localOnly' }
                    continue
                }
                if ($Demo -and (Read-Job).phase -eq 'huaweiReady') {
                    $demoResult = @{ phase = 'huaweiStopped' }
                    Write-Json $context 200 $demoResult
                    continue
                }
                if (-not $activeConnector -or -not $active -or (Read-Job).phase -ne 'huaweiReady') {
                    Write-Json $context 409 @{ error = 'stopFailed' }
                    continue
                }
                Set-JobState $job @{ phase = 'huaweiStopping' }
                $active.StandardInput.Close()
                Write-Json $context 202 @{ phase = 'huaweiStopping' }
            } elseif ($request.HttpMethod -eq 'POST' -and $path -in @('/api/catalog', '/api/discover', '/api/diagnose', '/api/install')) {
                if ($request.Headers['Origin'] -ne $origin -or $request.Headers['X-Home-Setup'] -ne '1' -or
                    $request.ContentType -ne 'application/json' -or $request.ContentLength64 -notin (1..4096)) {
                    Write-Json $context 403 @{ error = 'localOnly' }
                    continue
                }
                if ($path -ne '/api/catalog' -and (Read-Job).phase -in @('starting', 'verifyingOpenWrt', 'upload', 'installing', 'dependencies', 'huaweiStarting', 'huaweiStopping')) {
                    Write-Json $context 409 @{ error = 'busy' }
                    continue
                }
                $reader = [IO.StreamReader]::new($request.InputStream, $utf8)
                try { $inputData = $reader.ReadToEnd() | ConvertFrom-Json -ErrorAction Stop }
                catch { Write-Json $context 400 @{ error = 'invalidAddress' }; continue }
                finally { $reader.Dispose() }
                if ($path -eq '/api/catalog') {
                    if ($inputData.query -isnot [string] -or $inputData.query.Trim().Length -notin (2..120)) {
                        Write-Json $context 400 @{ error = 'invalidQuery' }
                    } else {
                        try { $result = Find-CatalogRouter $inputData.query }
                        catch { Write-Json $context 500 @{ error = 'catalogUnavailable' }; continue }
                        Write-Json $context 200 $result
                    }
                    continue
                }
                $address = [string]$inputData.address
                if (-not (Test-RouterAddress $address)) {
                    Write-Json $context 400 @{ error = 'invalidAddress' }
                    continue
                }
                $remotePort = 0
                if (-not [int]::TryParse([string]$inputData.sshPort, [ref]$remotePort) -or
                    $remotePort -lt 1 -or $remotePort -gt 65535) {
                    Write-Json $context 400 @{ error = 'invalidPort' }
                    continue
                }
                if ($path -in @('/api/discover', '/api/diagnose')) {
                    $router = Find-Router $address $remotePort
                    if ($path -eq '/api/diagnose') {
                        $router.compatibility = Get-RouterCompatibility $router
                        if ($router.kind -eq 'unavailable' -and $router.compatibility.web -ne 'unavailable') {
                            $router.kind = 'unrecognized'
                        }
                    }
                    Write-Json $context 200 $router
                    continue
                }
                $huaweiRouter = $router.kind -eq 'hilink' -and $router.supportsControl
                if (-not $router -or $router.address -ne $address -or $router.sshPort -ne $remotePort -or
                    (-not $huaweiRouter -and $router.kind -notin @('openwrt', 'ssh'))) {
                    Write-Json $context 409 @{ error = 'routerNotReady' }
                    continue
                }
                if (-not $Demo -and $router.network) {
                    $now = Get-RouterNetwork $address
                    if (-not $now -or $now.index -ne $router.network.index -or
                        $now.localAddress -ne $router.network.localAddress -or $now.name -ne $router.network.name) {
                        $router = $null
                        Write-Json $context 409 @{ error = 'networkChanged' }
                        continue
                    }
                }
                if ($huaweiRouter) {
                    if ($inputData.password -isnot [string] -or -not $inputData.password.Length) {
                        Write-Json $context 400 @{ error = 'missingCredentials' }
                        continue
                    }
                    $username = ([string]$inputData.username).Trim()
                    if (-not $username) { $username = 'admin' }
                    if (($null -ne $inputData.username -and $inputData.username -isnot [string]) -or
                        $username.Length -gt 64 -or $inputData.password.Length -gt 256 -or
                        $username -match '[\x00-\x1F\x7F]' -or $inputData.password -match '[\x00-\x1F\x7F]') {
                        Write-Json $context 400 @{ error = 'invalidCredentials' }
                        continue
                    }
                }
                if ($Demo) {
                    $demoResult = if ($huaweiRouter) {
                        @{ phase = 'huaweiReady'; routerUrl = 'http://127.0.0.1:8767/' }
                    } else { @{ phase = 'ready'; routerUrl = "https://${address}:8443/" } }
                    Write-Json $context 200 $demoResult
                    continue
                }
                if ($huaweiRouter) {
                    if ((Read-Job).phase -eq 'huaweiReady' -or (Test-MainPage 'http://127.0.0.1:8767/')) {
                        Write-Json $context 409 @{ error = 'connectorAlreadyRunning' }
                        continue
                    }
                    $remoteHost = ([string]$inputData.publicHost).Trim().ToLowerInvariant()
                    if ($remoteHost -and ($remoteHost.Length -gt 253 -or $remoteHost.EndsWith('.local') -or
                        $remoteHost -notmatch '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$')) {
                        Write-Json $context 400 @{ error = 'invalidPublicHost' }
                        continue
                    }
                    $adapter = Get-NetAdapter -ErrorAction SilentlyContinue |
                        Where-Object { $_.InterfaceIndex -eq $router.network.index } | Select-Object -First 1
                    $mac = [string]$adapter.MacAddress
                    if ($mac -notmatch '^(?:[A-Fa-f0-9]{2}[:-]){5}[A-Fa-f0-9]{2}$') {
                        Write-Json $context 409 @{ error = 'adapterUnavailable' }
                        continue
                    }
                    $python = Join-Path $PSScriptRoot 'python/python.exe'
                    if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
                        Write-Json $context 409 @{ error = 'huaweiRuntimeMissing' }
                        continue
                    }
                }
                if (-not $session) {
                    $session = Join-Path ([IO.Path]::GetTempPath()) ('home-internet-setup-' + [Guid]::NewGuid().ToString('N'))
                }
                $job = Join-Path $session ([Guid]::NewGuid().ToString('N'))
                New-Item -Path $job -ItemType Directory -Force | Out-Null
                $openedUrl = $null
                $nextPageCheck = [DateTime]::MinValue
                $activeConnector = $huaweiRouter
                if ($activeConnector) {
                    try {
                        $active = Start-RouterConnector $python $router $mac $remoteHost $job $username $inputData.password
                    } finally {
                        $inputData.password = $null
                    }
                } else {
                    $powershell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
                    $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Worker -RouterAddress $address -SshPort $remotePort -JobPath `"$job`""
                    if ($router.kind -eq 'ssh') { $arguments += ' -VerifyOpenWrt' }
                    $active = Start-Process -FilePath $powershell -ArgumentList $arguments -WindowStyle Normal -PassThru
                }
                Write-Json $context 202 @{ phase = 'starting' }
            } elseif ($request.HttpMethod -eq 'GET' -and $path -eq '/certificate' -and $job -and (Read-Job).phase -eq 'ready') {
                $context.Response.Headers['Content-Disposition'] = 'attachment; filename="phone-ca.crt"'
                Write-Response $context 200 'application/x-x509-ca-cert' ([IO.File]::ReadAllBytes((Join-Path $job 'phone-ca.crt')))
            } elseif ($request.HttpMethod -eq 'GET' -and $path -in @('/', '/setup.js', '/style.css')) {
                $file = switch ($path) {
                    '/' { @('setup-web/index.html', 'text/html') }
                    '/setup.js' { @('setup-web/setup.js', 'text/javascript') }
                    '/style.css' { @('web/style.css', 'text/css') }
                }
                Write-Response $context 200 "$($file[1]); charset=utf-8" ([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot $file[0])))
            } else {
                Write-Json $context 404 @{ error = 'notFound' }
            }
        } catch {
            try { Write-Json $context 500 @{ error = 'setupFailed' } } catch {}
            Write-Warning $_.Exception.Message
        } finally {
            $context.Response.Close()
        }
    }
} finally {
    $listener.Close()
    if ($activeConnector -and $active -and -not $active.HasExited) { $active.StandardInput.Close() }
    if ($setupSessionFile) {
        try {
            $recorded = [IO.File]::ReadAllText($setupSessionFile) | ConvertFrom-Json
            if ($recorded.instance -eq $setupInstance) { [IO.File]::Delete($setupSessionFile) }
        } catch {}
    }
}
