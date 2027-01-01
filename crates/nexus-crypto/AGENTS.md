# nexus-crypto

Owns installation-wide symmetric key loading, authenticated credential sealing and opening, random token generation, and SHA-256 digesting. Refuses to talk to PostgreSQL or external services and depends only on the vocabulary tier. Concurrent startups must converge on one complete key file without ever overwriting a damaged key. Every sealed payload binds its ciphertext to a caller-supplied context label so credentials cannot be replayed across purposes.
