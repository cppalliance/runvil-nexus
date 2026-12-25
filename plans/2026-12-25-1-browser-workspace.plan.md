---
name: Runvil Nexus browser workspace
overview: Take a private Markdown draft through a review with a teammate, including a missed message and a reconnect.
todos:
  - id: interaction-review
    content: Walk through the prototype as the author and the reader. Record decisions below.
    status: completed
  - id: readme
    content: Publish a focused README and move the complete operating guide without losing any instructions.
    status: completed
  - id: home
    content: Introduce Home, a private workspace and a safe Markdown editor.
    status: completed
  - id: publish
    content: Save named snapshots, share with selected members and open the pinned revision from Home.
    status: completed
  - id: discussions
    content: Persist revision discussions, direct messages, unread markers and durable activity.
    status: completed
  - id: live
    content: Deliver live updates, presence, reconnect and revocation handling.
    status: completed
  - id: release
    content: Verify the entire journey locally, tune the UI, commit and publish the reviewed release.
    status: completed
isProject: false
---

# Runvil Nexus — the browser workspace

**Design review · 25 December 2026** · [Prototype source](mockups/workspace/) · [First working system](../design/first-system.md) · [Privacy](../design/privacy.md) · [Server design](../design/server.md)

**The test for this release** — Michael catches a compatibility break in Vinnie’s plan before implementation. Vinnie can open the exact evidence, change the plan and show Michael what changed. Either person can leave halfway through. A third person outside the review sees none of it.

## First implementation

The implementation uses the existing account shell and rounded rectangular avatars. See [the installed workflow](../README.md) and [operating instructions](../INSTALL.md). The mockups below preserve the design study.

For the first single-server deployment, one authenticated socket per mounted workspace delivers a coalesced refresh hint. Reconnect, visibility change and a periodic reconciliation reload the authorized Home projection and open conversation. No durable event cursor is needed for this version. PostgreSQL holds membership, monotone read positions and messages. The server serializes writes with admission changes. The draft uses a generation check. Sending a message retries with the same operation ID. The API uses guarded POST routes for every mutation. Snapshot reuse compares the latest name and text directly.

The original targets below remain useful for larger deployments. Incremental event replay, multi-server presence, cross-tab toast suppression and cross-device text merging are deferred. The current presence list counts open connections including background tabs. Revocation removes future access across editions. Deletion follows the [retention rules](../INSTALL.md#workspace-operations).

## Walk the prototype

[Launch local demo](http://127.0.0.1:4178/) · [Start it locally](mockups/workspace/README.md)

[Home](mockups/workspace/home.png) · [Split editor](mockups/workspace/editor.png) · [Share](mockups/workspace/share.png) · [Live review](mockups/workspace/tour.png) · [Inbox](mockups/workspace/inbox.png) · [README design](mockups/workspace/readme.png)

Choose **Live review** for the discussion already in progress. For the whole journey, start from **Try a sample**. The numbered steps describe the intended product, including server guarantees and history comparison beyond this prototype.

Use the preview controls to switch people. Sample events and users are simulated. The working editor and Markdown preview run locally. Use sample text only. The prototype has no server connection or durable storage.

1. **Vinnie opens Home.** The file list answers “Where was I?” The activity list answers “What needs me?” A compact roster answers “Who can I ask?” A first-time user sees the drop target and a sample file. Returning users once again land on Home at `/`. Keep an explicitly opened document URL on refresh. Pending members still see their approval screen.
2. **Drop a plan.** Drop one UTF-8 `.md` file, use Choose file, or try the sample. Open in Preview with a visible filename, Private label and save state. Edit switches to source. Split keeps the result beside the source. No terminal, repository checkout or project setup is required.
3. **Choose the edition.** Typing updates one private working copy. Save snapshot records a meaningful checkpoint. Share shows the exact text, revision and named recipients. Vinnie selects Michael and Alice. A new share can create its snapshot in one transaction. Michael’s Home gains a row with Vinnie’s avatar, title, revision, time and optional note.
4. **Switch to Michael.** Open the row. Michael sees the shared edition, read-only. The upper-right avatars mean “viewing this revision now.” Select a sentence and discuss it or write a general comment. The right rail identifies the document and revision on every send. Vinnie sees Michael join, gets the question and can answer without losing his cursor.
5. **Switch back to Vinnie.** Edit privately. Michael continues to see the previous edition. Publish a second edition deliberately. Michael gets a new-version prompt and can compare before switching. Keep the first discussion attached to its original text.
6. **Send a private message.** Choose a person from Home or a viewer avatar. The heading changes to “Direct message” with one recipient. If Alice is offline, the server accepts the message and Alice sees it in Inbox at her next sign-in. When Alice is connected, she gets one unobtrusive toast unless she is already reading the thread. Opening the toast takes her to that conversation.
7. **Interrupt the connection.** Preserve local text and show the last confirmed save. Indicate that presence is unknown. After reconnect, reconcile permissions and missing messages, then resume. The user should never have to refresh to discover whether a publish or send worked.

## Decisions to review before implementation

| Question | Recommended first cut | Reason |
| --- | --- | --- |
| What opens by default? | Home with personal files first, activity beside or below, a compact people rail | People come to work on a file. The feed supports that work. |
| Who can read? | Named active members, private by default. Add “Everyone on this Nexus” only as an explicit audience choice if requested. | A drop can contain a sensitive plan. No automatic distribution to the installation. |
| Can two people type? | One owner edits. Readers discuss a pinned edition and may request a change. | Review remains reproducible. Simultaneous editing would require a separate conflict and attribution design. |
| How often to version? | One replaceable draft, explicit checkpoints and publication snapshots. | Recovery and history serve different purposes. Avoid character-by-character history. |
| What is chat attached to? | A discussion per published revision, optional quoted passage, separate one-to-one Inbox | A private aside must never accidentally become a review comment. |
| Which spelling? | **Runvil Nexus** throughout. | Match the installed product and repository. |

**Alternative to try in round two.** If the team usually arrives through a review request, swap the file list and activity in Home. If long writing sessions dominate, collapse the people rail by default and keep one unread indicator. Test with an empty workspace, a dozen documents and a narrow window before fixing the arrangement.

## README and installation

Use [the panoramic anvil banner](../web/hero.jpg), an H1 with the requested name, and a short lead about the change a teammate can make. Follow with a real workspace screenshot after implementation. Include a link to [the illustrated guide](../design/README.md), a quick start and the complete setup guide. The [current README](../README.md) is the source of truth. No Nexus workflow or license badge was found. Use only badges backed by this repository. Do not borrow the sibling project's build or license claims.

> **Runvil Nexus**
>
> Share the plan before you write the code. Drop a Markdown file, invite a teammate and keep the discussion beside the exact draft they reviewed.
>
> Michael remembers one older client that needs a field you were about to remove. Now the reason for keeping it lives with the change.

Use this copy when the features ship. Before then, describe current sign-in and directory capabilities and label any workspace screenshot as a preview.

**Quick start from a checkout** with Docker running in Linux container mode. Windows PowerShell runs `.\Start-Nexus.ps1`. On other systems run these commands.

```sh
docker compose up -d --build --wait
docker compose exec nexus nexus admin-link
```

Open the private link and choose Create administrator. Keep it secret. Return at [localhost:18080](http://localhost:18080). Local identities are simulated. Use sample data. Link to the new `INSTALL.md` at the repository root for prerequisites, recovery, alternate ports, persistence, real providers, registration, transfer, email, build, tests, backups and [public deployment](../deploy/README.md). Preserve current examples, links and warnings. Verify links and both clean starts. Keep the operator instructions outside the design chapter generator.

## Screen contracts

| Surface | Main action | Required secondary states |
| --- | --- | --- |
| Home | Drop, choose, resume or open a share | Empty, loading, offline, unavailable item, unread and caught up. Preserve People, Invitations, Account and Admin according to role. |
| Editor | Preview, Edit, Split, Save snapshot, Share | Dirty, saving, saved, disconnected, save conflict, upload error, history, rename, download and discard confirmation. |
| Share | Preview the edition and audience before confirming | No recipients, already shared, revoke, changed audience, failed publish with safe retry. |
| Reader | Read the pinned revision and discuss | Viewer avatars, no comments, unread, newer edition, revoked and document unavailable. |
| Inbox | Select a person, send and resume later | Offline recipient, pending send, server accepted, retry, unread, muted conversation, account removed. |

On small screens use one pane at a time. Make Activity and Inbox reachable without hover. Show names on focus as well as hover. Provide a keyboard file picker, visible focus, Escape and return focus for drawers, reduced motion, readable contrast, live save announcements and a non-interrupting status region. Keep toast bodies private by default. Never steal focus on an incoming event.

## Application design

Keep the existing single Axum application, PostgreSQL, embedded TypeScript bundle, same-origin sessions and Caddy. Add feature modules behind the existing router. Keep the document editor mounted across presence and message updates. The current SPA replaces its root during reload and polls reviews every 15 seconds. Use targeted state updates so live events never discard a selection, draft or pending upload.

**Editor.** Workshop’s [pinned UI package](https://github.com/cppalliance/runvil-workshop/blob/79e4e93a73c690484ba46b5ab651ec15dc627f6c/crates/workshop/ui/package.json) uses CodeMirror 6 and its Markdown language package. Reuse that control, its useful bindings and theme conventions. Check the actual editor adapter for portable pieces before extracting a dependency. Keep Tauri, agent commands and local filesystem access out of the browser. Lazy-load the editor with a versioned embedded chunk. Render with the existing markdown-it dependency, raw HTML disabled. Reject unsafe links, block remote images and render code as text. Use an accessible source fallback when loading fails.

**Files and history.** Start with one private workspace per member and a flat file list. Accept one UTF-8 Markdown file up to 1 MiB as a proposed initial limit. Reject binary data, malformed UTF-8, directories and unsupported formats with a clear reason. Treat paths as display names only. Offer Rename or Cancel on collisions. The existing 100,000-byte request limit stays on ordinary routes. Use a dedicated bounded text upload and draft route. Enforce per-user storage limits and paginate histories before public rollout.

- Import creates a document, editable draft and initial immutable checkpoint atomically. Save the draft after 2 seconds idle or at 30 seconds of continuous typing. Serialize writes, send the base draft generation and only mark saved when that generation is acknowledged. Ctrl/Cmd+S flushes the draft. Snapshot is a distinct action. Skip identical snapshots by content hash.
- Explicit snapshots may carry a note. Publishing reuses an identical snapshot or freezes the exact confirmed draft. Subsequent edits stay private. Restoring copies an edition into the draft with a compare-and-swap check. Preserve the previous draft as a recovery checkpoint. Never overwrite a published edition.
- On a stale generation return 409 and offer comparison, save a copy or reload after confirmation. During an outage keep unsent text in memory, warn before leaving and allow download. Avoid storing private content on a shared computer by default. No silent merging.

**Storage and authorization.** Use additive SQLx migrations. Illustrative tables below describe invariants, not a requirement for one module per table.

| Records | Guarantees |
| --- | --- |
| documents, drafts, revisions | Owner, unique workspace name, generation, immutable sequence, content hash, author, note and timestamps. Readers cannot enumerate unpublished revisions. |
| publications, publication_members | Pin revision, publisher and exact audience. Republish explicitly. Revocation removes affected access to prior editions, discussion, previews, viewer lists and activity. |
| conversations, messages, read_positions | One thread per shared edition or canonical member pair. Monotone thread sequence, sender, server time, optional quote and offsets, unique sender/client operation ID. Advance read position only after viewing. |
| member_events, operations | Per-recipient ordered changes, durable deduplication and mutation responses. Store references and recheck current access before resolving them. Do not record raw document content in event logs. |

Check the active session, audience and resource on every read, write and subscription. Account administration alone grants no private reading rights. A disabled user loses sockets and access, including other tabs. Define retention and foreign keys before enabling permanent deletion of a restored former member with authored work. Purge private drafts, revoke access, keep permitted shared history attributed to a deleted account under an explicit policy. Test this alongside the pending-account migration already in this checkout. Revocation cannot recall downloaded copies.

**Transport.** Use HTTP for mutations, file bodies, history and catch-up. Keep one authenticated same-origin WebSocket per open tab for presence and small change notifications. Turn on Axum’s WebSocket feature, check exact Origin and Host on upgrade, validate cookies and require active membership. The existing POST guard alone cannot protect an upgrade. Check authorization again on subscription, session expiry and permission changes. Cap frame sizes, connection counts, send queues and rates. Validate versioned payloads at the TypeScript boundary with Valibot and Rust Serde fixtures.

| Operation | Proposed interface |
| --- | --- |
| Load or reconcile | `GET /api/v1/home`, `GET /api/v1/changes?after=…` |
| Work privately | `POST /api/v1/documents`, `GET /api/v1/documents/{id}`, `PUT /api/v1/documents/{id}/draft`, `POST …/snapshots` |
| Publish and read | `POST …/publications`, `GET /api/v1/publications/{id}`, `POST …/revoke` |
| Communicate | `GET /api/v1/inbox`, `POST /api/v1/conversations`, `GET/POST …/messages`, `POST …/read` |
| Subscribe | `GET /api/v1/live` upgrade, then hello, watch/unwatch, changed, presence and resync-required frames |

Extend the mutation guard to PUT and every other unsafe verb before exposing new routes. Retain the narrow Apple callback exception. Return public errors without sensitive payloads. Apply timeouts to HTTP and the upgrade handshake. Give established sockets their own heartbeat and shutdown lifecycle.

### Delivery and recovery

1. Commit the operation, content and recipient events in one PostgreSQL transaction. Allocate **commit-ordered per-member cursors** by locking recipient counters in sorted order. A bare sequence can skip a late commit. Repeated operation IDs must return the same result, never duplicate a publication or message.
2. After commit, wake relevant sockets. Broadcast only hints. Subscribe first and buffer hints while fetching a consistent Home snapshot and cursor. Drain changes after that cursor. Apply each once and advance only after local application. Recheck periodically to cover a lost final wake-up. Suppress duplicate toasts across tabs.
3. Give each connection a lease. Aggregate tabs by user and publication. Count a viewer only while the edition is visible. Proposed heartbeat 20 seconds, expiry 60 seconds, short leave grace for tab switches. Presence is ephemeral and scoped. On restart, rebuild it from connected clients.
4. On loss show Reconnecting and stale presence. Retry with jitter from 1 to 30 seconds. Reset after useful synchronization. On wake or reconnect refresh the session, rejoin authorized views, fetch missed changes and replace the roster. On expired cursor, queue overflow or gap, fetch a fresh authorized snapshot. Clear restricted state on revocation. Stop retrying on sign-out.
5. Keep the existing **`GET /health`** readiness check (database query, bounded response, used by Compose). Add `/livez` only if process-only health is needed. A healthy HTTP endpoint does not imply a synchronized socket. Track reconnects, lag, dropped subscriptions and save conflicts without logging private text. Drain connections on shutdown and test proxy upgrades through Caddy.

## Delivery sequence and proof

| Slice | How we know it works |
| --- | --- |
| 0 · Review | Walk the prototype, settle the open decisions, and record acceptance or changes here. No live data, deployment or product code in this phase. |
| 1 · README and shell | Preview rendered README, follow quick install on a clean checkout, verify all legacy routes and every membership state. |
| 2 · Private workspace | Drop a real file, edit, preview and reopen after restart. Type 500 characters and see no new history entries. Snapshot twice unchanged, restore, and race two tabs. |
| 3 · Publication | Use three accounts. Only the selected reader sees the share. Reader opens v1 while owner saves v2 privately. Test revocation with an open page and direct URL. |
| 4 · Conversation | Send a DM offline and one live. Read markers agree across tabs. Quote a passage, publish v2 and follow the original quote back to v1. |
| 5 · Live delivery | Exercise two browsers, multiple tabs, lost acknowledgment, lag, sleep, restart, stale cursor, logout and access removal. Verify no lost edits, duplicate messages or ghost avatars. |
| 6 · Local preview and release | Run Rust format, Clippy, unit and PostgreSQL tests, TypeScript, browser tests and isolated Compose/HTTPS tests. Inspect desktop, narrow and keyboard use. Tune together, then commit the approved changes on the current branch, push fast-forward only, back up and publish the tested image. Verify live health, reconnect and the two-person journey with test accounts. |

**Scope check.** This slice meets the first half of the [founding demonstration](../design/first-system.md). It creates a useful review cycle with attribution and recoverable versions. The next bridge is a selected finding with a permanent source reference and an explicit Add to Context decision. Agent execution, simultaneous co-editing, voice, a terminal, repository hosting, organization-wide search and multi-instance fan-out stay outside this burst. The test of success is whether a teammate’s evidence changes a decision without exposing unfinished work.

## Trial checks

The isolated Docker suite covers read isolation (including administrators), stale drafts, snapshot reuse, restore, direct and revision messages, and removal of a reader. Two Chrome sessions exercised the editor, avatars, live review and Inbox. A server restart during editing verified that pending text survives reconnect in an open tab. Use the live trial to review the layout and interaction details before amending the release commit.

## Review log

- Draft 1 · Proposed Home, private-first editor, publication, revision discussion and Inbox. Mockup interactions are exploratory. Approved for a live trial. Use Runvil Nexus and rounded rectangular avatars everywhere.
