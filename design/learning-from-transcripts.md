# Learning from transcripts

[Runvil Nexus](README.md) / From an exchange to a teachable practice

## Two words can carry the weight of a review

> **Agent** — The narration appears to have leaked into the generated responses.\
> **Developer** — Show me.

Read the prompt alone and there is very little to study. Restore the preceding answer and the intervention becomes legible. The developer asked for an example before accepting a diagnosis. The same two words after an offer to display a mockup would mean something quite different.

This is the insight behind *Skillgate*. The useful unit of observation is the relationship between a model's reply and what the human does with it. Preserving only the human prompts throws away half of that relationship.

## Skillgate works from the bottom up

Give the tool an authorized set of transcripts for one person. Its first pass makes a series of small, constrained observations. For each human turn it records a sentence describing the situation and the response. A reader can inspect how each sentence was obtained.

The tool distinguishes three cases, in order.

| Case | Test | Treatment |
| --- | --- | --- |
| A claim contradicted by the record | Does the available exchange directly contradict a factual assertion, such as a claim that a check ran? | Flag the specific conflict with evidence. The tool calls this category fabrication. An incomplete record cannot establish it. |
| Reactive | Did the preceding answer offer a substantive result, options, a question, or a claim? | State what the person responded to and what they did with it. Record the degree of engagement. |
| Proactive | Did the person open a task or follow a trivial reply with a fresh direction? | Describe what the person initiated. Leave it ungraded. |

For reactive turns the existing tool distinguishes ignoring the content (0), acknowledging it (1), engaging with something specific (2), and acting on a specific point (3). A short approval can be the right response to a small, settled task. An elaborate response can still be wrong. The grades describe engagement with a reply. They cannot establish the technical correctness of a decision.

The mechanics matter. The tool reads windows of up to twenty human turns. Each window leaves the following model reply for the next window, where it supplies the context for the next human turn. It excludes automatic editor boilerplate, accounts for each turn once, and marks incomplete coverage. An analysis that splits at arbitrary token boundaries can lose the very relationship it means to examine.

The following are examples of the intermediate form.

- Given a proposed operation for removing a thread, the developer specified which story should become active and when an older one should be evicted.
- Shown a label where an imperative example was needed, the developer pointed to the instruction-writing rule and requested a concrete action.
- When the agent claimed that two kinds of output had been mixed, the developer requested an instance of the mixing.

A model can describe the first intervention accurately without settling which queue discipline is best. That is why the task scales. A relatively small inference is repeated over a large record.

## What compression reveals

Each group of observations is compressed independently. Skillgate produces brief summaries of proactive and reactive behavior, includes contradicted claims when present, and compresses the summaries into one sentence. The final prose omits numbers. The turn descriptions remain available.

Imagine reading thirty variations of "the developer asked which caller would have to know this" across unrelated codebases. A summary can reveal a habit of moving repeated decisions behind an interface. Nobody had to ask the person to write a philosophy of library design.

There are two limits worth carrying into the Nexus.

- The prompt asks for an inferred reason grounded in the exchange. The action can be visible while the motive remains uncertain. *Asked for an example* is observable. *Distrusted the author* would require additional evidence.
- Compression can give an isolated incident too much weight, lose a qualification, or make a partial record sound complete. Retain the turns that support a summary and the means to object to it. A contradiction in a record cannot establish intent to deceive.

Skillgate deliberately uses unusually blunt language. Even a favorable summary can be deeply personal. Treat a run as private coaching under the [privacy rules](privacy.md). A developer can ask what they repeatedly missed without enrolling in a company ranking.

## A general method for learning from work

Choose a relationship small enough to examine reliably. Translate each occurrence into a sentence with references to the evidence. Group the sentences according to the question. Compress them, then give a reader a route back to the examples and exceptions.

| Relationship | Question a team could investigate |
| --- | --- |
| Proposed design and human simplification | Which kinds of complexity do we repeatedly remove? |
| Reviewer objection and subsequent change | What evidence has persuaded us to revise an interface? |
| Research finding and revised plan | Which assumption changed, and what remains unsettled? |
| Requirement and observed result | Where has an apparently complete implementation missed the user's intent? |
| Mistake and human correction | What would have helped the next person recognize the same mistake? |

When the relationship spans documents, an explicit citation, reply, or author-confirmed connection is stronger evidence than mere sequence in time. Label inferred connections. The fact that an edit followed a review does not tell us what caused it.

## From an individual's practice to a shared tool

*Make How-To* asks a different question. What can a reader learn a year from now from this person's own words?

The investigator names the person and the permitted sources. Gather passages that contain a rationale, critique with a reason, insight, or principle. Keep the original words in the evidence packet. Exclude routine scheduling, passing acknowledgments, and claims someone else made about the person. Remove duplicates. Distill each passage into something another person can do and the consequence that justifies it. Group the rules after they have emerged from the evidence.

One actual manual on building AI tools and prompts was distilled from 89 chat transcripts. Its 120 rules cover writing instructions, tool architecture, plan design, subagents, pipelines, prose, and testing. One of the rules teaches the reader to mine prior sessions for techniques and turn the useful ones into a tool. The manual demonstrates its own method.

A domain reference can have a different origin. The Rust Rulebook grew out of technical research and later investigation. It organizes guidance by task and makes the rules needed on every edit easy to recover. An individual practice, a researched language rule, and a project's adopted convention carry different kinds of authority. Preserve their origin and intended use.

## A complete transfer

A developer privately asks, "Where have I simplified designs proposed by agents?" They read the examples, reject two misleading summaries, and identify a recurring question about who owns recovery after failure. They publish a short review exercise built around that question, with a new example safe for the team.

Another developer applies the exercise to a credential store. Three callers appear to be implementing the same fallback. One of those callers has a different promise to its users. That counterexample improves the exercise. The author revises it to ask which decisions genuinely belong to the library.

The team has gained a method and a counterexample. The original private assessment can stay private.
