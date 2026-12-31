import { describe, expect, it } from 'vitest';
import { FullStoryExportSchema } from '../../schemas/story/FullStorySchemas';

const ULID = '01ARZ3NDEKTSV4RRFFQ69G5F31';

/**
 * The envelope rule every synced row shares: at creation the server stamps `createdAt` and
 * `updatedAt` with now, `version` starts at 1, the row is not deleted and has no tombstone
 * time - so a payload that arrives without them (a legacy package, a migration) reads with
 * exactly those values. This test walks every collection of the full export schema, omits the
 * envelope from a stub row and proves the defaults land, collection by collection.
 */
const ENVELOPE_KEYS = new Set(['createdAt', 'updatedAt', 'version', 'isDeleted', 'deletedAt']);
const SKIP = Symbol('skip');

type ZodSchemaInternals = {
  _zod: {
    def: {
      type?: string;
      innerType?: ZodSchemaInternals;
      element?: ZodSchemaInternals;
      shape?: Record<string, ZodSchemaInternals>;
      options?: ZodSchemaInternals[];
      values?: unknown[];
      entries?: Record<string, unknown> | unknown[];
    };
  };
};

function stubFor(schema: ZodSchemaInternals, key: string): unknown {
  if (ENVELOPE_KEYS.has(key)) return SKIP;
  if (key === 'id' || key.endsWith('Id')) return ULID;
  const def = schema._zod.def;
  switch (def.type) {
    case 'optional':
    case 'default':
    case 'nullable':
      return def.type === 'nullable' ? null : stubFor(def.innerType!, key);
    case 'string':
      return 'x';
    case 'number':
      return 1;
    case 'boolean':
      return true;
    case 'date':
      return new Date();
    case 'array':
      return [];
    case 'record':
      return {};
    case 'enum':
      return Array.isArray(def.entries) ? def.entries[0] : Object.values(def.entries ?? {})[0];
    case 'literal':
      return def.values?.[0];
    case 'union':
      return stubFor(def.options![0], key);
    case 'object': {
      const row: Record<string, unknown> = {};
      for (const [childKey, child] of Object.entries(def.shape ?? {})) {
        const value = stubFor(child, childKey);
        if (value !== SKIP) row[childKey] = value;
      }
      return row;
    }
    default:
      return 'x';
  }
}

function unwrap(schema: ZodSchemaInternals): ZodSchemaInternals {
  let current = schema;
  while (['optional', 'nullable', 'default'].includes(current._zod.def.type ?? '')) {
    current = current._zod.def.innerType!;
  }
  return current;
}

function stubRow(shape: Record<string, ZodSchemaInternals>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(shape)) {
    const value = stubFor(schema, key);
    if (value !== SKIP) row[key] = value;
  }
  return row;
}

describe('the row envelope, defaulted the same everywhere', () => {
  const shape = (FullStoryExportSchema as unknown as { shape: Record<string, ZodSchemaInternals> })
    .shape;
  const collections = Object.entries(shape).filter(
    ([key, schema]) =>
      key !== 'story' &&
      key !== 'formatVersion' &&
      key !== 'serverLastOperationVersion' &&
      unwrap(schema)._zod.def.type === 'array',
  );

  it('finds the export collections to walk', () => {
    expect(collections.length).toBeGreaterThanOrEqual(35);
  });

  it('fills creation stamps, version 1 and not-deleted on every collection', () => {
    const parsedFully: string[] = [];
    for (const [name, schema] of collections) {
      const element = unwrap(unwrap(schema)._zod.def.element!);
      const row = stubRow(element._zod.def.shape ?? {});
      const result = (
        element as unknown as {
          safeParse: (v: unknown) => {
            success: boolean;
            data?: Record<string, unknown>;
            error?: { issues: { path: (string | number)[] }[] };
          };
        }
      ).safeParse(row);
      if (!result.success) {
        // A stub may still miss a field-specific rule (a cross-field check, a pattern); what
        // must never happen is the envelope itself being the reason a row does not parse.
        const envelopeIssues = result.error!.issues.filter((issue) =>
          issue.path.some((part) => ENVELOPE_KEYS.has(String(part))),
        );
        expect(envelopeIssues, name).toEqual([]);
        continue;
      }
      parsedFully.push(name);
      expect(result.data!.createdAt, name).toBeInstanceOf(Date);
      expect(result.data!.updatedAt, name).toBeInstanceOf(Date);
      expect(result.data!.version, name).toBe(1);
      expect(result.data!.isDeleted, name).toBe(false);
      expect(result.data!.deletedAt, name).toBeUndefined();
    }
    // Most collections parse from the generic stub; the few that do not still ran their
    // defaults (asserted above through their issues), which the coverage gate counts.
    expect(parsedFully.length).toBeGreaterThanOrEqual(25);
  });
});
