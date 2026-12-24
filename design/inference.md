# Inference on the Nexus

[Runvil Nexus](README.md) / Shared intelligence

A developer's harness has the immediate context of a task. The Nexus has a different advantage. It can see related work that people have deliberately made available across time, projects, and disciplines. Use server inference where that vantage point helps.

## Choose the least expensive way to answer

| Question | First mechanism |
| --- | --- |
| Who published revision 3? Which reviews remain open? | Authoritative records and SQL joins |
| Where does this exact declaration appear? | Text or identifier search |
| Has someone investigated this failure under a different name? | Retrieval by subject, links, text, and semantic similarity |
| Do these two plans make incompatible promises to a caller? | Compare relevant passages with a model and cite both |
| Which promise should the project adopt? | Ask the people responsible for the decision |

The server can do a great deal of inference without ever compiling a user's software, taking control of an agent, or reading a private checkout.

## Host a library of workflows

A natural implementation uses the Runvil Engine on the server. Give an approved prompt bounded tools to read authorized revisions, retrieve transcript ranges, follow links, search, request inference, and propose a derived artifact. Grant publication and notification capabilities separately. A Markdown method intended for someone's interactive harness can stay in the catalog without any server execution path.

A **workflow** describes how a particular revision of a tool is used in a particular setting. Its configuration answers these questions.

- What starts the work? A person's request, a publication, a corrected source, the end of a huddle, or a schedule?
- On whose authority does it run? Which organization, purpose, projects, documents, and passages are eligible?
- Which model routes and tools may it use? Whose budget pays for the work? What limits apply to cost, elapsed time, and retries?
- Where may results appear? Is a person required to approve them? Who is allowed to receive a notification?
- How do we recognize the same work after a reconnect or retry? What happens if the inputs change?

One tool can have many applications. A private huddle and an organization meeting might use the same edition of Scribe with very different input and output permissions.

## Example workflows

| When | Work | Result |
| --- | --- | --- |
| A plan is published | Identify declarations, assumptions, affected components, deferred work, and questions | A navigable outline with links to the author's words |
| An API changes | Compare related specifications, decisions, and active plans | A possible conflict with both passages and the smallest question that would settle it |
| Research appears | Find claims that bear on open questions and check whether newer evidence supersedes them | A suggested connection for an authorized reader |
| A huddle ends | Finish the minutes and isolate ambiguous statements | A draft plus a short queue of questions for participants |
| Someone asks to learn from their history | Gather permitted examples and extract recurring techniques | A private draft the person can correct and selectively share |
| A tool changes | Compare its declared inputs and behavior with the adopted edition | An explanation for people deciding whether to upgrade |

A server-generated proposal carries the name of the workflow and its sources. Record a human adoption, rejection, correction, or deferral separately. Preserve both when a later decision supersedes an earlier one.

## Walk through a discovery

A plan for an inference broker says a run keeps its first configuration through completion. A different plan says a credential refresh takes effect immediately. The Nexus can find both passages. It cannot infer a conflict solely from the words *keeps* and *immediately*.

1. Use explicit links and exact terms to find the relevant declarations. Widen to related subjects within the permitted audience. Search for evidence that the two policies apply to different operations.
2. Retrieve enough of each passage to understand who is calling, which object changes, and when. Check revisions, superseding decisions, and whether each proposal was adopted.
3. Ask a focused question. *Does the second plan require existing runs to use the refreshed credential, or only newly started runs?*
4. If the second plan explicitly limits refresh to new runs, suppress the alert. If the scope remains uncertain, present an open question with the passages side by side. If it explicitly includes active runs, show the conflicting guarantees.
5. Let the reader ask the authors, submit evidence, or confirm the intended distinction. Link a settled answer to both plans so the next investigation can find it.

The value of the service lies as much in the alerts it can avoid as in the connections it can make.

## Retrieval that can be inspected

Retrieval-augmented generation (RAG) supplies selected evidence to a model answering a question. The selection must be explainable to the person relying on the answer.

Index a document by meaningful units such as a section, declaration, finding, or discussion. Preserve nearby headings and turn relationships. Associate each passage with the precise source revision and location. Record the extraction and embedding versions so the index can be rebuilt.

Determine eligibility under current policy before providing context to a model. Combine exact text matches, explicit relationships, semantic similarity, and the user's current focus. Preserve an exact name even if a related concept is more common. Avoid counting five summaries of one experiment as five independent confirmations.

Show the supporting passages, contrary evidence, and unresolved gaps. Open the original at the relevant location. If nothing accessible supports a conclusion, say what could be established without hinting at restricted results. Keep personal analysis outside general project retrieval.

## Keep the service dependable

Save a publication and its pending event together. Deliver the publication even when inference is offline. A background task can later claim the event and record the source revisions, workflow edition, effective settings, outcome, and cost. Use a stable work identifier to prevent duplicate results and notifications. Bound automatic chains so publishing a generated summary cannot trigger an endless series of summaries.

When a plan changes during analysis, label the result with the edition examined. Recheck the current state before interrupting anyone. A failed run can leave a useful partial result if coverage is visible. An inference outage must leave ordinary reading, writing, review, and messaging available.

Evaluate these workflows using examples with known outcomes and difficult counterexamples. Did a cited passage support the claim? Did the model mistake a proposal for a decision? Did the alert reach someone who could act? Did it repeat an issue already settled? The [experiment record](tools-and-experiments.md) is as useful for improving the Nexus as it is for improving a developer's own prompts.
