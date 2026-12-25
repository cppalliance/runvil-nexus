# Produce the exact image and configuration to copy to the Linux host.
[CmdletBinding()]
param()
$ErrorActionPreference = "Stop"
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $bundle = New-Item -Type Directory -Force -Path .local/release
    docker build --platform linux/amd64 -t runvil-nexus:release-candidate .
    if ($LASTEXITCODE) { throw "Nexus build failed." }
    $digest = docker image inspect -f '{{.Id}}' runvil-nexus:release-candidate
    if ($LASTEXITCODE -or $digest -notmatch '^sha256:([0-9a-f]{64})$') { throw "Missing image ID." }
    $tag = "runvil-nexus:sha-" + $Matches[1].Substring(0,16)
    docker tag $digest $tag
    if ($LASTEXITCODE) { throw "Image tag failed." }
    $archive = Join-Path $bundle.FullName "nexus.tar"
    docker save --output $archive $tag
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
