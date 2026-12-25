# Runvil Nexus

Michael spends two hours tracking down a bug. He finds that one older client still depends on a field you’re about to remove. He attaches his evidence to your plan.

With one click, you bring Michael’s research into the conversation you’re already having with your agent. You revise the plan before anyone writes code. Six months later, a teammate can still see why that field exists and check whether it’s safe to remove.

Runvil Nexus is the collaboration server that makes this possible. Your team shares what it learns, and each person decides what reaches their agent. We call it **the Nexus**. Runvil Workshop is one way to connect to it.

## Start here

1. [The transfer of human judgment](foundations.md) explains the premise, the division of labor, and the principles by which to judge a feature.
2. [A day in Workshop](workshop.md) follows a plan from a private conversation through publication, live review, a contribution from Michael, and a revised design.
3. [People, projects, and shared knowledge](people-and-projects.md) explains what you connect to, where work belongs, and how a discovery travels between projects.

## What the team can do together

| Document | Question |
| --- | --- |
| [Research, plans, and review](research-and-review.md) | How can independent investigators and reviewers change a design before anyone builds it? |
| [Conversations and huddles](conversations.md) | How do we preserve the part of the work that disappears from the finished document? |
| [Learning from transcripts](learning-from-transcripts.md) | What can we learn from the way a person responds to a model, and how does that become teachable? |
| [Tools and experiments](tools-and-experiments.md) | How does the team develop, share, test, and improve its own methods? |

## What the server must provide

| Document | Question |
| --- | --- |
| [Privacy and authority](privacy.md) | Who can see, analyze, act on, and republish each contribution? |
| [Inference on the Nexus](inference.md) | What should the server discover, when should it interrupt someone, and what must it leave to them? |
| [The information model](information-model.md) | What needs identity, history, attribution, and a place in PostgreSQL? Where does Git fit? |
| [Running a Nexus](server.md) | How do the client, service, database, and inference engine work together on a laptop or in the cloud? |
| [The first working system](first-system.md) | What would prove the idea, what follows, and which decisions remain open? |

## How to read these documents

These are founding design documents. They describe intended behavior. They make no claim that a particular feature ships today. Examples use the names of real Runvil tools to make the ideas concrete. The interactions between people are illustrative.

The principles and the boundaries on what people authorize guide the design. The data model, deployment choices, interface sketches, and delivery sequence are proposals. When revisiting one, record the reason for the change and the human task it improves.

A useful test for every revision is to follow one person's insight all the way into another person's work. Who noticed it? What did they see? Who could benefit? What reached that person, at what cost in attention, and who decided what to do next?
