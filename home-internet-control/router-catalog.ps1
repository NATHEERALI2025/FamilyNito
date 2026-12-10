$script:vendorRouterProfiles = ConvertFrom-Json ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'router-profiles.json')))
$script:routerSearchEntries = $null

function ConvertTo-RouterSearchKey([string]$Text) {
    return ($Text.Normalize([Text.NormalizationForm]::FormKC).ToUpperInvariant() -replace '[^\p{L}\p{Nd}]', '')
}

function Get-RouterSearchGrams([string]$Key) {
    $grams = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    for ($index = 0; $index -le $Key.Length - 3; $index++) {
        [void]$grams.Add($Key.Substring($index, 3))
    }
    return ,$grams
}

function Initialize-RouterCatalog {
    if ($null -ne $script:routerSearchEntries) { return }
    $hardwareFile = Join-Path $PSScriptRoot 'openwrt-catalog.json'
    $hardware = ConvertFrom-Json ([IO.File]::ReadAllText($hardwareFile))
    $entries = if ($hardware.entries) { @($hardware.entries) } else { @($hardware) }
    $script:routerSearchEntries = @(
        foreach ($row in (@($script:vendorRouterProfiles) + $entries)) {
            if (-not $row.model) { continue }
            $keys = @(
                @($row.model, "$($row.model) $($row.revision)", "$($row.vendor) $($row.model)",
                  "$($row.vendor) $($row.model) $($row.revision)") + @($row.aliases) |
                    ForEach-Object { ConvertTo-RouterSearchKey $_ } | Where-Object { $_ } | Select-Object -Unique
            )
            @{
                row = @{model = $row.model; vendor = $row.vendor; revision = $row.revision;
                         status = $row.status; sourceUrl = $row.sourceUrl}
                keys = $keys
                modelGrams = Get-RouterSearchGrams (ConvertTo-RouterSearchKey $row.model)
            }
        }
    )
}

function Find-CatalogRouter([string]$Query) {
    $key = ConvertTo-RouterSearchKey $Query
    if ($key.Length -lt 2) { return @{ matches = @(); exact = $false } }
    Initialize-RouterCatalog
    $exact = @($script:routerSearchEntries | Where-Object { $key -cin $_.keys } | Select-Object -First 8)
    if ($exact.Count) {
        return @{ matches = @($exact | ForEach-Object { $_.row }); exact = $true }
    }

    $queryGrams = Get-RouterSearchGrams $key
    $suggestions = foreach ($entry in $script:routerSearchEntries) {
        $score = 0.0
        foreach ($candidate in $entry.keys) {
            if ($candidate.StartsWith($key, [StringComparison]::Ordinal)) { $score = 2.0; break }
            if ($key.Length -ge 4 -and $candidate.Contains($key)) { $score = 1.5 }
        }
        if (-not $score -and $queryGrams.Count -ge 3 -and $entry.modelGrams.Count -ge 3) {
            $common = 0
            foreach ($gram in $queryGrams) {
                if ($entry.modelGrams.Contains($gram)) { $common++ }
            }
            $score = (2.0 * $common) / ($queryGrams.Count + $entry.modelGrams.Count)
        }
        if ($score -ge 0.5) { [pscustomobject]@{ score = $score; row = $entry.row } }
    }
    $matches = @($suggestions | Sort-Object score -Descending | Select-Object -First 8 | ForEach-Object { $_.row })
    return @{ matches = $matches; exact = $false }
}
