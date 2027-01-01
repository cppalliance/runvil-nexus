# nexus-accounts

Owns member admission, directory visibility, profile edits, provider credential storage, login attempts, and session lifecycle. Refuses to depend on HTTP framework types or peer feature crates, staying strictly above the vocabulary and service tiers. Pending-login transfers match only the exact provider identity proven by the callback and never match by email address. Local test mode restricts real provider callbacks strictly to previously linked administrator accounts.
