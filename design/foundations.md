# The transfer of human judgment

[Runvil Nexus](README.md) / Founding principles

## The premise

The scarcest resource in a development team is human judgment.

A developer with an agent can produce more text, more alternatives, more experiments, and more code than a colleague can reasonably inspect. The colleague might have exactly the experience that would change the outcome. Often what the author needs is one question, one counterexample, or five minutes of another person's attention at the right time.

A colleague reads a proposed database migration and asks, "What happens to the clients that still send the old identifier?" Consider how much work that sentence represents. Someone remembered the clients, recognized the unstated assumption, anticipated the break, and chose to intervene before the team committed to an interface. A few words can redirect days of machine work.

The Nexus exists to make that intervention easy to offer, easy to understand, and easy to put to use. The measure of its success is what people can accomplish with one another's judgment.

## How the idea emerged

In the conversation that gave rise to this design, the agent already had access to a directory full of plans, research, transcripts, tools, and reports. Its first proposal included a service for scheduling developers' workers. The human explained that each developer already had a way of getting work done. The agent then assumed the server had little use for inference. The human corrected that assumption too.

What followed was a series of small contributions, often just a path to a file. A research report showed what a colleague could contribute. A saved plan showed where the contribution belonged. A tool for extracting expertise, presented alongside a manual distilled from 89 conversations, showed what the organization could learn from the record of its own work.

The files were there from the beginning. The human saw what was missing from the agent's understanding and selected the evidence that would change it. The sequence mattered. A final specification would preserve the resulting architecture and lose most of the lesson in how it was reached.

**The choice to bring an existing piece of knowledge to someone's attention is itself a contribution.** It deserves an author, a place for an explanation, and a way to reach the work in progress.

## Principles

### 1. Leave production in the hands of the individual

People bring their own inference, agents, harnesses, workers, checkouts, credentials, and working habits. They may use Workshop, an extension in another editor, or a tool the team has never heard of. A person can contribute excellent judgment without running an agent at all.

The Nexus coordinates the exchange of knowledge. Building a customer's product, allocating their development machines, and directing their coding agents remain outside its remit. The Nexus can use substantial inference of its own to understand and connect the material people share.

### 2. Make a contribution cheaper to use than to reproduce

The researcher should be able to offer work where it matters. The recipient should see the author's explanation, inspect the source, and place the relevant material into a running conversation without reconstructing the investigation or briefing a new agent.

One click is a meaningful design constraint. It places the effort of finding the right revision, assembling the context, preserving attribution, and delivering it to the right session on the software. The person spends that click exercising judgment.

### 3. Preserve the conversation that produced the result

A human prompt can contain decades of experience compressed into a few words. Its significance often depends on the answer immediately before it. Preserve the exchange, including the proposal that drew a correction, the alternatives a person rejected, and the doubt that sent someone back to the evidence.

A plan must still stand on its own. A future reader should be able to follow it without replaying a month of conversations. The record of how the plan came about serves a different reader, the one trying to understand why.

### 4. Let people contribute without waiting for an assignment

A person can see a published plan, investigate a concern independently, and offer a finding. They need no claim on the author's time or machine. Another person can discover the investigation later. The original author can go on vacation and the work can still teach someone.

### 5. Spend attention on the decisions that become expensive

Names that escape a module, contracts between people, persistent formats, and public declarations grow harder to change as other work depends on them. Expose those decisions early. Let reviewers see the drawing while a change still costs a sentence. Automate the work of tracing consequences, gathering evidence, and checking a design against an agreed rule.

### 6. Keep the human in command of the next action

Receiving a suggestion, sharing it with an agent, believing it, and adopting it are distinct acts. A reviewer can offer context. The recipient chooses what enters their session. A model can identify a possible decision in a meeting. The people responsible for the decision can confirm or correct it.

Silence, presence, a read receipt, and an agent's confident prose confer no approval.

### 7. Preserve the difference between evidence and interpretation

A transcript records what someone said. Minutes record someone's understanding of the discussion. A plan records what its author intends. A test records an observation under particular conditions. A model can derive useful guidance from all four. Keep the distinctions available to the next reader.

When a person asks "Why do we believe this?", they should be able to travel back to the evidence, see uncertainty, discover later corrections, and disagree.

### 8. Let knowledge cross project boundaries with permission

A lesson about cancellation can outlive the library in which someone learned it. A private review may contain a principle worth teaching to the entire organization. Give the author a way to publish that principle without exposing the private exchange. Keep an individual's room to think, fail, and learn intact.

### 9. Share the methods that create knowledge

A research report can answer a question. A research method can improve every subsequent investigation. Let people publish both. Give a tool the same opportunities for review, experiment, attribution, and revision as any plan it helps produce.

### 10. Make the record useful beyond the product

Someone should be able to read an exported project with a text editor. Preserve Markdown, original media where authorized, stable references, and enough information to understand the relationships. A team's intellectual history should survive a change of software, model provider, or hosting arrangement.

## The test of value

Imagine removing the Nexus after a year. Which questions can the team now answer that used to require finding a particular person and hoping they remembered? Which mistakes did someone catch early? Which principles can a new colleague apply on their first day? Which investigations were worth doing once?

A count of generated documents, model calls, or messages cannot answer those questions. Start with [one exchange between two developers](workshop.md).
