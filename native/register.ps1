param(
    [ValidatePattern('^[a-p]{32}$')][string]$ExtensionId,
    [switch]$BuildOnly,
    [switch]$Unregister
)
$ErrorActionPreference = 'Stop'
$name = 'local.search_gpt.panel'
$key = "HKCU:\Software\Chromium\NativeMessagingHosts\$name"
$file = Join-Path $PSScriptRoot 'host.json'
if ($BuildOnly -and $Unregister) { throw 'Choose either BuildOnly or Unregister.' }
if (-not $BuildOnly -and (Test-Path -LiteralPath $key)) {
    $old = (Get-Item -LiteralPath $key).GetValue('')
    if ($old -and $old -ne $file) { throw 'Another installation already owns this native host.' }
    if ($Unregister -and $old -eq $file) {
        Remove-Item -LiteralPath $key -ErrorAction Stop
        Write-Output 'Native host disconnected.'
    }
}
if ($Unregister) { return }
if (-not $ExtensionId) { throw 'Pass -ExtensionId with the ID from browser://extensions/' }
$python = (& python.exe -I -B -c "import sys,win32event,win32crypt,jwt,requests,cryptography;assert hasattr(jwt,'PyJWK');print(sys.executable)")
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $python)) {throw 'Python 3 with PyJWT, cryptography, requests and pywin32 required.'}
$origin = "chrome-extension://$ExtensionId/"
$exe = Join-Path $PSScriptRoot 'PanelHost.exe'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$defines = Join-Path $PSScriptRoot 'Paths.g.cs'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[IO.File]::WriteAllText($defines, ('static class Paths { internal const string Python = @"' + $python + '"; internal const string Origin = "' + $origin + '"; }'), $utf8)
try {
    & $csc /nologo /target:exe /optimize+ /codepage:65001 "/out:$exe" (Join-Path $PSScriptRoot 'Host.cs') $defines
    if ($LASTEXITCODE -ne 0) {throw 'Could not build PanelHost.exe'}
} finally {
    Remove-Item -LiteralPath $defines
}
$manifest = [ordered]@{name=$name; description='GLINT AI Side Panel'; path=$exe; type='stdio'; allowed_origins=@($origin)}
[IO.File]::WriteAllText($file, ($manifest | ConvertTo-Json), $utf8)
if ($BuildOnly) {return}
New-Item -Path $key -Force | Out-Null
Set-Item -LiteralPath $key -Value $file
Write-Output "Registered $key for $origin"
