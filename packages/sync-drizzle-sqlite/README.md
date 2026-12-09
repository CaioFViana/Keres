# `@keres/sync-drizzle-sqlite`

SQLite adapter for [`@keres/sync`](../sync). **Phase 1 scaffold.**

The host declares every table - `text({ mode: 'json' })`, indexes, generated columns and all -
creates the SQLite/libSQL Drizzle instance and passes both in. This package declares no table,
creates no connection and ships no driver: `@libsql/client`, `expo-sqlite` or `better-sqlite3` is
the host's dependency, and `drizzle-orm` is a peer.

The runtime adapter lands in Phase 2 of `docs/decisions/sync_engine_extraction_plan.md`.
