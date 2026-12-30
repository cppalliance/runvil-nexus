# Install and operate Runvil Nexus

[Back to Runvil Nexus](README.md) · [Deployment](deploy/README.md)

## Read the field guide

Select **Docs** in the header or open [the local guide](http://localhost:18080/docs/). Anyone who can reach the server can read the guide. The examples are simulations and use no account data.

Edit the chapter text in `design/*.md` and the chapter order, introductions and sample conversations in `web/docs/chapters.mjs`. Keep hero images in `design/images/` as JPEGs. From `web/`, run `npm ci` once and `npm run docs` to regenerate the static pages, search index and Rust asset map. The web build runs this step automatically. Rebuild Nexus to embed changes in the executable.

## Start on Windows

By default the launcher targets headless Docker Engine (`dockerd`) inside WSL2 `Ubuntu` (with `docker-compose-v2` installed), so Nexus runs without Docker Desktop. From the repository directory in PowerShell, run

```powershell
.\Start-Nexus.ps1
```

Pass `-WslDistro <name>` to target a different WSL2 distro, or `-DockerDesktop` to use Docker Desktop in Linux container mode instead.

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

1. Keep your administrator window open. Under **Admin → Approved domains**, add `cppalliance.org`. The initial list is empty.
2. Open a private browser window at the ordinary address. Register `michael@example.test`. The request waits for approval. In the administrator window, open **People → Pending**. The list updates every 15 seconds while visible. Approve Michael. He can choose **Check access** or wait for the next check.
3. Sign out in the private window. Register `alex@cppalliance.org` with **Simulate a verified address** checked. Alex gets immediate access. An unverified address or an address at `sub.cppalliance.org` waits for review. The rule checks a new registration once. Changing a rule leaves existing accounts alone.
4. In **People**, choose **Remove** beside Alex. The server revokes every session and blocks future sign-ins for all linked identities. A previously open page checks session state every 15 seconds while visible. **Restore for review** brings the account back to Pending. Approval and a fresh login are required.
5. Check **Admin → Recent activity** for the last 100 events. Ordinary members see active profiles only. Emails, login details, pending requests, declined requests, disabled accounts and administrative settings are private to the administrator.

A profile uses an available provider image or initials by default. Choose a JPEG, PNG or WebP up to 5 MB to override it. The browser crops a 192 × 192 JPEG. The server validates dimensions, size and decoding before saving. Choose **Use initials** to hide the provider photo. All avatar frames are rounded rectangles. A pending member can edit their own profile while waiting. Uploaded pictures require permission to view the corresponding profile.

## Run registration

The administrator chooses a policy in **Admin → Registration**. Changes affect future registrations. Accounts already pending still need a decision or a valid invitation.

| Policy | Who gets in |
| --- | --- |
| Review registrations (default) | Visitors can request access at `/join`. Verified matches for an approved domain or subdomain rule bypass the queue. |
| Invitation only | New accounts need an invitation. Existing members can still sign in. |
| Automatic approval | Any new provider login can join, even if the service supplies no verified email. A repeated verified address still goes to review. |

Use **People → Copy signup link** to share the public registration page. In **Pending**, confirm the identity before using **Approve** or **Decline**. Display names and uploaded photos are editable. **Decline → Keep blocked** keeps a tombstone and prevents sign-in until you restore the account for review. **Decline → Delete permanently** removes the pending profile, sessions and linked identities. The same login can register again under the current policy. Both choices revoke outstanding invitations to the verified address and record the administrator, account name, ID and tombstone decision under **Admin → Recent activity**. Existing audit and invitation history remains. Removal of an active member retains the account.

If your own GitHub or other provider login is pending, sign in as administrator using the console link. Within ten minutes, open **People → Pending**, find your request and select **Transfer GitHub login** (or the corresponding provider). Verify the exact same provider account. Its login will grant full administrator access. Nexus signs out the pending sessions and deletes the pending profile if no other logins remain. Your administrator profile is preserved. The provider must be enabled and not already linked to the administrator. Transfers require a real installation. Never transfer a teammate’s login.

### Manage approved domains

Add one rule per entry under **Admin → Approved domains**. The rule `cppalliance.org` covers just that domain. The rule `*.cppalliance.org` covers every level below it, including `dev.cppalliance.org` and `docs.dev.cppalliance.org`. Add both rules to cover both. Only use a wildcard when you trust everyone who controls a subdomain. Public suffixes such as `*.co.uk` are rejected.

Everyone still creates an account by signing in. Only a verified email qualifies. A repeated verified address goes to review. The most specific matching rule appears beside the new member. Rule changes leave existing accounts and pending decisions unchanged. Invitation-only mode pauses the rules.

### Invite a teammate

1. Under **People**, check **Operator** on an active member to let them invite others. Operators see and revoke their own invitations. Only the administrator manages users, settings and the full log. Removing an operator or unchecking the box revokes their outstanding invitations.
2. Open **Invites** and enter one email address. With manual sending, select **Prepare email**, open the draft and send it in your mail app. Alternatively, copy the private link before closing the dialog. The cleartext link is shown once. Local test mode offers a preview link only.
3. The recipient opens the link within 24 hours and signs in through an enabled provider that verifies that exact email address. GitHub can match a verified secondary address too. Services that omit verification cannot redeem the invitation. A matching existing pending identity can join. A conflicting identity, removed account or mismatched address receives no access.
4. Under **Admin → Invitations**, check the outcome. **Invite again** fills in the address for a replacement. **Revoke** invalidates the link and keeps the entry visible. **Dismiss** or **Clear all** hides the corresponding entries and invalidates any links still open. Accepted memberships remain active. Audit records are retained.

The database holds a digest for each invitation. Login attempts carry that digest through the provider redirect. Admission checks the current permission, expiry, address and unused status in the same transaction as account creation. Each sender can issue up to 50 invitations in an hour.

### Enable automatic mail

On a real installation open **Admin → Invitation email**. Choose a mailbox you control. The From address appears on invitations from all operators. A dedicated team address makes handover easier. The Google and GitHub sign-in connections have no permission to send invitations.

- **Amazon SES** opens the verification, SMTP and production-access pages for the selected AWS region. Verify your address through the message from Amazon, or use an address on a verified domain. Create regional SMTP credentials in SES and import the downloaded CSV. Nexus reads the file in the browser and sends just the selected fields and settings to this installation. Keep the CSV private. AWS console passwords and API access keys cannot be used here. An SES sandbox account can send the test to its verified sender while still being unable to invite unverified recipients. Request production access in that region for general use.
- **Gmail** fills in the host, port and username. Enable 2-Step Verification on a dedicated mailbox, create a Google app password and enter it in Nexus. The app password grants access to the account beyond sign-in. Some organizations disable this feature. Keep your normal Google password private.
- **Other SMTP** uses the provider's server and credentials. Choose implicit TLS on 465 or required STARTTLS on 587.

**Send test and save** submits one message to the sender address before storing the new credentials under the installation encryption key. A failed submission leaves the existing configuration in place. Check the inbox and spam folder. **Send test to sender** repeats the test. **Disconnect** forgets the credentials on this installation. Revoke unused credentials with the provider too. Back up the installation key along with the database.

A successful submission means the mail service accepted the message. Later bounces and manual delivery are outside this log. SMTP errors, interrupted submissions, failed identity checks, expired invitations and successful acceptances remain visible until dismissal.

## Register sign-in providers for this Nexus

Each installation owns its registrations. Sign in with the console link and open **Admin → Sign-in providers**. Select **Set up** for a service. The dialog uses the configured site name and browser origin. Copy the exact return address into the provider console. Keep client secrets and private keys out of chat, logs and source control.

| Service | Setup in Nexus |
| --- | --- |
| Google | Create a Web application client. Add the authorized redirect URI, download the client JSON and choose **Import Google client JSON**. Nexus checks the callback and fills both fields. |
| GitHub | Choose **Register on GitHub**. Review the name, ownership and permissions on GitHub. The manifest requests read access to email addresses and disables webhooks. Return in the same browser within 30 minutes. The manual section also supports an existing OAuth App. |
| Microsoft | Register a Web redirect for personal Microsoft accounts. Enter the application ID and client secret value. |
| Facebook | Create a Meta app with Facebook Login. Set its valid redirect URI and enter the app ID and secret. Use an app role or test user while in development. |
| Apple | Requires a public HTTPS domain. Configure the Services ID, domain and return URL. Enter the team and key IDs and choose the Sign in with Apple .p8 file. |

**Save & enable** stores credentials and enables the provider immediately. **Save & connect** also starts linking your own account. GitHub manifest registration returns to Admin where you can choose **Connect**. Saving checks the form. Complete the provider login to test the credentials. A switch controls future sign-ins and leaves existing sessions alone. **Edit** replaces credentials. Prefer rotating the secret on the same application because changing client IDs can change identity identifiers.

In local test mode real logins are reserved for the administrator. A simulated member cannot link a real login. Unlinked real identities cannot register in this mode. After connecting, a provider can sign the administrator back in. Anyone with local access to a simulated member account can see your public profile, including the avatar. Keep this installation on loopback.

### Connect the administrator's Google photo

For the default Compose installation set Google's redirect URI to `http://localhost:18080/auth/callback`. Import the JSON under **Admin → Google → Set up** and choose **Save & connect**. Pick the Google account you control. Linking grants it administrator access. If more than ten minutes have passed since sign-in, use a fresh console link and choose **Connect** beside the saved provider.

Nexus requests the profile, email and account identifier. It uses Google's photo URL when supplied, including a UserInfo lookup if the ID token omitted the picture. The browser loads that image from Google. If a custom upload already exists, choose **Account → Use provider photo → Save profile**. Initials remain available when the image cannot load. The console link continues to work.

### Keep the installation key

The server encrypts credentials in PostgreSQL with AES-256-GCM and a random key unique to this installation. Back up the key separately from the database. Compose persists `/var/lib/nexus/providers.key` on the `secrets` volume. Native builds use `NEXUS_STATE_DIR` or `.local`. All replicas must use the same key. Losing it requires restoring it or re-entering the provider credentials. Administrator API responses never include stored secrets.

## Accept real member registrations

Use a separate installation with `NEXUS_LOCAL_TEST=false`. Create an untracked `.env.identity` with a strong URL-safe database password. The example leaves the password blank deliberately.

```dotenv
NEXUS_PORT=18081
NEXUS_ORIGIN=http://localhost:18081
NEXUS_LOCAL_TEST=false
POSTGRES_PASSWORD=
```

```sh
docker compose -p nexus-identity --env-file .env.identity up -d --build --wait
docker compose -p nexus-identity --env-file .env.identity exec nexus nexus admin-link
```

Use the new operator link. Configure access rules afresh. The database records its mode on first startup. Switching modes requires a different database, even if there are no users yet.

Set up the providers in this installation's Admin page. Verify sign-in and the trustworthiness of any verified email claim before enabling a domain rule. In review mode, addresses without verification require review. A rule grants admission once. It does not monitor continued employment.

For an existing installation using an Auth0 broker, keep `OIDC_ISSUER` (HTTPS with trailing slash), `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` configured together. This optional mode delegates provider configuration to the broker and uses `/auth/callback` with `client_secret_post`. In this mode the Admin page offers switches for `github`, `google-oauth2`, `facebook`, `apple` and `windowslive`. Changing identity issuers does not migrate accounts.

The permanent identity key is issuer plus subject. Sign in through the same provider each time. To add a login, use **Account** within ten minutes of signing in and complete the provider prompt. Already registered identities cannot be merged. Matching an existing verified email sends a new account to review. Signing out ends the current Nexus session. The upstream provider may retain its own session.

## Build and verify

The Docker build uses Node.js to check and bundle TypeScript, then Rust embeds the assets into one executable. PostgreSQL 17 runs separately. Rust applies migrations on startup. To build outside Docker, run `npm ci` and `npm run build` in `web`, then `cargo build --locked` at the repository root. The executable needs `DATABASE_URL` and uses `NEXUS_LISTEN` and `NEXUS_ORIGIN` for the listener and browser address.

For the end-to-end local checks, run `node tests/smoke.mjs` with Node 22 or later and Docker Compose on PATH. It builds a separate, randomly named project and removes its own test data on exit. For the Rust checks, build the web assets first and run `cargo test --locked`. The simulated tests do not exercise the external provider round trip. Run `node tests/interface.cjs` with jsdom 26 on the Node module path after building the web assets to check the four interface roles.

## Before public deployment

See the deployment files in `deploy/`. Each installation uses its own HTTPS origin. Use a fresh, private PostgreSQL database and managed secrets, disable local testing, configure HTTPS and preserve the public Host header at the proxy. Register each callback shown in Admin for that deployment. Verify the live connection names, subject prefixes, email claims, cancellation and linking behavior, session security, backups and restore before inviting the team. Add request throttling at the public ingress. Keep the local Compose credentials and test data private.

## Workspace operations

Serve the application and WebSocket upgrade at `/api/v1/live` through the same origin. Keep the original Host and Origin. Use one Nexus process per installation. Presence lives in that process and rebuilds on reconnect. PostgreSQL holds files, grants, discussions, private messages and read positions. Check `GET /health` for database readiness and the Connected indicator for the browser connection.

Members can import a single UTF-8 Markdown file up to 1 MiB. Each workspace has a 128 MiB budget for drafts and snapshots including record overhead. History loads 30 snapshots at a time. Messages load 50 at a time. Monitor database growth and plan retention before opening registration to a large group.

Removing a reader from History revokes all their editions of that file. It cannot recall copies already downloaded. Disabling an account suspends access. Permanently deleting a previously restored applicant removes their documents and associated discussions, removes their received direct messages, and clears attribution on their other messages. Include the database and the installation key in your recovery plan.
