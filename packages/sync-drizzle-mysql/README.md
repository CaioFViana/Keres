# `@keres/sync-drizzle-mysql`

MySQL/MariaDB adapter for [`@keres/sync`](../sync). **Phase 1 scaffold.**

The host declares every table and creates the `mysql2` Drizzle instance. This package declares no
table, creates no connection and ships no driver: `mysql2` is the host's dependency, and
`drizzle-orm` is a peer. MySQL's differences are concentrated here later - no `UPDATE ...
RETURNING`, `ON DUPLICATE KEY` instead of `ON CONFLICT`, `affectedRows` plus a re-read.

The runtime adapter lands after Phase 3 of `docs/decisions/sync_engine_extraction_plan.md`.
