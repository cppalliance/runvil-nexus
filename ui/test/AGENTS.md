# Built UI Tests

Simulated DOM suites live here, grouped by target surface, to verify the compiled application bundle and every generated field-guide page end to end without making live network calls. Each test surface occupies its own subdirectory; nothing other than shared guidance stays at this root.

- Run against the built distribution artifacts so tests verify the exact scripts, markup, and stylesheets embedded into the server binary.
- Stub external network fetches and browser APIs explicitly so tests remain deterministic across platforms.
