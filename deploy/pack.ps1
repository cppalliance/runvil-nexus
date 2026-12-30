# Produce the exact image and configuration to copy to the Linux host.
[CmdletBinding()]
param(
    [switch]$DockerDesktop,
    [string]$WslDistro = "Ubuntu"
)
$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    $bundle = New-Item -Type Directory -Force -Path .local/release
    $archive = Join-Path $bundle.FullName "nexus.tar"
    if ($DockerDesktop) {
        $invokeDocker = { param([string[]]$DockerArgs) & docker @DockerArgs }
        $buildCtx = "."
        $archiveOut = $archive
    } else {
        $wslRoot = (& wsl.exe -d $WslDistro -- wslpath -u ($repoRoot -replace '\\', '/')).Trim()
        if ($LASTEXITCODE -ne 0 -or -not $wslRoot) {
            throw "Could not resolve repository path inside WSL2 distro '$WslDistro'."
        }
        $wslArchive = (& wsl.exe -d $WslDistro -- wslpath -u ($archive -replace '\\', '/')).Trim()
        if ($LASTEXITCODE -ne 0 -or -not $wslArchive) {
            throw "Could not resolve archive path inside WSL2 distro '$WslDistro'."
        }
        $invokeDocker = {
            param([string[]]$DockerArgs)
            $fullArgs = @('-d', $WslDistro, '-u', 'root', '--', '/usr/bin/docker') + $DockerArgs
            & wsl.exe @fullArgs
        }
        $buildCtx = $wslRoot
        $archiveOut = $wslArchive
    }
    & $invokeDocker @('build', '--platform', 'linux/amd64', '-t', 'runvil-nexus:release-candidate', $buildCtx)
    if ($LASTEXITCODE) { throw "Nexus build failed." }
    $digest = (& $invokeDocker @('image', 'inspect', '-f', '{{.Id}}', 'runvil-nexus:release-candidate')).Trim()
    if ($LASTEXITCODE -or $digest -notmatch '^sha256:([0-9a-f]{64})$') { throw "Missing image ID." }
    $tag = "runvil-nexus:sha-" + $Matches[1].Substring(0,16)
    & $invokeDocker @('tag', $digest, $tag)
    if ($LASTEXITCODE) { throw "Image tag failed." }
    & $invokeDocker @('save', '--output', $archiveOut, $tag)
    if ($LASTEXITCODE) { throw "Image export failed." }
    $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "$archive.sha256" -Encoding ascii -Value "$sha  nexus.tar" -NoNewline
    Set-Content -LiteralPath (Join-Path $bundle.FullName "image.txt") -Encoding ascii -Value $tag -NoNewline
    foreach ($file in @("Caddyfile","Caddyfile.ip","compose.yaml","install.sh")) {
        $data = [IO.File]::ReadAllText((Join-Path $PSScriptRoot $file))
        [IO.File]::WriteAllText((Join-Path $bundle.FullName $file),$data.Replace([string][char]13,""))
    }
    Write-Output "Prepared $tag at $($bundle.FullName)"
} finally { Pop-Location }
