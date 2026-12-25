# Deploy a previously packed release to the named, dedicated Lightsail host.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Address,
    [string]$Profile = "runvil-nexus",
    [string]$Region = "us-east-2",
    [switch]$OpenAdmin,
    [switch]$Status
)
$ErrorActionPreference = "Stop"
if ($Address -notmatch '^([0-9]{1,3}\.){3}[0-9]{1,3}$') { throw "Expected IPv4" }
$aws = (Get-Command aws.exe -ErrorAction SilentlyContinue).Source
if (-not $aws) { $aws = "$env:LOCALAPPDATA\Programs\Amazon\AWSCLIV2\aws.exe" }
$bundle = Join-Path (Split-Path -Parent $PSScriptRoot) ".local\release"
$access = (& $aws lightsail get-instance-access-details --instance-name runvil-nexus --protocol ssh --region $Region --profile $Profile --output json --no-cli-pager | ConvertFrom-Json).accessDetails
if ($LASTEXITCODE -ne 0 -or $access.ipAddress -ne $Address -or $access.username -ne "ubuntu") {
    throw "AWS did not confirm the requested Ubuntu server and address"
}
$hostKey = $access.hostKeys | Where-Object algorithm -eq "ssh-ed25519" | Select-Object -First 1
if (-not $access.certKey -or -not $access.privateKey) {
    throw "Lightsail temporary access certificate is unavailable"
}
$record = (& $aws lightsail get-instance --instance-name runvil-nexus --region $Region --profile $Profile --output json --no-cli-pager | ConvertFrom-Json).instance
if ($LASTEXITCODE -ne 0 -or !$record.isStaticIp -or $record.publicIpAddress -ne $Address -or $record.state.name -ne "running") {
    throw "Expected running instance with attached static address"
}
$pinned = Join-Path (Split-Path -Parent $bundle) "nexus-$Address.known_hosts"
$folder = Join-Path ([IO.Path]::GetTempPath()) ("nexus-ssh-" + [guid]::NewGuid().ToString("N"))
$null = New-Item -Type Directory -Path $folder
$identity = Join-Path $folder "identity"
$known = Join-Path $folder "hosts"
$certificate = Join-Path $folder "identity-cert.pub"
try {
    $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    icacls.exe $folder /inheritance:r /grant:r "$($currentUser):(OI)(CI)F" | Out-Null
    if ($LASTEXITCODE) { throw "Cannot protect temporary credentials" }
    $mode = "yes"
    if ($hostKey.publicKey) {
        [IO.File]::WriteAllText($known, "$Address ssh-ed25519 $($hostKey.publicKey)" + [char]10)
        $hostFile = $known
    } else {
        $hostFile = $pinned
        if (-not (Test-Path -LiteralPath $pinned)) {
            Write-Warning "AWS returned no witnessed host keys. Pinning the first SSH key for the confirmed address."
            $mode = "accept-new"
        }
    }
    [IO.File]::WriteAllText($identity, $access.privateKey.Trim() + [char]10)
    [IO.File]::WriteAllText($certificate, $access.certKey.Trim() + [char]10)
    $options = @("-o","BatchMode=yes","-o","IdentitiesOnly=yes","-o","ConnectTimeout=15",
                 "-o","HostKeyAlgorithms=ssh-ed25519","-o","StrictHostKeyChecking=$mode","-o","UserKnownHostsFile=$($hostFile.Replace('\','/'))","-i",$identity)
    $login = "ubuntu@$Address"
    $reported = & ssh.exe @options $login 'set -e; token=$(curl -fsS --max-time 4 -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60"); curl -fsS --max-time 4 -H "X-aws-ec2-metadata-token: $token" http://169.254.169.254/latest/meta-data/local-ipv4'
    if ($LASTEXITCODE -or $reported -ne $record.privateIpAddress) { throw "Instance metadata check failed" }
    if ($Status) {
        & ssh.exe @options $login "sudo sh -c 'cd /opt/runvil-nexus && docker compose ps && docker compose exec -T caddy wget -qO- http://nexus:8080/health'"
        if ($LASTEXITCODE) { throw "Remote health check failed" }
    } elseif ($OpenAdmin) {
        $url = & ssh.exe @options $login "sudo sh -c 'cd /opt/runvil-nexus && docker compose exec -T nexus nexus admin-link'"
        if ($LASTEXITCODE -or $url -isnot [string] -or $url -cnotmatch ('^https://' + [regex]::Escape($Address) + '/#operator=[A-Za-z0-9_-]{43}$')) {
            throw "Could not get a private operator link"
        }
        # Pass the URL fragment directly to Chrome and keep setup separate
        # from any open public landing page.
        $chrome = Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'
        if (Test-Path -LiteralPath $chrome) {
            Start-Process -FilePath $chrome -ArgumentList @('--new-window', $url)
        } else {
            Start-Process -FilePath $url
        }
    } else {
        $stage = & ssh.exe @options $login 'umask 077 && mktemp -d /home/ubuntu/nexus.XXXXXXXX'
        if ($LASTEXITCODE -or $stage -isnot [string] -or $stage -notmatch '^/home/ubuntu/nexus\.[A-Za-z0-9]{8}$') {
            throw "Staging directory setup failed"
        }
        $files = @("nexus.tar","nexus.tar.sha256","image.txt","Caddyfile","Caddyfile.ip","install.sh","compose.yaml") |
            ForEach-Object { Join-Path $bundle $_ }
        & scp.exe @options @files "$($login):$stage/"
        if ($LASTEXITCODE) { throw "Transfer failed" }
        & ssh.exe @options $login "cd $stage && sudo sh install.sh $Address"
        if ($LASTEXITCODE) { throw "Deployment failed" }
    }
} finally {
    foreach ($path in @($identity,$certificate,$known)) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
    }
    [IO.Directory]::Delete($folder)
}
