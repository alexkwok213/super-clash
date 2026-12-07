param(
    [Parameter(Mandatory = $true)]
    [string]$Installer,

    [Parameter(Mandatory = $true)]
    [string]$ReleaseNotes
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -Raw -LiteralPath (Join-Path $repoRoot 'package.json') | ConvertFrom-Json).version
$source = Get-Item -LiteralPath $Installer
if ($version -notmatch '^\d+\.\d+\.\d+$' -or $source.VersionInfo.ProductVersion -ne $version -or
    $source.Name -notmatch '_x64-setup\.exe$') {
    throw "Expected the Windows x64 installer for stable version $version."
}
$notes = (Get-Content -Raw -Encoding UTF8 -LiteralPath $ReleaseNotes).Trim()
if (!$notes) {
    throw 'Release notes are empty.'
}
if ((!$env:TAURI_SIGNING_PRIVATE_KEY -and !$env:TAURI_SIGNING_PRIVATE_KEY_PATH) -or !$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
    throw 'Set the Tauri updater signing key and its password before preparing a release.'
}

$assetName = "Super.Clash_${version}_x64-setup.exe"
$asset = Join-Path $source.DirectoryName $assetName
if ($asset -ne $source.FullName) {
    Copy-Item -LiteralPath $source.FullName -Destination $asset -Force
}

$tauriCli = Join-Path $repoRoot 'node_modules/@tauri-apps/cli/tauri.js'
node $tauriCli signer sign --app-version $version $asset
if ($LASTEXITCODE -ne 0) {
    throw 'Tauri could not sign the installer.'
}
$signature = (Get-Content -Raw -LiteralPath "$asset.sig").Trim()
$configPath = Join-Path $repoRoot 'src-tauri/tauri.windows.conf.json'
$pubkey = (Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json).plugins.updater.pubkey
$keyId = {
    param([string]$Encoded)
    $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Encoded))
    $bytes = [Convert]::FromBase64String(($text -split '\r?\n')[1])
    [BitConverter]::ToString($bytes, 2, 8)
}
if ((& $keyId $signature) -ne (& $keyId $pubkey)) {
    throw 'The installer was signed with a different key than the one embedded in Super Clash.'
}

$manifest = @{
    version = $version
    notes = $notes
    pub_date = [DateTimeOffset]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
    platforms = @{
        'windows-x86_64' = @{
            signature = $signature
            url = "https://github.com/alexkwok213/super-clash/releases/download/super-clash-$version/$assetName"
        }
    }
}
$manifestPath = Join-Path $source.DirectoryName 'latest.json'
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4))
Write-Output $asset, $manifestPath
