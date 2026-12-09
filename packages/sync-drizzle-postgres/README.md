# `@keres/sync-drizzle-postgres`

Postgres adapter for [`@keres/sync`](../sync). **Phase 1 scaffold.**

The host declares every table - `jsonb`, native enums, GIN/partial indexes, generated columns and
all - creates the `pg` Drizzle instance and passes both in. This package declares no table, creates
no connection and ships no driver: `pg` is the host's dependency, and `drizzle-orm` is a peer.

The runtime adapter lands in Phase 3 of `docs/decisions/sync_engine_extraction_plan.md`.
