# Runvil Nexus plans

The [founding documents](../design/README.md) explain what the Nexus is for. Each plan describes one change in enough detail for someone who missed the design conversation to implement it, test it, and pick up unfinished work.

Use `YYYY-MM-DD-N-short-description.plan.md`. Start at `1` each day and take the next unused number for each additional plan. For example, `2026-12-24-2-pin-research-revisions.plan.md` would be the second plan saved that day.

## Example

This example takes one interaction from [A day in Workshop](../design/workshop.md). The task list records progress. The body explains what a caller can rely on and how to prove it.

```markdown
---
name: Pin the research a reviewer sends
overview: Open the exact passage Michael sent even after he revises the report.
todos:
  - id: pin-passage
    content: Save the source revision and selected passage with the contribution.
    status: pending
  - id: verify-delivery
    content: Check delivery after a revision, a restart, and a change of access.
    status: pending
isProject: false
---

# Pin the research a reviewer sends

## Caller contract

Michael attaches section 3 of revision 2 to Vinnie's plan. He publishes
revision 3 before Vinnie opens the notification. Both Read and Add to
Context must use the passage Michael selected in revision 2.

## Decision

Resolve the selection when Michael sends it. A link to the latest edition
could silently substitute evidence Michael never reviewed. Check Vinnie's
permission again at delivery, since his access may have changed.

## Implementation and tests

1. Publish revisions 1 and 2 with different text in section 3. Attach
   the passage from revision 2 and verify the stored reference.
2. Change section 3 in revision 3 and restart the server. Compare the text
   displayed by Read with the text delivered to a recording test harness.
   Both must match the original selection.
3. Revoke access before delivery. Verify that neither the preview nor
   the harness receives the restricted text.

## Scope

Locating the equivalent passage in a newer revision is separate work.
```

## Keeping a plan useful

Keep task IDs stable as work moves from `pending` through `in_progress` to `completed`. Record what was verified and any decision that changed during review. Leave unresolved questions visible to the next person.

Choose headings to fit the work. A public interface may need exact declarations and before-and-after caller examples. A migration may need a recovery procedure and a test against existing data. A change spanning repositories should identify the affected callers and the order in which the changes can be verified.
