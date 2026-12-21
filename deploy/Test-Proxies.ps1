#requires -Version 7.4
# Loopback-only integration check for Docker Desktop on Windows.
[CmdletBinding()]
param([ValidateSet('nginx', 'caddy', 'both')][string]$Proxy = 'both')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$web = Join-Path $root 'jobfit-frontend'
if (!(Test-Path -LiteralPath "$root/jobfit-backend/target/web/jobfit.jar")) {
    throw 'Build JobFit with Build-JobFit.cmd before testing the proxies.'
}
$checks = if ($Proxy -eq 'both') { 'nginx', 'caddy' } else { $Proxy }
$images = @{nginx='nginx:stable-alpine'; caddy='caddy:2-alpine'}
$ports = @{nginx=18443; caddy=18444}
$run = [Guid]::NewGuid().ToString('N')
$folder = Join-Path $root "work/proxy-test-$run"
$null = New-Item -Path $folder -ItemType Directory
$originalProxy = $env:JOBFIT_E2E_PROXY

function Write-ProxyFixture {
    param([string]$Name, [string]$Content)
    $text = $Content.Replace("`r`n", "`n").TrimEnd() + "`n"
    Set-Content -LiteralPath (Join-Path $folder $Name) -Value $text -Encoding utf8NoBOM -NoNewline
}
Push-Location -LiteralPath $web
try {
    # Short-lived test certificate. Never installed in the operating system's trust store.
    $key = [System.Security.Cryptography.RSA]::Create(2048)
    $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
        'CN=localhost', $key, [System.Security.Cryptography.HashAlgorithmName]::SHA256,
        [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $san = [System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $san.AddIpAddress([System.Net.IPAddress]::Loopback)
    $request.CertificateExtensions.Add($san.Build())
    $now = [DateTimeOffset]::UtcNow
    $cert = $request.CreateSelfSigned($now.AddMinutes(-2), $now.AddHours(1))
    Write-ProxyFixture 'fullchain.pem' $cert.ExportCertificatePem()
    Write-ProxyFixture 'privkey.pem' $key.ExportPkcs8PrivateKeyPem()

    foreach ($kind in $checks) {
        $nginx = $kind -eq 'nginx'
        $source = if ($nginx) { 'jobfit.nginx.conf' } else { 'Caddyfile' }
        $target = if ($nginx) { '/etc/nginx/conf.d/default.conf' } else { '/etc/caddy/Caddyfile' }
        $config = Get-Content -Raw -Encoding utf8 -LiteralPath (Join-Path $PSScriptRoot $source)
        $config = $config.Replace('127.0.0.1:8080', 'host.docker.internal:18081')
        if ($nginx) {
            $config = $config.Replace('jobs.example.com', '127.0.0.1')
        } else {
            $config = $config.Replace('jobs.example.com {', @'
{
	default_sni 127.0.0.1
}
https://127.0.0.1 {
	tls /etc/jobfit/tls/fullchain.pem /etc/jobfit/tls/privkey.pem
'@)
        }
        Write-ProxyFixture $source $config
        $argsList = @('--rm', '--pull=never',
            '--mount', "type=bind,source=$folder,target=/etc/jobfit/tls,readonly",
            '--mount', "type=bind,source=$folder/$source,target=$target,readonly")
        $image = $images[$kind]
        if ($nginx) {
            docker run @argsList --network none --add-host host.docker.internal:127.0.0.1 $image nginx -t
        } else {
            docker run @argsList --network none $image caddy validate --config $target --adapter caddyfile
        }
        if ($LASTEXITCODE -ne 0) { throw "$kind configuration check failed." }
        $container = docker run @argsList -d --publish "127.0.0.1:$($ports[$kind]):443" --name "jobfit-check-$kind-$run" $image
        if ($LASTEXITCODE -ne 0) { throw "$kind failed to start." }
        try {
            $env:JOBFIT_E2E_PROXY = $kind
            Write-Output "Testing JobFit via $kind with isolated H2 and TLS on loopback."
            node node_modules/@playwright/test/cli.js test --reporter=list
            if ($LASTEXITCODE -ne 0) { throw "$kind browser checks failed." }
        } finally {
            docker stop --time 3 $container | Out-Null
        }
    }
} finally {
    Pop-Location
    $env:JOBFIT_E2E_PROXY = $originalProxy
    if ($cert) { $cert.Dispose() }
    if ($key) { $key.Dispose() }
    foreach ($name in 'privkey.pem','fullchain.pem','Caddyfile','jobfit.nginx.conf') {
        $file = Join-Path $folder $name
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    [System.IO.Directory]::Delete($folder, $false)
}
