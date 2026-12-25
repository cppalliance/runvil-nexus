# Single-host Nexus deployment

The release uses one Linux host, an attached public IPv4 address, Caddy on ports 80 and 443, the Nexus binary and private PostgreSQL. The database and provider encryption key live on the host. A host or disk failure can interrupt service. Keep backups off the host.

## Prepare

1. On the developer machine, run `.\deploy\pack.ps1` with Docker Desktop running. This builds Linux AMD64 locally and exports a versioned, checksummed image under `.local/release`. No source checkout, local database, passwords or operator links are needed on a public registry.
2. Run `node tests/production.mjs` to exercise the exported stack with an isolated database, an internal test certificate and no published host ports. It does not test public DNS or certificate issuance.
3. Confirm the target AWS account and region. Check available Lightsail blueprints, bundle cost and public IPv4 inclusion before provisioning. The [CloudFormation template](lightsail.yaml) expects an Ubuntu 24.04 LTS blueprint ID, the selected bundle ID and one operator IPv4 address with a `/32` suffix. Check for naming collisions. Enable stack termination protection. Stack deletion can destroy the host, database and keys.
4. Check the resulting firewall permits only inbound web traffic and SSH from the operator address. Keep PostgreSQL and port 8080 private. Attach the static IP before publishing DNS.
5. Use the attached public IPv4 directly for the initial deployment. No DNS changes are needed. Caddy requests short-lived public IP certificates from Let's Encrypt and renews them automatically. Some identity providers require a DNS name, so check the provider rules before registering a callback.

## Install and verify

On Windows, use a temporary AWS CLI session in the `runvil-nexus` profile. With the host running, run `.\deploy\publish.ps1 -Address PUBLIC_IPV4`. The script uses a short-lived Lightsail SSH certificate. If Lightsail provides a witnessed ED25519 key it uses that key. Otherwise the first connection pins the key for the AWS-confirmed static address in `.local`. Subsequent connections reject a changed key. The script compares instance metadata with the AWS private address before copying the release. It expects a dedicated Ubuntu instance named `runvil-nexus` in Ohio. It removes its temporary local SSH files when finished. The manual equivalent follows.

Use a host key verified against the Lightsail control plane. Copy the seven files from `.local/release` into a private staging directory on the server via SSH. Run `sudo sh install.sh PUBLIC_IPV4` from that directory with the actual address. The installer loads the image, installs Docker and Compose if missing, generates a database password on first install and preserves that password on subsequent updates. Host configuration lives in `/opt/runvil-nexus`.

Check the HTTP redirect and public certificate. Confirm `https://PUBLIC_IPV4/health` returns `ok` and `/api/v1/me` reports `demo=false` and `local=false`. Verify `/auth/local` is inaccessible and anonymous visitors cannot access the directory or administration API. Once the certificate validates, `.\deploy\publish.ps1 -Address PUBLIC_IPV4 -OpenAdmin` opens the private operator link in your browser.

From the host, run `sudo sh -c 'cd /opt/runvil-nexus && docker compose exec -T nexus nexus admin-link'` in a private terminal. Open the one-time link. Configure real provider registrations and approval rules in Admin. The [operator guide](../INSTALL.md) covers those steps. Never import local test identities. Test an ordinary signup and revocation before inviting members.

To move to a custom hostname later, first verify its A record points to the server. Back up `/opt/runvil-nexus/.env` and update `NEXUS_DOMAIN` there. Run the installer with the new hostname, then update provider callbacks and obtain a fresh console link. The installer chooses the proxy configuration for each address type.

## Operations

Protect and back up a PostgreSQL dump, the root-only `.env` file and the provider encryption key on the `secrets` volume. Store the key separately from database backups. Also preserve the Caddy data volume. Check restoration on an isolated host before relying on this service. Set up backup retention, monitoring and ingress throttling before wider rollout.

Before upgrading, record the previous image tag, keep its image archive and back up the volumes. Re-run the installer with the new bundle. If migrations are backward compatible, restore the prior image tag in the host environment file and run `docker compose up -d` there. Otherwise restore the matching database backup and key with the earlier release. Stopping the server alone does not end AWS billing.
