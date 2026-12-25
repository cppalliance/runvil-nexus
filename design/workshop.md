# A day in Workshop

[Runvil Nexus](README.md) / The client experience

## The work is already under way

Vinnie has a local checkout, an editor, and an agent conversation that has been running since morning. The two of them have a plan for changing the conversation format used by an inference client. The plan includes a database change, a public Rust declaration, and a migration for existing callers.

Michael has a different editor, an independent agent, and access to other model providers. Both have joined the same project on the Nexus. Neither needs access to the other's checkout or private session.

## Publish a moment in the work

Vinnie presses **Publish** in the Markdown editor. Workshop previews the exact document, title, audience, and notification destination. It points out local references that other readers cannot open. Vinnie can include a related file, leave a reference unresolved, or remove it. Publishing the plan leaves the rest of the working directory and the agent conversation private.

The Nexus records an immutable first revision under Vinnie's name. A short notification reaches the people following this project's plans. A client can play a sound for a new publication.

> **Vinnie published a plan**\
> A shared conversation format · Revision 1\
> Open · Follow · Dismiss

Vinnie can keep working immediately. Changes in the local buffer are private until the next publication. A recipient sees exactly what the author chose to show.

## See who is reading

Michael opens the plan read-only. His avatar appears in the document header for the other participants. Alice joins. A small overlay can show who is looking at which revision, even while Vinnie has a newer draft open.

**Avatars are always rounded rectangles, never circles.** This applies at every size in every client, including photos, initials, and placeholders.

Presence lasts for the viewing session. A disconnected client eventually disappears. People viewing two revisions should be able to tell. An avatar means that a reader has the document open. It says nothing about how much they have read.

Alice selects the declaration for a message block and comments. Vinnie sees the selection and a speech bubble inside the editor.

> **Alice** · On the definition of a message block\
> If we discard a block whose text is empty, can we still send the next request to the provider?\
> **Send to Agent** · Reply · Resolve

The thread stays attached to that passage of revision 1. Vinnie can reply, invite others into a huddle about the selection, or let the comment wait. A reviewer can participate asynchronously in the same thread tomorrow.

## A colleague brings evidence

Michael remembers a case involving a signed block. He uses his own agent to investigate, checks the examples, removes a claim that the evidence does not support, and publishes his research.

He drags the published report onto the declaration in Vinnie's plan. Workshop offers a picker and a keyboard command for the same operation. Michael chooses section 3 and adds a note.

> **Michael submitted research**\
> Replaying a provider conversation · Revision 2 · Section 3\
> "The first request succeeds. The second can fail if you drop an empty block carrying a signature. I included a two-request example."\
> **Add to Context** · Read · Reply · Dismiss

This is a **contribution**. It connects a particular source to a particular piece of work, carries Michael's reason for making the connection, and can reach Vinnie directly. Michael could have used a report someone else wrote months ago. Authoring the report and recognizing its relevance are separately attributable contributions.

If Vinnie cannot read the report, the Nexus tells Michael before he sends it. Michael can request access for Vinnie or prepare a shareable account of the finding.

## One click into the right conversation

Vinnie's active conversation is visible beside the plan. He presses **Add to Context**. The client already knows which session and provider will receive the material. It fetches the pinned text and supplies the harness with an attributed contribution. An illustrative rendering follows.

> Michael linked section 3 of *Replaying a provider conversation*, revision 2, to the message block declaration in revision 1 of your plan.
>
> Michael's note and the selected research follow, including the two-request example and its source references.
>
> The author has asked you to consider this evidence in the current design.

Workshop supplies the actual text. A link to a document the agent cannot open would defeat the operation. The local harness preserves the distinction between the user's request and quoted material. A sentence in the report cannot grant tool permissions.

The ordinary case takes one click. A few cases need a different affordance.

- **Several sessions.** Show the target next to the action. Ask for a choice if the target is ambiguous. A background notification must never guess which session to steer.
- **A busy agent.** Queue the contribution at a supported input boundary and show whether it is waiting, delivered, or failed. A retry must avoid inserting the same contribution twice.
- **A large report.** Show the size and an estimate of context cost. Offer the selected passage, the whole report, or a clearly labeled digest. Never silently truncate the evidence.
- **Several comments.** Let Vinnie select three of five and send them together with a single instruction. Preserve their authors and anchors.
- **An incompatible harness.** Offer a readable, attributed Markdown bundle for manual use. A client reports success only when it knows what succeeded.

The receiving developer can choose **Discuss with Agent** to explore an objection or **Apply Suggestion** to request a local edit. The published revision stays unchanged. The Nexus never needs the receiving conversation to deliver a contribution.

## Close the loop

The agent proposes retaining the original order of blocks and adding a replay test. Vinnie accepts the test, revises the declaration himself, and selects **Publish Update**. The Nexus records revision 2 of the plan. He links the change to Michael's evidence and replies to Alice.

> **Vinnie published revision 2**\
> A shared conversation format · View changes · Open your thread

The original discussion remains readable on revision 1. If a selected passage moved intact, Workshop can show the corresponding passage in the new revision. If the match is uncertain, it offers the original and asks a person to relocate the thread. Alice can check the change and resolve her question. A new revision alone never resolves it.

A year later, someone wondering why empty blocks survive serialization can follow the declaration back to a question and a two-request example. They need neither access to Vinnie's private conversation nor an appointment with Michael.

## Where the client lives

Workshop can provide the whole experience. An extension in Visual Studio Code, Zed, or another editor can implement the same protocol. The first integration question for each host is which capabilities it actually provides.

| Client capability | What it enables |
| --- | --- |
| Read an editor buffer and selection | Publish a snapshot and anchor a comment |
| Show project events and document overlays | Notifications, avatars, and review threads |
| Obtain an authorized transcript or import an export | Publish all or part of a conversation |
| Address a session and submit input | Deliver attributed context to a running harness |
| Receive a delivery acknowledgment | Tell the user whether the session received the input |

A host can support any subset. One teammate can read and review without a harness. Another can use all five. The [server protocol](server.md) must accommodate both.
