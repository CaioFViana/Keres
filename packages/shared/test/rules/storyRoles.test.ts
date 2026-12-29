import { describe, expect, it } from 'vitest';
import {
  capabilitiesForLegacyRole,
  capabilitiesFromGrants,
  legacyPermissionTypeForGrants,
  unknownStoryRoleGrantTypes,
} from '../../rules/storyRoles';
import { StoryCapabilitiesSchema } from '../../schemas/story/StoryRoleSchemas';

const TYPES = ['Story', 'Character', 'Scene', 'CharacterScene', 'Favorite', 'Comment'] as const;

describe('capabilitiesForLegacyRole', () => {
  it('writer writes everything and reads everything', () => {
    const caps = capabilitiesForLegacyRole('writer', TYPES);
    expect(Object.values(caps.write).every(Boolean)).toBe(true);
    expect(caps.read).toEqual({});
  });

  it('reader writes only own favorites and — when the story allows — comments', () => {
    const denied = capabilitiesForLegacyRole('reader', TYPES);
    expect(denied.write).toMatchObject({
      Character: false,
      Scene: false,
      Favorite: true,
      Comment: false,
    });
    const allowed = capabilitiesForLegacyRole('reader', TYPES, { allowReaderComments: true });
    expect(allowed.write.Comment).toBe(true);
  });
});

describe('capabilitiesFromGrants', () => {
  it('maps grants per type, with absent types readable and not writable', () => {
    const caps = capabilitiesFromGrants({
      role: 'custom:role-1',
      epoch: 42,
      grants: { Character: 'write', Scene: 'read', Comment: 'none' },
      syncEntityTypes: TYPES,
      allowReaderComments: true,
    });
    expect(caps).toMatchObject({ role: 'custom:role-1', epoch: 42 });
    expect(caps.read).toMatchObject({ Character: 'all', Scene: 'all', Comment: 'none' });
    expect(caps.write).toMatchObject({
      Character: true,
      Scene: false,
      CharacterScene: false,
      Favorite: true,
      Comment: false,
    });
  });

  it('lets the reader-comments flag enable comments unless the role grants or hides them', () => {
    const base = { role: 'custom:r', epoch: 1, syncEntityTypes: TYPES };
    expect(
      capabilitiesFromGrants({ ...base, grants: {}, allowReaderComments: true }).write.Comment,
    ).toBe(true);
    expect(capabilitiesFromGrants({ ...base, grants: { Comment: 'write' } }).write.Comment).toBe(
      true,
    );
    expect(capabilitiesFromGrants({ ...base, grants: { Comment: 'read' } }).write.Comment).toBe(
      false,
    );
  });
});

describe('StoryCapabilitiesSchema roleName', () => {
  it('carries a custom role name when the server sends one, and does not require it', () => {
    const base = { role: 'custom:role-1', epoch: 3, read: {}, write: { Character: true } };
    expect(StoryCapabilitiesSchema.parse({ ...base, roleName: 'Editor' })).toMatchObject({
      roleName: 'Editor',
    });
    expect(StoryCapabilitiesSchema.parse(base).roleName).toBeUndefined();
  });
});

describe('legacyPermissionTypeForGrants / unknownStoryRoleGrantTypes', () => {
  it('degrades to writer only when something is writable', () => {
    expect(legacyPermissionTypeForGrants({ Character: 'write' })).toBe('writer');
    expect(legacyPermissionTypeForGrants({ Character: 'read', Scene: 'none' })).toBe('reader');
    expect(legacyPermissionTypeForGrants({})).toBe('reader');
  });

  it('names grant keys outside the syncable set', () => {
    expect(unknownStoryRoleGrantTypes({ Character: 'read', Nope: 'write' }, TYPES)).toEqual([
      'Nope',
    ]);
    expect(unknownStoryRoleGrantTypes({ Character: 'read' }, TYPES)).toEqual([]);
  });
});
