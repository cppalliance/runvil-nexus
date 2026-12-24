# The first working system

[Runvil Nexus](README.md) / A proposed delivery sequence

## The first demonstration

Put two developers at two computers. Give them different harnesses and no access to each other's working directories. Give Vinnie an active conversation and a plan for changing a public API. Give Michael a piece of research that matters to that change. Use a real project audience and a third account outside it.

The demonstration succeeds when Michael can change the direction of Vinnie's work without taking over his agent, reconstructing its conversation, or scheduling a meeting.

| Action | Observable result |
| --- | --- |
| Vinnie publishes the plan from an editor buffer | Michael receives a notification. He can open an attributed, read-only revision while Vinnie continues editing locally. |
| Michael opens it and comments on a declaration | Vinnie sees Michael's avatar, the selected passage, and the comment in the editor. |
| Michael publishes research and drags one finding onto the plan | Vinnie receives the finding, its author, its revision, and Michael's explanation of its relevance. |
| Vinnie chooses Add to Context | One deliberate click delivers the selected evidence to the intended running session. Vinnie can inspect what arrived. Michael obtains no control of the session. |
| Vinnie revises and republishes | Michael can compare editions, follow the disposition of his finding, and resolve the original thread. |
| A third person tries to find the exchange | Someone outside the audience learns nothing about the restricted work through search, previews, or events. |

Run the demonstration again with a disconnection after the contribution is stored but before the client receives acknowledgment. Restart the server. Verify that one contribution survives, the discussion reopens at the intended passage, and an input cannot be delivered twice by an automatic retry. Repeat with access revoked and with an ambiguous session target. A safe refusal is a correct result in those cases.

Build just enough of the server, editor integration, and data model to make this real. An independent client with a different harness is an early test of whether the design really leaves people free to work their own way.

## Follow the knowledge further

Each later demonstration should answer a question that the first one leaves open.

### 1. Can the next person find it?

Have someone outside the original project, with legitimate access to the research, approach the same failure under a different name. Find the relevant passage and explain why it applies. Repeat with contrary evidence, an outdated edition, and restricted sources. Test both discovery and restraint. Add PostgreSQL text search, explicit relationships, and then semantic retrieval as each becomes useful.

### 2. Can the team recover the reasoning?

Start a huddle from a declaration. Save the announced record. Let Scribe draft the minutes, flag an unclear speaker, and accept a correction. Link the confirmed decision to the next plan revision. Later, walk from the declaration back to the deciding exchange. Test a missing transcript segment and a participant who joins late.

### 3. Can one person's experience teach another?

Publish selected agent exchanges. Let their author run a private analysis, inspect its observations, and release a useful technique with a suitable example. Have another developer apply it without gaining access to the private material. Test that project search and background inference cannot disclose the analysis.

### 4. Can the team improve its own tools?

Publish a plain Markdown method and a Runvil prompt. Apply a pinned edition, change one part of the method, and compare results on common evidence. Let a second researcher contribute an independent run. Have the project choose an edition and record the reason. Test that upgrading a catalog entry never silently changes an adopted workflow.

### 5. Can someone else operate the Nexus?

Install the packaged service on a private network. Upgrade it, interrupt it, restore it, and export an authorized collection that remains readable offline. Repeat with managed storage and multiple service instances before offering a hosted service.

## What to learn from use

Ask the people doing the work for an example of a question that changed a design. Trace how it traveled. Look for the point at which either person had to copy text, track down a revision, re-explain a session, or repeat an investigation. Examine unwanted interruptions and missed connections with the same care as useful suggestions.

A good outcome can be a smaller plan, an avoided implementation, a precise disagreement, or confirmation that an existing design is sufficient. Keep personal coaching private. Improving the collaboration product does not require a leaderboard of contributors.

## Decisions to leave open until there is evidence

| Decision | Evidence that would settle it |
| --- | --- |
| Which host integration should ship first? | A real session can expose the selected document, accept authorized input, and report delivery without leaking unrelated context. |
| Which shared material also belongs in Git? | A team can round-trip a useful project while preserving history, links, and audience boundaries. |
| Which inference should run automatically? | Reviewers consistently find a class of results worth the interruption and cost. |
| Which personal processing must stay on the client? | People understand the proposed destination and can choose a deployment they trust with the material. |
| How long should each type of record survive? | Participants and operators can explain the consequences of correction, departure, withdrawal, and restoration. |
| When should we separate deployments or service processes? | A measured load, reliability need, or trust boundary requires it. |

A new feature earns its place when it helps a person contribute judgment, helps someone else recognize its value, or preserves the conditions under which people are willing to share it.
