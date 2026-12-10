$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

try {
    $routes = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -AddressFamily IPv4 -PolicyStore ActiveStore |
        Where-Object NextHop -ne '0.0.0.0' |
        ForEach-Object {
            $route = $_
            $adapter = Get-NetAdapter -InterfaceIndex $route.InterfaceIndex -ErrorAction SilentlyContinue
            $interface = Get-NetIPInterface -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue
            if ($adapter.HardwareInterface -and $adapter.Status -eq 'Up' -and $null -ne $interface) {
                [pscustomobject]@{ Index = $route.InterfaceIndex; Gateway = $route.NextHop
                    Cost = $route.RouteMetric + $interface.InterfaceMetric }
            }
        } | Sort-Object Cost)
    if (!$routes.Count -or ($routes.Count -gt 1 -and $routes[0].Cost -eq $routes[1].Cost)) {
        '{"status":"unavailable"}'
        exit 0
    }
    $route = $routes[0]
    $addresses = @(Get-NetIPAddress -InterfaceIndex $route.Index -AddressFamily IPv4 |
        Where-Object { $_.AddressState -eq 'Preferred' -and !$_.SkipAsSource })
    if ($addresses.Count -ne 1) { '{"status":"unavailable"}'; exit 0 }
    $neighbors = @(Get-NetNeighbor -InterfaceIndex $route.Index -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.State -in @('Reachable', 'Stale', 'Delay', 'Probe', 'Permanent') -and $_.IPAddress -ne $route.Gateway } |
        ForEach-Object { @{ mac = $_.LinkLayerAddress; address = $_.IPAddress } })
    $dns = @(Get-DnsClientServerAddress -InterfaceIndex $route.Index -AddressFamily IPv4 |
        ForEach-Object { $_.ServerAddresses })
    @{ status = 'available'; address = $addresses[0].IPAddress; prefixLength = $addresses[0].PrefixLength;
        gateway = $route.Gateway; servers = $dns; devices = $neighbors } | ConvertTo-Json -Depth 4 -Compress
} catch {
    '{"status":"unavailable"}'
}
