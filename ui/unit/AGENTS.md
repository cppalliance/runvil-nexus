# Client Unit Tests

Pure-Node unit suites live here, mirrored by feature area directory, to verify state machines, wire decoders, and pure parsers in memory without building Rust or booting a browser DOM. Every test area occupies a subdirectory matching its source feature; only shared guidance stays at this root.

- Drive timers, clocks, and network callbacks deterministically so unit suites finish in milliseconds with zero network access.
- Keep tests focused on behavior and failure recovery rather than internal private fields.
