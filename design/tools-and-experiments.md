# Tools and experiments

[Runvil Nexus](README.md) / A shared repository of methods

A colleague can help with a difficult review today. They can also leave behind a way to conduct that review tomorrow. The second contribution can keep improving as people try it on problems the author never encountered.

## A tool is a publication someone can apply

The Nexus catalog supports two forms from the beginning.

| Form | What the author supplies | Where it runs |
| --- | --- | --- |
| Markdown instructions | A readable method, examples, constraints, and a description of the desired result | A compatible agentic harness chosen by the developer |
| Runvil prompt | Markdown with programmable orchestration in Lua, declared inputs, and required tools | A Runvil Engine on the client or in an authorized server workflow |

A team can adopt the catalog while using different editors, harnesses, models, and inference providers. A programmable prompt can make the sequence of operations and mechanical checks reproducible. Model answers and the external evidence available to a run can still vary.

A reference such as a rulebook can simply be added to context. A method such as *Architect* can guide an ongoing conversation. A prompt such as *The Briefer* can conduct an investigation with many stages and calls. Let authors describe the intended use.

## What a reader sees

A tool page should answer what the tool does, who wrote it, what it reads, which capabilities it needs, what it produces, and how to recognize a good result. Include the source, examples, revisions, reviews, known limitations, and experiments people chose to publish. Let a reader follow changes, save a favorite, compare two editions, or recommend one to a project.

From a plan, **Apply Tool** might offer *Library Review* for a proposed declaration, *What to Steal* for comparative research, and *Architect* for consolidation. Explain which aspect of the selection suggested each tool. The choice belongs to the person at the editor.

Resolve an edition before use. Show what data will leave the client and which capabilities will be granted. Opening a tool page displays its source. Running it is a separate operation. A project may recommend or adopt an exact revision. The next publication gives adopters a diff to review.

## Every improvement can be reviewed

Suppose Michael changes the library review method to ask reviewers for their first prediction before showing them the implementation. He can publish a proposed revision, explain the problem, and attach two reviews of the same interface using the two editions. Others can challenge the test, repeat it, or try a more demanding caller.

Save the claim under test in plain language. *Does the new procedure expose an ambiguity that reviewers miss once they have read the implementation?* A longer report by itself provides little evidence.

## The engineering record of a prompt

*The Briefer* is a Runvil prompt for investigating an institution, market, or other entity. It asks what the subject accomplishes, who can change its course, and which evidence would change the verdict. Its development left several useful publications.

| Publication | What it lets another person do |
| --- | --- |
| Prompt source | Inspect and run the method |
| Evaluation procedure | Examine one stage and choose a fair comparison |
| Trace | Follow the question, intervention, and result of each round |
| Techniques | Apply lessons learned while developing this prompt to other prompts |
| Reports and comparison reader | Inspect the evidence, compare editions, and challenge the conclusions |

The trace records 50 numbered rounds. Across revisions, 29 fresh full reports used 2,292 model calls. Seven other attempts failed and four were canceled. The record distinguishes those attempts from recovered reports, resumed runs, and controlled checks on existing evidence. That distinction lets another person tell what was actually tested.

One investigation missed a later financial filing. Introducing the missing observation into an existing record changed the verdict. The experiment established that the conclusion was sensitive to that evidence. It could not establish whether a fresh investigation would find the filing.

A second question remained open. How much of the difference between two models arose from their judgment? Earlier comparisons let each model do its own research. The proposed experiment held the observations, source links, and prior analysis fixed and changed the model only from synthesis through review. The experiment was canceled before launch. A well-kept trace tells the next investigator exactly where to begin.

## What to share about an experiment

Encourage authors to record the following when relevant.

- The question, comparison, expected improvement, and observation that could disprove it.
- The exact tool revisions, input, selected evidence, and stages held constant.
- The model assigned to each role, effective settings where known, tools available, and conditions that may differ between runs.
- Whether each result came from a fresh run, replay, resumed run, edited draft, or controlled intervention. Keep failed and canceled attempts distinguishable.
- Measured time, model calls, usage, and cost where available. Mark estimates. A count of citations tells us little about whether the sources support the claims.
- Reports, human observations, limitations, and the next unanswered question.

A private execution journal may contain credentials, private context, or unrelated material. Let the investigator construct a shareable evidence packet. If a missing input prevents reproduction, say so. Publishing a result never implicitly publishes the journal.

## A comparison is a place to collaborate

Open two reports beside one another with selectors for subject, tool edition, model, and run. Let a reviewer follow a citation, select the exact claim that seems unsupported, and submit a correction to the author. Distinguish a model finding better evidence from a model making a better inference on identical evidence.

Someone with spare time or access to a different provider can pick up an open experiment, run it independently, and submit the result. The author can compare the work, change the prompt, or extract a general technique. Useful lessons from the Briefer include giving each call one decision, separating observation from interpretation, checking the claim behind a citation, and letting Lua perform checks it can prove.

A new method ought to be shareable as a file. Where it needs only capabilities the Nexus already supplies, adding it to the catalog should require no change to the server.
