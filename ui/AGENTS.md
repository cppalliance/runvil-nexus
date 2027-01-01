# Nexus UI

Shipped browser client source, field-guide generation, pure-Node unit suites, and built-application DOM tests live under this single package root so client tooling shares one lockfile and build pipeline. Source, documentation generation, and verification trees occupy subdirectories; only the package manifest, lockfile, compiler configuration, bundler entry script, and entrance hero image stay at this root.

- Keep test suites and fixtures outside bundled source paths so test edits never change embedded server assets.
- Route all durable state, credentials, and authorization through the Nexus server rather than trusting browser storage.
- Every source stylesheet and module compiles cleanly with strict type checking and zero emitted files in tracked source paths.
