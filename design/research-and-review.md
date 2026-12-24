# Research, plans, and review

[Runvil Nexus](README.md) / Work before implementation

A plan is an unusually good place to bring people together. The problem has become concrete enough to criticize. The solution is still cheap to change.

## Publish research on its own terms

An investigator can start from curiosity, a colleague's open question, or an unexpected result. They can use a private notebook, local agents, a research prompt, a debugger, or a conversation with an expert. The team benefits when the investigator curates the result.

A useful report says what question was asked, what sources were examined, which observations mattered, what could not be established, and what might change the conclusion. Let the author publish a short answer with a detailed evidence packet behind it. A reader who only needs the answer should be able to find it. A reader about to commit to a costly design should be able to check it.

The research tool *What to Steal* provides one example. It profiles the subject's existing strengths and deficits, surveys reference implementations, investigates promising techniques, examines their origins, ranks findings by payoff, and checks citations. A good comparison also records where the subject already does better and which problems the team should avoid importing.

If one finding bears on a plan, the researcher can send just that finding with its evidence. The rest of the report remains independently discoverable. A later proposal can dispute the recommendation while continuing to rely on some of the observations.

### An example from the inference client

One investigation examined which model API features a gateway could absorb. A later design needed to support direct calls as well. The new constraint moved translation into a shared client that both paths could use. Evidence about replaying signed blocks remained relevant under either architecture.

That history contains three different things worth preserving.

- An observation about what a provider requires on a subsequent request.
- A recommendation based on the assumption that the Gateway handles translation.
- A later design decision that changes the assumption.

A search for the current decision should find the third. A reader asking why the earlier recommendation was reasonable needs all three. Keep the superseded proposal and record which decision replaced it and where.

## Keep the plan intelligible to a fresh reader

The *Architect* method accumulates decisions, requirements, constraints, risks, assumptions, rejected alternatives, and open questions as a conversation proceeds. It consolidates related material, preserves rationale, and brings a conflict between human instructions back to the person who can settle it.

A plan ready for handoff contains enough information to guide a person or agent without the original conversation. One proven outline is below.

| Section | Question it settles |
| --- | --- |
| Product requirements | Whose problem are we solving and why? |
| Functional specification | What behavior can a user or caller depend on? |
| Technical design | What will carry that behavior and where are its boundaries? |
| Testing plan | What observations would demonstrate success or expose a mistake? |
| Decision record | What was chosen, rejected, assumed, or deferred, and by whom? |
| Project survey | What already exists and which callers depend on it? |
| Execution instructions | In what order can the work be performed and checked? |

The outline is a useful tool. Workshop also accepts a paragraph, a set of declarations, or another planning method. Existing Runvil plans vary considerably. Some carry a list of task identifiers and recorded states in YAML front matter. Others carry progress markers next to each step or a single status for the plan.

Workshop can render a checklist, questions awaiting answers, changed declarations, and proposed tests from material already present. Show the source revision and distinguish authored fields from inferred ones. A saved task marked complete says what was recorded at that time. It cannot certify the state of a checkout today.

## Bring review forward to the declaration

The *Foreman* method spends human attention on what other code will depend on. It shows each new, changed, or removed public declaration during design. It groups declarations with their callers, tests, and implementation steps. It estimates difficulty by the judgment a change demands. A short signature can require more thought than hundreds of lines behind it.

Workshop should let a developer select a declaration in an evolving plan and request review immediately. A finding that changes the declaration goes back into the plan before the affected step proceeds. The author's local process can later build, independently review, fix, and check that the resulting interface still matches the drawing. The server can record what participants report about those steps. It never needs to run the build.

## Review from the caller's position

The library review method begins with one question. How much functionality is available, and how little must a caller know to use it correctly?

1. Show the public declarations and comments first. Choose a routine task, a failure to recover from, and a plausible change in requirements.
2. Have each reviewer record which operation they would call, what they expect it to do, and every question that would send them to the implementation. Keep the first answer.
3. Reveal the implementation evidence and the other reviews. Compare expectations with actual behavior. A reader cannot reliably forget an implementation they have already seen.
4. Repeat the same tasks against the proposed revision. Ask which decision, dependency, or opportunity for error disappeared and at what migration cost.

Optional independent review keeps other reviewers' answers out of view until participants submit their first reading. It can be useful to expose disagreement even when every reviewer is competent.

| Quality | Evidence to collect |
| --- | --- |
| Conceptual vocabulary | Distinctions the caller had to learn |
| Discoverability | Plausible alternatives and what ruled each one out |
| Information hiding | Facts that required a source lookup |
| Composition | Conversions, translations, and lifetime rules between components |
| Locality of change | Callers and tests that must change together when a policy changes |
| Amortization | Hard decisions each independent caller still repeats |

For example, a credential store returns a Boolean after removing an entry. Does success mean that a secret existed, that a custom endpoint disappeared, or that the call completed without error? A reviewer can expose the ambiguity before implementation work begins. The best fix may be one sentence explaining the existing behavior and a test involving an endpoint with no stored key.

## Record what the intervention changed

A useful recommendation includes the affected declaration, evidence, proposed change, payoff, tradeoff, and a way to verify the improvement. Give an author the ability to accept part of it, ask for evidence, record why the current design stands, or defer a decision with an explicit question.

A saved Runvil plan for scripted model replies offers a good example. A reviewer disabled two checks that should have caught incorrect round counts. All 1,325 existing tests still passed. The corrective work added a test for each check and demonstrated that switching off either check made its corresponding test fail. That experiment tells a future maintainer why those tests exist.

Keep the original question, the proposed change, and the outcome connected. The person who spotted the missing experiment contributed something the implementation history alone might never explain.
