import type { StoryCapabilities } from '../schemas/story/StoryRoleSchemas';
import type { StoryRoleGrants } from '../schemas/story/StoryRoleSchemas';

/**
 * Pure derivations from a story role to the capability snapshot both ends enforce/agree on.
 * The server resolves these to refuse pushes and filter pulls; the client mirrors them to
 * gate editing locally. One derivation, so the two can never drift apart.
 */

interface LegacyOptions {
  readonly allowReaderComments?: boolean;
}

/** The grants the built-in roles have always meant, spelled per type. */
export function capabilitiesForLegacyRole(
  role: 'reader' | 'writer',
  syncEntityTypes: readonly string[],
  options: LegacyOptions = {},
): Pick<StoryCapabilities, 'read' | 'write'> {
  const write: Record<string, boolean> = {};
  for (const entityType of syncEntityTypes) {
    if (role === 'writer') write[entityType] = true;
    else if (entityType === 'Favorite') write[entityType] = true;
    else if (entityType === 'Comment') write[entityType] = options.allowReaderComments === true;
    else write[entityType] = false;
  }
  if (role === 'reader' && !syncEntityTypes.includes('Favorite')) write.Favorite = true;
  return { read: {}, write };
}

/**
 * Capabilities for a custom role. Absent types read as visible and do not write. Two personal
 * exceptions survive every role, as they survive `reader` today: a member always writes their
 * own favorites, and comments follow the story's reader-comments flag unless the role grants
 * comment writing explicitly (a `none` grant on Comment still hides and silences them).
 */
export function capabilitiesFromGrants(args: {
  role: string;
  epoch: number;
  grants: StoryRoleGrants;
  syncEntityTypes: readonly string[];
  allowReaderComments?: boolean;
}): StoryCapabilities {
  const read: StoryCapabilities['read'] = {};
  const write: Record<string, boolean> = {};
  for (const entityType of args.syncEntityTypes) {
    const grant = args.grants[entityType];
    read[entityType] = grant === 'none' ? 'none' : 'all';
    write[entityType] = grant === 'write';
  }
  write.Favorite = true;
  const commentGrant = args.grants.Comment;
  write.Comment =
    commentGrant === 'write' || (commentGrant !== 'none' && args.allowReaderComments === true);
  return { role: args.role, epoch: args.epoch, read, write };
}

/** The legacy tier a custom role degrades to for surfaces that only know reader/writer. */
export function legacyPermissionTypeForGrants(grants: StoryRoleGrants): 'reader' | 'writer' {
  return Object.values(grants).some((grant) => grant === 'write') ? 'writer' : 'reader';
}

/** Grant keys that name no synchronized entity — the owner picked a type that does not exist. */
export function unknownStoryRoleGrantTypes(
  grants: StoryRoleGrants,
  syncEntityTypes: readonly string[],
): string[] {
  const known = new Set(syncEntityTypes);
  return Object.keys(grants).filter((entityType) => !known.has(entityType));
}
