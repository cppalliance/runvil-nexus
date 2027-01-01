# nexus-core

Owns shared domain vocabulary, public errors, login redirect codes, and pure boundary validation rules across the server. Refuses to perform network, filesystem, or database input and output, and depends on no internal workspace crates. Every error maps to a stable category with user-safe copy so internal failures never leak to clients. Domain validation rules enforce public suffix checks and literal wildcard boundaries before any database write runs.
