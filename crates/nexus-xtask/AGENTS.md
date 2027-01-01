# nexus-xtask

Owns repository-wide structural verification covering crate tier edges, workspace lint inheritance, crate invariant markers, charter hygiene, and client source rules. Refuses to depend on any product crate or enter runtime server dependency graphs. Every architectural rule enforced here runs both as an automated workspace test and on demand through the repository command alias.
