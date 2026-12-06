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
Get-AppxPackage -ErrorAction SilentlyContinue |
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
        [pscustomobject]@{ name = $name; path = $path; iconPng = $icons[$path]; system = $system }
    }
}

ConvertTo-Json -InputObject @($applications | Sort-Object name, path -Unique) -Compress
