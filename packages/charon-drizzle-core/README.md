# @keres/charon-drizzle-core

The parameterized core shared by the three Drizzle adapters for
[@keres/charon](../charon): `@keres/charon-drizzle-postgres`,
`@keres/charon-drizzle-mysql` and `@keres/charon-drizzle-sqlite`.

Everything the adapters have in common lives here once: the generic entity
store (OCC-guarded writes, tombstones, live-twin lookup), the client
operation journal, the server operation log with its per-scope version
counter, and checkpoints. What differs per dialect — `RETURNING` versus
affected-row counts, conflict-ignore inserts, the counter increment, boolean
representation — is a small `DrizzleDialectHooks` object each dialect package
supplies beside its type aliases. Hosts import the dialect packages, not this
one; this package exists so the three adapters cannot drift apart.

Nothing runs at construction time and no driver is imported: the host owns
the connection and declares every table.
