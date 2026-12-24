# The information model

[Runvil Nexus](README.md) / What must survive

Consider a review that changed a design. We want a future reader to recover the plan as the reviewer saw it, the exact objection, the evidence someone supplied, the author's decision, and the revision that implemented it. None of those facts should depend on a filename remaining unchanged or a model remembering what happened.

## Markdown, Git, and PostgreSQL

A directory of Markdown files in Git is a compelling starting point. It already provides portable text, revision history, diffs, a familiar review mechanism, and the ability to inspect a project offline. Much of the knowledge that inspired the Nexus exists in exactly that form.

The surrounding service has a different workload. People edit account details, join projects, attach a passage to a plan, exchange messages, revise audiences, maintain unread positions, and search across related records. A private assessment and its source may have different readers. Putting both in the same widely cloned history makes that boundary difficult to maintain.

The proposed starting point is **PostgreSQL as the authoritative service record**, including the published Markdown for each revision. Git remains a useful source and destination for project files. We can test a Git-backed document store later without changing what a publication means. Choose one authority for each revision so a failed write to a second system cannot leave two competing versions of the truth.

| Material | Proposed home |
| --- | --- |
| Accounts, avatars, profiles, membership, grants, subscriptions | PostgreSQL, including small avatar images |
| Published Markdown, validated metadata, relationships, and history | PostgreSQL, with Markdown import and export |
| Chat, transcript turns, review threads, inbox state, decisions | PostgreSQL |
| Images, diagrams, audio, large attachments, experiment bundles | Small objects can live in PostgreSQL. Store large bytes in a managed directory or object store with a protected database record |
| Personal assessments, observation sentences, and run records | PostgreSQL under restricted policies, or entirely local when chosen |
| Search text, embeddings, and extracted references | Rebuildable indexes keyed to source revisions |
| Presence, typing indicators, active connections | Memory with expiration |
| Local drafts, credentials, harness state, private execution logs | Developer's environment unless specifically selected for an eligible operation |

## Stable identity and exact evidence

A **publication** is a named work with a stable identity across revisions. A **revision** is the content as issued at a particular time. A **passage** identifies a part of one revision. A **contribution** is an attributed act that brings some material to bear on a target. One person can contribute another person's publication.

Use a stable link to a publication when the reader wants the current edition. Pin a revision whenever a finding, comment, tool run, or decision depends on what was there. Use a passage when precision matters. Keep the original selection with enough location and neighboring text to show it accurately. A typed link such as *supersedes* carries meaning that a Markdown hyperlink alone may leave unstated.

### A worked example

| Record | Meaning |
| --- | --- |
| P17, revision 1, declaration D | The plan Vinnie showed the team |
| T8 | Alice's open question attached to D |
| P42, revision 2, section 3 | The evidence Michael selected |
| C9 | Michael's contribution linking that exact section to D with a note for Vinnie |
| P17, revision 2 | Vinnie's revised plan, citing C9 |
| T8, resolved by Alice | Alice checked the change and closed her question |

If P42 acquires a third revision, C9 still shows the evidence Michael sent. If Vinnie renames P17, every relationship survives. If the declaration disappears, the reader can still see it on revision 1 under the retention policy.

That record does not tell the team what Vinnie sent to his agent. Delivery belongs to the client and can stay private. An explicit citation or response is stronger evidence of an adopted idea than a log of button presses.

## A relational sketch

These groups suggest how to organize the tables. Choose the exact schema against the queries below. Keep organization identity on scoped records and prevent links from silently crossing organizations. Public identifiers should remain stable across renames and exports.

| Group | Records and important relations |
| --- | --- |
| Identity | Accounts, organizations, memberships, groups, profiles, avatar assets |
| Work | Projects, project members, communities, subjects, repositories, adopted tool revisions |
| Publication | Documents, revisions, contributors, attachments, links to projects and subjects |
| Review | Anchors, contributions, threads, replies, dispositions, decisions, superseding decisions |
| Conversation | Rooms, participants, messages, sessions, turns, corrections, media references |
| Authority | Ownership, audiences, grants, allowed processing purposes, retention rules |
| Delivery | Subscriptions, durable events, recipient notifications, read positions, deduplication keys |
| Inference | Workflow definitions, runs, input revisions, output revisions, usage, approvals |
| Discovery | Source passages, search vectors, embeddings, extraction versions, stale flags |

Make common operations simple to express. A document belongs to many projects through a membership table. A contribution has an actor, time, note, audience, target, and optional source. An independent experiment can refer to several inputs and outputs. Store references with enforced integrity where practical. A research finding, rulebook, and plan can share the same publication machinery.

## How much document metadata?

Keep a small set of facts the service must understand. They include identity, organization, owner, authorship, title, kind, audience, current revision, and timestamps. Each revision records its author, predecessor where applicable, publication time, media type, content, and source information.

Preserve original Markdown and YAML front matter. Common fields such as an overview and task status can be parsed for display and search. Keep unfamiliar fields intact. A malformed checklist should not prevent someone from reading a plan. A field inside an uploaded document cannot set its audience, impersonate an author, or grant execution rights.

Separate authored assertions from inferred subjects, links, and summaries. A person can promote a suggestion into a confirmed relationship. Keep who did so and which evidence they accepted.

## Queries to design around

- Show open questions on plans I own, grouped by project and ordered by last activity.
- List the reports Michael submitted to this plan, with the edition and passage sent each time.
- Find publications that depend on a superseded decision and have yet to be reviewed.
- Restore my inbox after a week away without replaying every presence change.
- Find all authorized uses of an exact declaration and then search for similar failure modes in other projects.

Start with relational indexes on organization and membership, project and document, document and revision number, target and thread state, source and relationship type, room and message order, and recipient and event position. Enforce unique revision numbers per publication. Index both directions of frequently traversed relationships. Use PostgreSQL full-text search for language, direct lookup for symbols, and evaluate pgvector for semantic retrieval. Measure representative queries before partitioning tables or introducing another service.

## Portability is a test

Export a selected, authorized collection as readable Markdown, media, and a manifest mapping stable identities, revisions, authors, and relationships to files. Produce relative links and preserve the distinction between a current link and a pinned one. Omit restricted material, including revealing filenames and dangling private references. A Git repository can hold the shareable export.

Open the export without Workshop. Can someone read the plan and find the evidence? Import it into an empty installation with a deliberate audience mapping. Can the same contribution still resolve to the original passage? Can the search index be rebuilt without inventing a decision or rerunning a personal assessment?

An export is a publication operation. Disaster recovery additionally needs the protected database, media, configuration, and a tested restoration procedure.
