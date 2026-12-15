$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

function Out-Unavailable([string]$reason) {
    @{ status = 'unavailable'; reason = $reason } | ConvertTo-Json -Compress
}

function Test-SameNetwork([string]$address, [int]$prefix, [string]$gateway) {
    try {
        $a = [BitConverter]::ToUInt32(([Net.IPAddress]::Parse($address)).GetAddressBytes()[3..0], 0)
        $g = [BitConverter]::ToUInt32(([Net.IPAddress]::Parse($gateway)).GetAddressBytes()[3..0], 0)
        $mask = [uint32]([math]::Pow(2, 32) - [math]::Pow(2, 32 - [math]::Min([math]::Max($prefix, 0), 32)))
        return (($a -band $mask) -eq ($g -band $mask))
    } catch { return $false }
}

try {
    # كل المنافذ الفعلية (واي فاي أو سلك) التي لها بوابة افتراضية، مرتبة بالأولوية.
    $routes = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 -PolicyStore ActiveStore |
        Where-Object NextHop -ne '0.0.0.0' |
        ForEach-Object {
            $route = $_
            $adapter = Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue
            $interface = Get-NetIPInterface -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue
            $virtual = $adapter.InterfaceDescription -match 'Virtual|VPN|TAP|Tunnel|Hyper-V|VMware|VirtualBox|Tailscale|WireGuard|Loopback'
            if ($adapter -and $adapter.Status -eq 'Up' -and $null -ne $interface -and !$virtual) {
                [pscustomobject]@{ Index = $route.InterfaceIndex; Gateway = $route.NextHop
                    Cost = $route.RouteMetric + $interface.InterfaceMetric; Hardware = [bool]$adapter.HardwareInterface }
            }
        } | Sort-Object @{ Expression = 'Hardware'; Descending = $true }, Cost)
    if (!$routes.Count) { Out-Unavailable 'noRoute'; exit 0 }
    $picked = $null
    foreach ($route in $routes) {
        $addresses = @(Get-NetIPAddress -InterfaceIndex $route.Index -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.AddressState -eq 'Preferred' -and !$_.SkipAsSource -and (Test-SameNetwork $_.IPAddress $_.PrefixLength $route.Gateway) })
        if ($addresses.Count -ge 1) { $picked = @{ route = $route; address = $addresses[0] }; break }
    }
    if (!$picked) { Out-Unavailable 'addresses'; exit 0 }
    $route = $picked.route
    $neighbors = @(Get-NetNeighbor -InterfaceIndex $route.Index -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.State -in @('Reachable', 'Stale', 'Delay', 'Probe', 'Permanent') -and $_.IPAddress -ne $route.Gateway } |
        ForEach-Object { @{ mac = $_.LinkLayerAddress; address = $_.IPAddress } })
    $dns = @(Get-DnsClientServerAddress -InterfaceIndex $route.Index -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        ForEach-Object { $_.ServerAddresses })
    @{ status = 'available'; address = $picked.address.IPAddress; prefixLength = [int]$picked.address.PrefixLength;
        gateway = $route.Gateway; servers = $dns; devices = $neighbors } | ConvertTo-Json -Depth 4 -Compress
} catch {
    Out-Unavailable 'error'
}
