import { describe, expect, it } from 'vitest';
import { parsePayload } from '@keres/charon-drizzle-core';

/**
 * A stored payload that cannot be read as a JSON object is corruption. It must surface as an
 * error, never degrade into `null`/`{}` and silently change what the operation says.
 */
describe('parsePayload', () => {
  it('passes through an already-parsed object', () => {
    expect(parsePayload({ title: 'Local' })).toEqual({ title: 'Local' });
  });

  it('parses a JSON string payload', () => {
    expect(parsePayload('{"title":"Local"}')).toEqual({ title: 'Local' });
  });

  it('reads an absent payload as null', () => {
    expect(parsePayload(null)).toBeNull();
    expect(parsePayload(undefined)).toBeNull();
  });

  it('throws on a payload string that is not JSON', () => {
    expect(() => parsePayload('{"title":')).toThrow(/not valid JSON/);
    expect(() => parsePayload('')).toThrow(/not valid JSON/);
  });

  it('throws on a payload that parses to a non-object', () => {
    expect(() => parsePayload('"just a string"')).toThrow(/not a JSON object/);
    expect(() => parsePayload('42')).toThrow(/not a JSON object/);
    expect(() => parsePayload('null')).toThrow(/not a JSON object/);
  });
});
