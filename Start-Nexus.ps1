# Run from an operator terminal. The URL is a temporary administrator credential.
[CmdletBinding()]
param([switch]$PrintLink, [switch]$SkipBuild)

$ErrorActionPreference = "Stop"
$oldPath = $env:Path
Push-Location $PSScriptRoot
try {
    $docker = (Get-Command docker.exe -ErrorAction SilentlyContinue).Source
    if (-not $docker) {
        $docker = @(
            "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"
            "$env:ProgramFiles\Docker\Docker\resources\bin\docker.exe"
        ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (-not $docker) { throw "Install and start Docker Desktop first." }
    $env:Path = "$(Split-Path -Parent $docker);$oldPath"
    $build = if ($SkipBuild) { "--no-build" } else { "--build" }
    & $docker compose up -d --wait $build | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Could not start Nexus. Check Docker Desktop and the local port." }

    $config = & $docker compose config --format json | ConvertFrom-Json
    $origin = $config.services.nexus.environment.NEXUS_ORIGIN
    if ($origin -notmatch '^http://(localhost|127\.0\.0\.1):[0-9]+$') {
        throw "This launcher is only for local HTTP instances."
    }
    # Docker publishes only on IPv4 loopback. Avoid a localhost IPv6 timeout.
    $probe = $origin.Replace("localhost", "127.0.0.1")
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        try {
            $ready = (Invoke-RestMethod -Uri "$probe/health" -TimeoutSec 5) -eq "ok"
            if ($ready) { break }
        } catch { }
        Start-Sleep -Seconds 1
    }
    if (-not $ready) { throw "Nexus did not start. Check docker compose logs nexus." }
    $link = & $docker compose exec -T nexus nexus admin-link
    if ($LASTEXITCODE -ne 0 -or $link -isnot [string] -or
        $link -cnotmatch ('^' + [regex]::Escape($origin) + '/#operator=[A-Za-z0-9_-]{43}$')) {
        throw "Could not obtain a local administrator link."
    }
    if ($PrintLink) { Write-Output $link }
    else { Start-Process -FilePath $link }
} finally {
    $env:Path = $oldPath
    Pop-Location
}
