# nexus-mail

Owns outbound SMTP relay validation, sender self-tests, and invitation email delivery over encrypted ports. Refuses to read or write PostgreSQL, manage encryption keys, or handle HTTP requests, depending only on the vocabulary tier. Rejects raw SMTP replies from reaching callers so mail-server credentials and internal account details stay private. Every submission enforces bounded transport and total delivery deadlines.
