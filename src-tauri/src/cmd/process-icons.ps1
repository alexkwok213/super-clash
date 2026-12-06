Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class SuperClashProcessIcon {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern uint ExtractIconExW(string file, int index, out IntPtr large, IntPtr small, uint count);

    [DllImport("user32.dll", ExactSpelling = true)]
    public static extern bool DestroyIcon(IntPtr icon);
}
'@

function Read-ProcessIcon([string]$path) {
    $handle = [IntPtr]::Zero
    $icon = $null
    try {
        # ExtractIconExW reports missing resources instead of substituting a generic executable icon.
        if ([SuperClashProcessIcon]::ExtractIconExW($path, 0, [ref]$handle, [IntPtr]::Zero, 1) -ne 1 -or
            $handle -eq [IntPtr]::Zero) { return $null }

        $icon = [System.Drawing.Icon]::FromHandle($handle)
        return ConvertTo-ApplicationIconPng $icon
    } catch {
        return $null
    } finally {
        if ($icon) { $icon.Dispose() }
        if ($handle -ne [IntPtr]::Zero) { [void][SuperClashProcessIcon]::DestroyIcon($handle) }
    }
}

$icons = [ordered]@{}
foreach ($path in (ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd()))) {
    $icons[$path] = Read-ProcessIcon $path
}
ConvertTo-Json -InputObject $icons -Compress
