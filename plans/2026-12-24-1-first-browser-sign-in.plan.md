---
name: First browser sign-in for Runvil Nexus
overview: Run Nexus locally, establish one console administrator, and manage registration, avatars and access. Verify real providers before public deployment.
todos:
  - id: serve
    content: Embed the TypeScript client in the Rust executable and run locally with PostgreSQL.
    status: completed
  - id: identity
    content: Exercise each installation-owned registration with real development credentials.
    status: pending
  - id: first-admin
    content: Claim and recover one administrator without requiring a social account.
    status: completed
  - id: sessions
    content: Test approval, exact domains, directory visibility, profile pictures and revocation.
    status: completed
  - id: demonstrate
    content: Later, verify the custom HTTPS domain on a phone and desktop.
    status: pending
isProject: false
---

# First browser sign-in for Runvil Nexus

**Local first.** See the [operator instructions](../README.md). The current milestone ends at accounts and access management. The public hostname is reserved in the design for a later deployment. This establishes the identity needed for [the first collaboration demonstration](../design/first-system.md).

## The experience

Vinnie starts Docker Desktop and runs `.\Start-Nexus.ps1` from the repository. The browser opens a private one-time link. He accepts, names his administrator account and adds a photo. He can return through the same command after signing out. He needs neither a social account nor a Nexus password.

He adds `cppalliance.org` under **Admin → Automatic approval**. Michael registers in another browser profile. Locally he uses a sample identity. Later he uses a configured social provider. A new, verified address on that exact domain gets access immediately. Other requests go into **People → Pending**. Only the administrator sees pending requests, emails, provider details and decommissioned accounts. A member sees the active directory.

Declining a request or decommissioning a member blocks all their linked identities and revokes their sessions in one transaction. Restore returns the account to review. Requiring approval again protects against an accidental restoration. Rules apply on initial registration only. They neither revoke existing approvals nor reopen declined requests. Review repeat verified addresses by hand.

## One service, several clients

Deliver a responsive TypeScript single-page application from the Rust server. An administrator can manage the installation from a desktop browser. Someone on a phone can use the same address, account, and permissions. Keep the first screens usable in portrait orientation with touch and on a desktop with a keyboard.

| Client | What someone comes here to do | Timing |
| --- | --- | --- |
| Web browser | Join a Nexus, administer it, and eventually participate in reviews and discussions from a desk or a phone | First client |
| Dedicated Runvil Nexus app | Open a notification at the relevant passage, dictate a thought, or share material from another app without opening an IDE | Planned client. Platforms and runtime remain open |
| Workshop and editor extensions | Publish from the editor and bring selected feedback into the correct local agent session | Later integration |

Give a publication, revision, or discussion a stable address that can open in a browser today and a dedicated app later. Both destinations must check access. A browser must remain useful to a colleague who never installs an app. Evaluate native notifications, share actions, and interrupted recording when selecting the app runtime. Keep those capabilities behind small client interfaces. Do not assume access to a desktop harness from a phone.

Keep authentication callbacks, browser session handling, and access checks in Rust. The browser can ask `GET /api/v1/me` who is signed in. The server independently authorizes every request for administrator data. Serve the application and its API from the same origin. A page refresh on a browser route should restore the application. An unknown API route must still return an API error. Future clients share the account and authorization model. Design their sign-in and credential storage separately from the browser cookie.

## Build and delivery

Use Node.js on the build machine to run the TypeScript checker and bundle the browser code. The build runs `tsc --noEmit` and then esbuild. Embed the resulting HTML, JavaScript, CSS, and other browser assets in the Rust executable. A normal release runs without Node.js, a frontend server, or an adjacent assets directory. PostgreSQL remains a separate service.

Start with embedded assets for development too. If rebuilding the executable slows down UI work, try an explicit development option that reads the generated assets from a directory. A watch build can then refresh the CSS on disk while the developer reloads the same page. Keep the routes, authentication, and port unchanged. Release builds always serve the embedded copy.

## Visual direction

Runvil's landing page calls its dark theme *Amber & Steel*. Its source is in the Runvil distribution repository under `guide/landing/style.css`, `guide/landing/assets/`, and `guide/build.py`. Keep the green light, lowercase monospaced wordmark, compact header, and 22-pixel dot grid. Add the product name after the slash. Use the running anvil ribbon at the entrance. Once a person opens a document, give that space back to the work.

The light version uses warm paper, ink, and darker amber for small text. Keep the same spacing, silhouettes, and hierarchy in both themes. The following values are starting points for the style study.

| Role | Amber & Steel | Light |
| --- | --- | --- |
| Canvas | `#0e1013` | `#f5f3ee` |
| Raised surface | `#16181c` | `#ffffff` |
| Recessed surface | `#111316` | `#eeebe5` |
| Primary text | `#f0f0f0` | `#252623` |
| Accent text and active edges | `#e4b570` | `#88500e` |
| Primary action fill | `#e4b570` | `#88500e` |
| Positive status text | `#66ca8b` | `#21683f` |

Use system sans-serif for prose and controls. Reserve Cascadia Code or a comparable monospace for the wordmark, identifiers, source, and location cues. Keep hairlines quiet and focus rings conspicuous. Name the status beside each indicator. Give selected items an additional shape or underline. Follow system appearance initially and allow an explicit light or dark choice. Apply it before first paint. Do not store a theme choice in a credential.

### Avatar shape

**Always use rounded rectangles for avatars. Never use circles.** Apply the same shape to photos, initials, and placeholders across the browser, dedicated app, and editor integrations. This includes account menus, author bylines, presence groups, discussions, and notifications.

Use square frames with a corner radius of 23% of the side, about 7 px at 31 px and 16 px at 70 px. Clip images at the frame and use a cover crop. Check the smallest presence avatar and the largest profile image in both themes.

### First screens

- **Before setup.** Show a waiting state. On loopback, explain how to generate the private link.
- **Sign-in.** Show a distinct local test form or buttons for enabled social providers. A provider button selects the corresponding hosted connection directly.
- **People and Admin.** Offer search, status filters, per-account actions, domain rules, provider switches and a recent activity log. Confirm access changes with the affected identity visible.
- **Account.** Identify the installation, the signed-in person, and the role in words. Keep sign-out visible. Explain how to return with the same provider where the issuer supplies that information. An administrator can inspect a few non-secret installation facts. An ordinary user's browser never receives privileged data.
- **Interrupted sign-in.** Preserve the site identity, explain cancellation or expiration in one sentence, and offer a safe retry. An expired administrator link points back to the operator. Do not show provider diagnostics in the page.

Check both themes at a narrow phone width and with enlarged text. Check tab order, visible focus, touch targets, and the provider return on a physical phone. A login screen needs no editor, docking engine, or audio runtime.

### Lessons from Workshop

The Workshop source reviewed for this plan lives under `crates/workshop/` in the Runvil Workshop repository. Its structure suggests which pieces will pay for themselves at each stage.

| Workshop source | Design to carry into Nexus |
| --- | --- |
| `look/tokens.css`, `sizes.css`, and `semantic.css` | Separate raw values from roles such as selection, border, and status. Keep the visual choices in one place. |
| `look/package.json` and `platform/package.json` | Keep the appearance of controls separate from commands, keyboard dispatch, events, reconnects, and cleanup. Inspect reuse opportunities before duplicating those facilities. Both packages are private to the Workshop workspace today. |
| `ui/src/main.ts` and `ui/src/parts/layout/` | Workshop composes Dockview panels and restores a saved layout. Start a review with one adjustable boundary between document and discussion. Introduce docking only if users need to rearrange several concurrent views. |
| `ui/package.json` and `server/build.rs` | Workshop uses TypeScript, esbuild with splitting, CodeMirror, Tiptap, Markdown rendering and sanitization. Load authoring, rich replies, and syntax highlighting only when needed. Keep published revisions read-only and sanitize shared content. |
| `ui/src/services/speech-capture.ts` | Separate microphone lifetime, levels, stop, and cancellation from the editor. Investigate which parts make sense for browser and app capture. |

### Later interactions to preserve

**Review.** Put the plan and its discussion side by side on a wide screen. Pair the selected passage and its thread visually. Show the edition under discussion, who is present, and whether the reader is looking at source or rendered text. Drag the divider or use the keyboard to resize. Clamp both panes to readable widths. Preserve a desktop preference locally and offer a reset. On a narrow screen, switch between the passage and discussion without losing the anchor, unfinished reply, or reading position.

**Capture.** A developer has an idea on a walk. The dedicated app and the mobile website should both make it possible to start a private note before picking a project. From a review, offer the current passage as an optional destination. Show capture state, elapsed time, stop, and discard. Let the author inspect and correct the transcript. Saving it privately and sending it to a colleague are separate actions.

Before enabling real capture, settle where audio is processed and how long it survives. Test denied permission, a locked phone, a call interrupting capture, and loss of connectivity. Preserve any recoverable draft and say what was captured. Offer typed input. A phone accessing a developer's computer over the network needs a trusted HTTPS origin for microphone testing.

## One server, two addresses

A listening address tells the process where to accept requests. A public origin tells the browser and the sign-in service where to return. Configure them independently.

| Setting | Local development | Example Amazon deployment |
| --- | --- | --- |
| Nexus listener inside the container | `0.0.0.0:8080` | `0.0.0.0:8080` on a private network |
| Browser origin | `http://localhost:18080` | `https://nexus.runvil.org` |
| Registered application callback | `http://localhost:18080/auth/callback` | `https://nexus.runvil.org/auth/callback` |

The addresses illustrate the configuration. Use the operator's actual hostname in production. Bind the local Docker port to loopback only. Permit plain HTTP only for local development with a compatible test client registration. Use separate development and production credentials.

On AWS, point DNS at the public Application Load Balancer. Attach a certificate for the chosen hostname to its HTTPS listener on port 443. Redirect port 80 to the canonical HTTPS origin. Forward requests to the private Nexus port. Restrict access to that port to the load balancer. Keep PostgreSQL private. A reverse proxy on a single host can provide the same arrangement.

Generate setup links and callback URLs from the configured origin. Register the exact callback with the sign-in service. Reject unexpected public hosts and arbitrary return destinations. Never construct an authorization redirect from untrusted request headers.

## Delegate authentication

Each installation registers its own applications. Admin provides guided setup with the exact callback, a GitHub App manifest flow and import of Google client JSON. It also supports Microsoft personal accounts, Facebook Login and Sign in with Apple. The optional legacy Auth0 adapter remains an installation-level alternative. In local test mode, real sign-in is limited to explicitly linked operator identities. The [operator guide](../README.md) covers credential backups, callbacks and activation.

Use a maintained OpenID Connect client library with the authorization code flow and PKCE. Bind one expiring sign-in attempt to the initiating browser. Validate state, nonce, signature, issuer, audience, and expiration. Reject replay. Request the minimum identity information needed for the page. The Nexus needs no repository permissions, contacts, or ongoing provider API access.

Map the verified issuer and subject pair to a permanent Nexus user ID. Enforce uniqueness in PostgreSQL. Names and email addresses may change or be absent. Never merge identities on matching email. An active member can connect a previously unused identity from Account within ten minutes of signing in. Require a fresh provider prompt and the same live session on return. One login per provider per account is supported.

## Protect the first signup

1. Block registration until the server operator completes setup. An empty database confers no rights on the first visitor.
2. `nexus admin-link` creates a 256-bit private grant. Store only its digest and ten-minute expiry. A replacement invalidates the last unused link.
3. Read the URL fragment and clear it from browser history. Require explicit confirmation. A preview fetch alone cannot consume the link.
4. Serialize the transaction that consumes the grant, finds or creates the unique administrator, and issues a session. Replays fail. Later grants authenticate the same operator, so Docker access is administrator access.
5. Keep simulated identities in a separate database. Record the mode on first startup. Reject mixed configuration and any test origin outside loopback.

## Implementation and acceptance tests

Use the [proposed server stack](../design/server.md) with a small Rust HTTP service, PostgreSQL migrations, and a local Compose configuration. Keep secrets outside source control. Pair each step with its checks.

1. **Serve.** Build the executable and run it in a clean runtime image without Node.js or the frontend build directory. Start PostgreSQL on a persistent volume. Load the page and its assets with an empty browser cache. Check a direct page refresh, an unknown API route, and a minimal health check. Change the mapped port and confirm the browser uses the configured origin. Verify that the public callback stays HTTPS even when the proxy forwards over HTTP.
2. **Identity.** Use a test issuer to exercise a valid return, cancellation, stale state, wrong issuer or audience, and a repeated callback. Failures leave no account or session. Keep the test issuer out of the production configuration.
3. **First administrator.** Against real PostgreSQL, race two valid setup attempts against the same grant. Exactly one transaction may claim the installation. Test expiry, replacement, and rollback after a failed write. Attempt ordinary signup before setup. Verify that restarting the service preserves the claim.
4. **Accounts and sessions.** Store revocable sessions server-side. Use an opaque cookie with HttpOnly, SameSite=Lax, and Secure on HTTPS. Rotate the session on login, enforce expiry, and protect state-changing requests against cross-site forgery. On sign-out revoke the Nexus session and clear the cookie. Verify that an ordinary user cannot request the administrator page directly. Check repeat login with a changed display name, missing email, and two identities sharing an email.
5. **Demonstrate.** On a test domain, open the private setup link, sign in, and verify administrator access. In separate browser profiles use each enabled provider. On a phone over HTTPS, complete the provider round trip, read the account page, and sign out in portrait orientation. Confirm ordinary roles, restart, and return through the original provider. Confirm that the same accounts remain and the setup link is spent. Inspect logs for accidental credentials. Record which real providers and environments were tested.

## Local verification record

The Windows launcher and Docker build ran with PostgreSQL 17. The [integration test](../tests/smoke.mjs) exercised replacement and concurrent use of the administrator link, recovery, isolation of the test database, pending requests, exact verified domains, manual approval, rejection, revocation across sessions, restoration, role checks and a server restart.

Chrome checks covered the two themes, desktop and narrow layouts down to 320 CSS pixels, photo upload and retrieval, simulated registration, approval and decommissioning. Tests also covered all five setup dialogs, Google JSON callback validation, provider configuration and access checks, manifest generation, credential encryption and persistence across restart. The installation used for testing was separate from the operator's local database. External sign-in, live profile retrieval, account linking with a real provider, physical-phone testing and AWS remain unverified.

## Scope after this cut

The dedicated app, document review, resizable panes, and voice notes above are design notes for subsequent work. The [conversation design](../design/conversations.md) describes attribution and sharing.

Project invitations, a second administrator, member account recovery, Workshop authentication, documents, messaging, and inference remain separate work. This plan covers one installation and one organization. It makes no decision about who may administer other organizations in a hosted service.
