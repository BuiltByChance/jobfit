#requires -Version 5.1
# Optional Windows check. Reads file metadata and signature status, never starts either EXE.
[CmdletBinding()]
param(
    [string]$DriverPath,
    [string]$BrowserPath
)
$ErrorActionPreference = 'Stop'

function Get-EdgeFileInfo {
    param([string]$Path, [string]$OriginalName)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "File not found: $Path. Provide the installed executable's full path."
    }
    $file = Get-Item -LiteralPath $Path
    $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
    if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate) {
        throw "Windows could not verify the signature on $($file.Name). Status: $($signature.Status)."
    }
    $publisher = $signature.SignerCertificate.GetNameInfo(
        [System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
    if ($publisher -ne 'Microsoft Corporation') {
        throw "Unexpected signer for $($file.Name): $publisher."
    }
    $info = $file.VersionInfo
    if ($info.OriginalFilename -ne $OriginalName) {
        throw "Expected $OriginalName. Signed file identifies itself as $($info.OriginalFilename)."
    }
    $parts = [regex]::Match($info.ProductVersion, '^(\d+\.\d+\.\d+)\.\d+\b')
    if (-not $parts.Success) {
        throw "Could not read the four-part version of $($file.Name)."
    }
    [PSCustomObject]@{
        Version = $parts.Value
        Build = $parts.Groups[1].Value
        Signer = $publisher
        Signature = $signature.Status.ToString()
    }
}

if (-not $DriverPath) {
    $DriverPath = Join-Path $PSScriptRoot '..\work\qa-tools\edge\msedgedriver.exe'
}
if (-not $BrowserPath) {
    $x86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
    foreach ($base in @($x86, $env:ProgramFiles, $env:LOCALAPPDATA)) {
        if (-not $base) { continue }
        $candidate = Join-Path $base 'Microsoft\Edge\Application\msedge.exe'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            $BrowserPath = $candidate
            break
        }
    }
    if (-not $BrowserPath) {
        throw 'No stable Edge installation found. Specify -BrowserPath with the path of msedge.exe.'
    }
}

$browser = Get-EdgeFileInfo -Path $BrowserPath -OriginalName 'msedge.exe'
$driver = Get-EdgeFileInfo -Path $DriverPath -OriginalName 'msedgedriver.exe'
if ($driver.Build -ne $browser.Build) {
    throw "Edge $($browser.Version) and WebDriver $($driver.Version) differ. Use WebDriver $($browser.Build).x."
}
[PSCustomObject]@{
    EdgeVersion = $browser.Version
    DriverVersion = $driver.Version
    MatchingBuild = $driver.Build
    EdgeSignature = $browser.Signature
    DriverSignature = $driver.Signature
    DriverPublisher = $driver.Signer
}
