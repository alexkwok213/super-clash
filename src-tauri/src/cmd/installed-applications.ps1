function Read-ApplicationIcon([string]$path) {
    $icon = $null
    try {
        $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($path)
        return ConvertTo-ApplicationIconPng $icon
    } catch {
        return $null
    } finally {
        if ($icon) { $icon.Dispose() }
    }
}

$shell = New-Object -ComObject Shell.Application
$folder = $shell.NameSpace('shell:AppsFolder')
if ($null -eq $folder) { throw 'Windows could not open the installed applications folder.' }

$systemPackages = @{}
$appxStore = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Appx\AppxAllUserStore'
# App provisioning and Windows inbox registrations are readable without elevation.
Get-ChildItem -LiteralPath "$appxStore\Applications", "$appxStore\InboxApplications" -ErrorAction SilentlyContinue |
    ForEach-Object { $systemPackages[($_.PSChildName -split '_', 2)[0]] = $true }
$appxPackages = @(Get-AppxPackage -ErrorAction SilentlyContinue)
$packagesByRoot = @{}
foreach ($package in $appxPackages) {
    if ($package.InstallLocation) { $packagesByRoot[$package.InstallLocation] = $package }
}
$appxPackages |
    Where-Object { $_.NonRemovable -or $_.SignatureKind -eq 'System' } |
    ForEach-Object { $systemPackages[$_.Name] = $true }

$systemDirectories = @($env:windir)
foreach ($root in @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ }) {
    foreach ($component in @('Hyper-V', 'Microsoft\Edge', 'Windows Defender', 'Windows Kits', 'Windows Media Player', 'Windows NT', 'WindowsPowerShell')) {
        $systemDirectories += Join-Path $root $component
    }
}

$manifests = @{}
$icons = @{}
$applications = foreach ($item in $folder.Items()) {
    $name = [string]$item.Name
    if ([string]::IsNullOrWhiteSpace($name) -or $name -match '^\s*(?:Uninstall(?:er\b|\b)|卸载|卸載|解除安裝)') { continue }

    $path = [string]$item.ExtendedProperty('System.Link.TargetParsingPath')
    $installPath = [string]$item.ExtendedProperty('System.AppUserModel.PackageInstallPath')
    $package = if ($installPath) { Split-Path -Path $installPath -Leaf } else { '' }
    if (-not $path) {
        $appId = ([string]$item.ExtendedProperty('System.AppUserModel.ID')).Split('!', 2)
        if (-not $installPath -or $appId.Count -ne 2) { continue }

        if (-not $manifests.ContainsKey($installPath)) {
            try {
                $manifests[$installPath] = Get-AppxPackageManifest -Package $package
            } catch {
                # A package can be removed while Windows is enumerating the folder.
                $manifests[$installPath] = $null
            }
        }

        $entry = $manifests[$installPath].Package.Applications.Application |
            Where-Object Id -EQ $appId[1] | Select-Object -First 1
        if (-not $entry.Executable) { continue }
        $path = Join-Path $installPath $entry.Executable
    }

    $path = [Environment]::ExpandEnvironmentVariables($path).Replace('/', '\')
    if ($path -match '^[a-z]:\\.*\.exe$') {
        $fileName = [IO.Path]::GetFileName($path)
        $arguments = [string]$item.ExtendedProperty('System.Link.Arguments')
        if ($fileName -match '^(?:uninst(?:all(?:er)?)?|unins\d+|bcuninstaller)\.exe$' -or
            ($fileName -eq 'msiexec.exe' -and $arguments -match '(?:^|\s)[/-](?:x(?=\s|\{|"|$)|uninstall\b)') -or
            $arguments -match '^\s*(?:--uninstall|/uninstall)(?:\s|$)') { continue }

        $system = $systemPackages.ContainsKey(($package -split '_', 2)[0])
        foreach ($directory in $systemDirectories) {
            if ($path.StartsWith($directory.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
                $system = $true
                break
            }
        }
        if (-not $skipApplicationIcons -and -not $icons.ContainsKey($path)) {
            $icons[$path] = Read-ApplicationIcon $path
        }
        [pscustomobject]@{ name = $name; path = $path; iconPng = $icons[$path]; system = $system; installRoot = $installPath; serviceRoots = @() }
    }
}

function Read-RegisteredExecutable([string]$command) {
    $command = [Environment]::ExpandEnvironmentVariables($command)
    if ($command -match '^\s*(?:"(?<binary>[a-z]:\\[^"]+\.exe)"|(?<binary>[a-z]:\\.+?\.exe)(?=\s|,|$))') { $Matches.binary }
}

$registeredProducts = @{}
$productByName = @{}
foreach ($key in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
    Get-ItemProperty -Path $key -ErrorAction SilentlyContinue | Where-Object {
        $_.DisplayName -and $_.Publisher -and $_.SystemComponent -ne 1
    } | ForEach-Object {
        $name = $_.DisplayName -replace ' \d+(?:\.\d+)+$'
        $productByName[$name] += @($_.Publisher)
        $root = [Environment]::ExpandEnvironmentVariables([string]$_.InstallLocation).Trim('"').Replace('/', '\').TrimEnd('\')
        if (-not $root) {
            $uninstaller = Read-RegisteredExecutable $_.UninstallString
            if ($uninstaller -match '\\(?:uninst(?:all)?|unins\d+)\.exe$' -and (Test-Path -LiteralPath $uninstaller -PathType Leaf)) {
                $root = [IO.Path]::GetDirectoryName($uninstaller)
            }
        }
        if ($root) { $registeredProducts[$root] += @($name) }
    }
}

$applications = @(foreach ($entries in ($applications | Group-Object path)) {
    $app = $entries.Group | Sort-Object name | Select-Object -First 1
    if (-not $app.system -and -not $app.installRoot) {
        $path = $app.path
        $registeredRoot = $registeredProducts.Keys | Where-Object {
            $path.StartsWith($_ + '\', [StringComparison]::OrdinalIgnoreCase)
        } | Sort-Object Length -Descending | Select-Object -First 1
        $product = if ($registeredRoot) { $registeredProducts[$registeredRoot] | Select-Object -Unique }
        if ($registeredRoot -and @($product).Count -eq 1) {
            $namedEntry = $entries.Group | Where-Object name -EQ $product | Select-Object -First 1
            if ($namedEntry) { $app = $namedEntry }
            $app.installRoot = $registeredRoot
        } else {
            $version = try { [Diagnostics.FileVersionInfo]::GetVersionInfo($path) } catch { $null }
            if ($version.ProductName -and $version.CompanyName -and $productByName[$version.ProductName] -contains $version.CompanyName) {
                $app.installRoot = [IO.Path]::GetDirectoryName($path)
            }
        }
    }
    $app
})

$services = @(Get-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\*' -ErrorAction SilentlyContinue | ForEach-Object {
    if (($_.Type -band 16) -eq 0 -or -not $_.ImagePath) { return }
    $binary = Read-RegisteredExecutable $_.ImagePath
    if ($binary) {
        $binary = [IO.Path]::GetFullPath($binary)
        [pscustomobject]@{ name = $_.PSChildName; displayName = $_.DisplayName; path = $binary; root = [IO.Path]::GetDirectoryName($binary) }
    }
})

foreach ($service in $services) {
    if (-not $service.path.StartsWith($env:ProgramData.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { continue }
    $id = ($service.name -replace '[^\p{L}\p{Nd}]').ToLowerInvariant()
    $product = $id -replace 'service$', ''
    if ($id -eq $product -or $product.Length -lt 4) { continue }
    $owners = @($applications | Where-Object { -not $_.system -and ($_.name -replace '[^\p{L}\p{Nd}]').ToLowerInvariant() -eq $product })
    if ($owners.Count -ne 1 -or -not (Test-Path -LiteralPath $service.path -PathType Leaf)) { continue }
    $root = $service.root
    if ((Split-Path $root -Leaf) -ieq 'bin') { $root = Split-Path $root -Parent }
    if (((Split-Path $root -Leaf) -replace '[^\p{L}\p{Nd}]').ToLowerInvariant() -ne $id) { continue }
    $owners[0].serviceRoots += $root
}

$serviceProducts = $services | Where-Object {
    $registeredProducts.ContainsKey($_.root) -or $packagesByRoot.ContainsKey($_.root) -or $_.name -in @('AndrowsSvr', 'GameInputRedistService', 'AUEPLauncher')
}
$backgroundApplications = foreach ($group in ($serviceProducts | Group-Object root)) {
    $service = @($group.Group | Sort-Object path -Unique)
    $package = $packagesByRoot[$group.Name]
    if ($package) {
        $packageServiceName = ($package.Name -split '\.')[-1]
        $packageService = @($service | Where-Object name -EQ $packageServiceName)
        if ($packageService.Count -eq 1) { $service = $packageService }
    }
    if ($service.Count -ne 1) { continue }
    $path = $service[0].path
    $root = $service[0].root
    $name = @($registeredProducts[$root] | Select-Object -Unique)
    if ($package -and $service[0].displayName -and $service[0].displayName -notlike '@*') {
        $name = @($service[0].displayName)
    }
    # Android shortcuts share this engine. Its registered service anchors the product independently.
    if ($service[0].name -eq 'AndrowsSvr' -and $path -match '\\Tencent\\Androws\\Application\\[\d.]+\\AndrowsSvr\.exe$') {
        $name = @('腾讯应用宝')
    }
    if ($service[0].name -eq 'GameInputRedistService' -and $path -match '\\Microsoft GameInput\\x64\\GameInputRedistService\.exe$' -and $productByName.ContainsKey('Microsoft GameInput')) {
        $name = @('Microsoft GameInput')
    }
    if ($service[0].name -eq 'AUEPLauncher' -and $path -match '\\AMD\\Performance Profile Client\\AUEPDU\.exe$' -and $service[0].displayName -eq 'AMD User Experience Program Data Uploader') {
        $name = @('AMD User Experience Program')
    }
    if ($name.Count -ne 1 -or -not $name[0] -or -not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
    if ($systemDirectories | Where-Object { $path.StartsWith($_.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) }) { continue }
    if ($applications | Where-Object { $_.path.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase) }) { continue }
    $icon = if (-not $skipApplicationIcons) { Read-ApplicationIcon $path } else { $null }
    [pscustomobject]@{ name = $name[0]; path = $path; iconPng = $icon; system = $false; backgroundService = $true }
}

ConvertTo-Json -InputObject @(@($applications) + @($backgroundApplications) | Where-Object { $_ } | Sort-Object name, path -Unique) -Compress
