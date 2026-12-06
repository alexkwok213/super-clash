$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing -ErrorAction SilentlyContinue

function ConvertTo-ApplicationIconPng([System.Drawing.Icon]$icon) {
    if ($null -eq $icon) { return $null }
    $bitmap = $stream = $null
    try {
        $bitmap = $icon.ToBitmap()
        $stream = [System.IO.MemoryStream]::new()
        $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
        return [Convert]::ToBase64String($stream.ToArray())
    } finally {
        if ($stream) { $stream.Dispose() }
        if ($bitmap) { $bitmap.Dispose() }
    }
}
