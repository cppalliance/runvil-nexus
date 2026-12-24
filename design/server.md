# Running a Nexus

[Runvil Nexus](README.md) / Proposed architecture and delivery

## Responsibilities

| Component | Responsibility |
| --- | --- |
| Runvil Workshop or an editor extension | Edit, publish, show activity, capture eligible conversations, and deliver selected material to a local harness |
| Developer's harness, Gateway, agents, and workers | Do the developer's work using their chosen inference, tools, credentials, and environment |
| Runvil Nexus | Manage identity, publications, communication, review, discovery, and authorized server inference |
| Runvil Engine | Execute programmable prompts where a client or the Nexus has authorized them |
| PostgreSQL and media storage | Preserve the shared and private service records under their respective policies |

The Nexus has no need to check out a developer's repository, compile their application, host their shell, or schedule their agents. A server inference task such as producing minutes belongs inside the service. A task to change a library belongs to the person doing the work.

## Start with one deployable application

A Rust service fits the existing Runvil ecosystem. Use Tokio for asynchronous work, Axum for HTTP and WebSocket endpoints, Serde for protocol messages, SQLx for PostgreSQL, and structured diagnostics through tracing. These are starting choices. Keep protocol types independent of the desktop UI and database representations. Version the protocol so independently updated clients can negotiate features.

```text
    Workshop             Editor extension
        |                       |
        +------- HTTPS / WSS ---+
                     |
             TLS endpoint
                     |
              Runvil Nexus
       +-------------+--------------+
       |             |              |
   PostgreSQL    Media storage   Runvil Engine
                                     |
                            Approved inference route
```

Begin with modules for identity and access, publications, conversation, search, event delivery, and background inference. A single service can run them initially. Bound inference concurrency and keep slow model calls off interactive request paths. If usage warrants it, run the same image in a separate background processing role. It consumes durable Nexus jobs and never dispatches work to a developer's machine.

Use established authentication such as OpenID Connect where appropriate. Keep identity mapping and project authorization in the service. A host administrator configures the deployment's model routes and secrets separately from users' personal Gateways.

## Follow one publication through the system

1. Workshop submits a snapshot over HTTPS with an operation identifier and the revision on which the author based the change.
2. The server authenticates the caller, checks publication rights and audience, and detects a stale base. If two clients edited the same revision, show the competing versions to the author. Do not silently discard either draft.
3. In one database transaction, store the revision, update the current pointer, and append the event that announces it. A retry with the same operation identifier returns the existing outcome.
4. Deliver events to eligible connected clients over secure WebSockets. A durable inbox covers absent clients. A separate background action can index the revision or run an approved prompt.
5. A recipient opens the exact revision over HTTPS. Comments and contributions are durable writes with their own events. Viewing presence is a short-lived signal.

This gives live collaboration around a stable snapshot. Concurrent editing of the same text is unnecessary for this workflow.

## Handle disconnection as ordinary behavior

A client keeps a resume position for each authorized event stream. On reconnect it asks what it missed. The service rechecks membership, supplies eligible changes, and offers a current snapshot if the old position has expired. Deduplicate events by stable identifier. An old position must never restore access that has since ended.

A connected client renews its viewing presence. Leaving closes the subscription. An expired connection loses its avatars even if no clean disconnect arrived. When several instances serve a room, distribute presence with short lifetimes. PostgreSQL notifications can initially wake instances to read durable events. A missed wakeup must be recoverable from the stored record.

Huddles add a separate media problem. Use the control connection for joining a room, permissions, and transcript events. Evaluate a real-time media transport such as WebRTC with suitable relay, conferencing, and transcription support. Preserve speaker identity where possible. Measure capture gaps and latency. Successful document synchronization does not establish that group voice works.

## Deliver one server in several environments

A container image packages the application and its runtime. A registry holds versioned images. A running container can be replaced. A database and media volume hold durable information outside the container. Keep credentials and environment-specific addresses out of the image.

Publish a versioned Linux OCI image usable with Docker, a Compose example, database migrations, and an operator guide. A native Rust executable can serve administrators who already manage services directly. Keep the application portable across the supported environments.

| Deployment | What runs where | Operating responsibility |
| --- | --- | --- |
| Developer machine or private network | Docker Compose starts the Nexus and PostgreSQL with persistent volumes. Add a TLS proxy such as Caddy for network service. | The team maintains the host, storage, updates, access, and recovery. |
| Rented virtual machine | The same arrangement on an Amazon EC2 or Google Compute Engine instance | The provider supplies the virtual computer. The team operates its software. |
| Managed AWS deployment | An image in ECR runs on ECS with Fargate behind an Application Load Balancer. RDS supplies PostgreSQL and S3 can hold media. | Configure service capacity, network access, database recovery, credentials, and costs. |
| Managed Google Cloud deployment | An image in Artifact Registry runs on Cloud Run with Cloud SQL for PostgreSQL and Cloud Storage for media. | Account for request timeouts, reconnects, background task lifetime, and cross-instance delivery. |

A managed container service handles more of the machine lifecycle. A managed database can take on operational duties such as scheduled backups. The operator still owns the recovery objective and must verify a restore. Real-time connections can be replaced by deployments, timeouts, and load balancers on any platform. Never depend on keeping one socket or reaching the same instance forever.

For a first shared installation, a single Linux virtual machine with Compose is enough to test the collaboration model. For an always-connected managed service, long-running containers on Fargate are a reasonable candidate. Compare actual connection hours, inference and transcription costs, media traffic, database load, and operational effort before choosing a provider.

## Operate it without losing the record

- Pin a release. Check configuration, storage access, and database readiness at startup. Coordinate schema migrations before serving incompatible clients. Document the recovery path for an interrupted upgrade.
- Back up the database and media consistently. Test restoring a publication, its attachments, discussion, and access boundaries on a clean deployment. Rebuild derived indexes as needed.
- Record service health, event lag, failed deliveries, inference usage, and job latency. Keep message bodies, prompts, secrets, and assessment text out of ordinary operational logs.
- Separate organization data even in a shared deployment. Test cross-organization isolation with real queries, event streams, media requests, and background jobs before offering hosted tenancy.
- Scale what is measured. Add replicas, shared event distribution, dedicated media infrastructure, or a separate inference queue when a demonstrated bottleneck justifies them.

The first architectural milestone is a server restart while two people are reviewing a plan. Both clients should recover the discussion and correct revision without either participant doing the review twice.
