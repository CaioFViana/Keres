import { describe, expect, it } from 'vitest';
import { defineEntity } from '../registry/EntityDefinition.js';
import { createEntityRegistry } from '../registry/EntityRegistry.js';

describe('defineEntity', () => {
  it('returns the same definition, frozen', () => {
    const definition = defineEntity({ name: 'Chapter', protectedFields: ['myRole'] });

    expect(definition.name).toBe('Chapter');
    expect(definition.protectedFields).toEqual(['myRole']);
    expect(Object.isFrozen(definition)).toBe(true);
  });

  it('rejects an empty name', () => {
    expect(() => defineEntity({ name: '' })).toThrow(TypeError);
    expect(() => defineEntity({ name: '   ' })).toThrow(TypeError);
  });
});

describe('createEntityRegistry', () => {
  const chapter = defineEntity({ name: 'Chapter', compaction: { tier: 'heavy' } });
  const favorite = defineEntity({ name: 'Favorite', compaction: { partitionBy: ['userId'] } });

  it('looks definitions up by name and lists them in order', () => {
    const registry = createEntityRegistry([chapter, favorite]);

    expect(registry.get('Chapter')).toBe(chapter);
    expect(registry.require('Favorite')).toBe(favorite);
    expect(registry.has('Chapter')).toBe(true);
    expect(registry.has('Missing')).toBe(false);
    expect(registry.get('Missing')).toBeUndefined();
    expect(registry.list()).toEqual([chapter, favorite]);
    expect(registry.names()).toEqual(['Chapter', 'Favorite']);
  });

  it('throws from require when the entity is not registered', () => {
    const registry = createEntityRegistry([chapter]);

    expect(() => registry.require('Favorite')).toThrow(/not registered/);
  });

  it('rejects an empty name', () => {
    expect(() => createEntityRegistry([{ name: '' }])).toThrow(TypeError);
  });

  it('rejects duplicate names instead of depending on array order', () => {
    expect(() => createEntityRegistry([chapter, { name: 'Chapter' }])).toThrow(/duplicate/);
  });

  it('accepts an exact syncable set and rejects missing or unexpected entries', () => {
    const registry = createEntityRegistry([chapter, favorite]);

    expect(() => registry.assertComplete(['Favorite', 'Chapter'])).not.toThrow();
    expect(() => registry.assertComplete(['Chapter'])).toThrow(/unexpected: Favorite/);
    expect(() => registry.assertComplete(['Chapter', 'Favorite', 'Scene'])).toThrow(
      /missing: Scene/,
    );
  });

  it('reports both kinds of mismatch in one message', () => {
    const registry = createEntityRegistry([chapter]);

    expect(() => registry.assertComplete(['Favorite'])).toThrow(
      /missing: Favorite; unexpected: Chapter/,
    );
  });

  it('freezes the list and the names it exposes', () => {
    const registry = createEntityRegistry([chapter]);

    expect(Object.isFrozen(registry.list())).toBe(true);
    expect(Object.isFrozen(registry.names())).toBe(true);
  });
});
