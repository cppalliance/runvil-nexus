# nexus-inference

Owns outbound OpenAI-compatible chat-completion calls for optional administrator-enabled web inference. Refuses to read PostgreSQL, store API keys, or decide usage quotas, depending only on the vocabulary tier. Enforces HTTPS URLs outside loopback testing, disables redirects, bounds response wait times, and redacts provider error payloads before returning failures.
