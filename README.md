# Runvil Nexus

Nexus brings a team into one installation. This first cut covers the people directory, account profiles, registration and access control. See the [founding documents](design/README.md) and the [first browser release plan](plans/2026-12-24-1-first-browser-sign-in.plan.md) for the collaboration design.

## Start on Windows

Start Docker Desktop in Linux container mode. From the repository directory in PowerShell, run

```powershell
.\Start-Nexus.ps1
```

The launcher builds and starts Nexus and PostgreSQL, waits for the database and server, then opens a private link in your browser. Click **Create administrator**. Under **Account**, choose your name and a photo. You need no social account, local password or separately installed PostgreSQL. The first build downloads the toolchains and dependencies.

Return at [localhost:18080](http://localhost:18080). If you signed out, run `.\Start-Nexus.ps1 -SkipBuild` to open a fresh administrator link. Use `-PrintLink` to display the URL privately in your terminal instead. The link grants administrator access for one use within ten minutes. Creating a new link cancels any unused predecessor. Protect Docker and terminal access accordingly.

### With Docker Compose directly

```sh
docker compose up -d --build --wait
docker compose exec nexus nexus admin-link
```

Open the printed link. The same command works for setup and recovery. The administrator remains the same person. Everyone else uses the ordinary site address. Use `docker compose stop` to stop the services. The named PostgreSQL volume persists across stops and rebuilds. Avoid `down --volumes` on any installation whose data you want to keep.

Set `NEXUS_PORT` in an untracked `.env` to change the local port. The browser origin defaults to `http://localhost` with that port. Use that exact hostname. The published Docker port binds only to IPv4 loopback. Inside the container the server listens on port 8080. PostgreSQL has no published port.

## Try registration in two windows

**Use sample data only.** Compose defaults to `NEXUS_LOCAL_TEST=true`. Anyone who can reach this local server can reopen an ordinary test account by entering its email. The verification checkbox simulates a trusted provider claim. Never share or tunnel this instance. Server-console access is still required for the administrator.

1. Keep your administrator window open. Under **Admin → Automatic approval**, add `cppalliance.org`. The initial list is empty.
2. Open a private browser window at the ordinary address. Register `michael@example.test`. The request waits for approval. In the administrator window, open **People → Pending** and refresh if necessary. Approve Michael. He can choose **Check access** or wait for the next check.
3. Sign out in the private window. Register `alex@cppalliance.org` with **Simulate a verified address** checked. Alex gets immediate access. An unverified address or an address at `sub.cppalliance.org` waits for review. The rule checks a new registration once. Changing a rule leaves existing accounts alone.
4. In **People**, decommission Alex. The server revokes every session and blocks future sign-ins for all linked identities. A previously open page checks session state every 15 seconds while visible. **Restore for review** brings the account back to Pending. Approval and a fresh login are required.
5. Check **Admin → Recent activity** for the last 100 events. Ordinary members see active profiles only. Emails, login details, pending requests, declined requests, disabled accounts and administrative settings are private to the administrator.

A profile uses an available provider image or initials by default. Choose a JPEG, PNG or WebP up to 5 MB to override it. The browser crops a 192 × 192 JPEG. The server validates dimensions, size and decoding before saving. All avatar frames are rounded rectangles.

## Real identities on a separate installation

The included adapter uses Auth0 as an OpenID Connect broker. It requires a configured regular web application. The social connections and provider credentials live at the broker. No provider credentials ship with Nexus. The local test installation works without any identity service.

Create an untracked `.env.identity` with your own values. Use a URL-safe random database password. The example leaves secrets blank deliberately.

```dotenv
NEXUS_PORT=18081
NEXUS_ORIGIN=http://localhost:18081
NEXUS_LOCAL_TEST=false
POSTGRES_PASSWORD=
OIDC_ISSUER=https://your-tenant.example/
OIDC_CLIENT_ID=
OIDC_CLIENT_SECRET=
```

Register the exact callback `http://localhost:18081/auth/callback` at the broker. Use an HTTPS issuer with a trailing slash and a confidential application with the token endpoint authentication method `client_secret_post`. Configure the connections you intend to test. Disable other login methods there.

```sh
docker compose -p nexus-identity --env-file .env.identity up -d --build --wait
docker compose -p nexus-identity --env-file .env.identity exec nexus nexus admin-link
```

Use the new operator link. Configure access rules afresh. The database records its mode on first startup. Switching modes requires a different database, even if there are no users yet.

| Sign-in button | Expected Auth0 connection and subject prefix |
| --- | --- |
| GitHub | `github` |
| Google | `google-oauth2` |
| Facebook | `facebook` |
| Apple | `apple` |
| Microsoft personal account | `windowslive` |

Only enable configured connections in **Admin**. The switches start on and control future logins. They do not configure the upstream service or terminate an existing session. Verify each provider and the trustworthiness of its `email_verified` claim before enabling a domain rule. The rule grants admission once. It does not monitor continued employment.

The permanent identity key is issuer plus subject. Sign in through the same provider each time. To add a login, use **Account** within ten minutes of signing in and complete the provider prompt. Already registered identities cannot be merged. Matching an existing verified email sends a new account to review. Signing out ends the current Nexus session. The upstream provider may retain its own session.

## Build and verify

The Docker build uses Node.js to check and bundle TypeScript, then Rust embeds the assets into one executable. PostgreSQL 17 runs separately. Rust applies migrations on startup. To build outside Docker, run `npm ci` and `npm run build` in `web`, then `cargo build --locked` at the repository root. The executable needs `DATABASE_URL` and uses `NEXUS_LISTEN` and `NEXUS_ORIGIN` for the listener and browser address.

For the end-to-end local checks, run `node tests/smoke.mjs` with Node 22 or later and Docker Compose on PATH. It builds a separate, randomly named project and removes its own test data on exit. For the Rust checks, build the web assets first and run `cargo test --locked`. The simulated tests do not exercise the external provider round trip.

## Before public deployment

The planned public address is `https://nexus.runvil.org`. No infrastructure is provisioned here. Use a fresh, private PostgreSQL database and managed secrets, disable local testing, configure HTTPS and preserve the public Host header at the proxy. Register `https://nexus.runvil.org/auth/callback`. Verify the live connection names, subject prefixes, email claims, cancellation and linking behavior, session security, backups and restore before inviting the team. Add request throttling at the public ingress. Keep the local Compose credentials and test data private.
