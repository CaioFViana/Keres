# `@keres/sync`

Offline-first synchronization engine extracted from Keres: optimistic concurrency control, an
operation log, conflict classification, pull cursors and history compaction.

**Phase 1 status.** This package currently holds the pure core: protocol types, conflict rules,
the compaction planner and its throttle, backoff math, the pull-masking helpers and the wire-codec
contract. The client and server engines, the entity registry and the Drizzle adapters arrive in
later phases; see `docs/decisions/sync_engine_extraction_plan.md` in the Keres repository.

The package is `private` and consumed as TypeScript source while it lives in the monorepo. The
`build` script emits `dist/` for the first public release. It has no runtime dependencies and is
runtime-agnostic: no `node:` imports, no database driver, no framework, no `process.env` in the
core.

## Layout

- `protocol/` - canonical operations, results, transport shapes, limits, immutable fields.
- `core/` - pure domain: conflict rules, compaction planner, compaction throttle, backoff,
  pull masking.
- `ports/` - the wire-codec port the engine needs.
- `codec/` - the canonical JSON codec, `defineWireCodec`, and the contract-test helper.
- `client/`, `server/`, `testing/` - subpath entry points.

## Licence

MPL-2.0. See `LICENSE`.
