import { and, eq } from 'drizzle-orm';
import { ulid } from 'ulid';
import {
  getStorySyncEntityTypes,
  unknownStoryRoleGrantTypes,
  type StoryRole,
  type StoryRoleGrants,
} from '@keres/shared';
import { db } from '@/db';
import { stories, storyInvitations, storyPermissions, storyRoles } from '@/db/schema';
import { emitUserEvent } from '@/modules/web-socket/webSocket.route';
import { AppError } from '@/utils/errors';
import { bumpCapabilitiesEpoch } from './capabilitiesEpoch';

/**
 * Per-story custom roles: definitions the story owner creates, edits and deletes, then assigns
 * to collaborators. Owner-only by construction — every entry point re-checks ownership, the
 * same boundary `StoryPermissionService` uses for granting access itself. Assignments live on
 * `story_permissions.roleId`; this service owns only the definitions.
 */
export class StoryRoleService {
  /** The owner's other devices re-read the role list when definitions change. */
  private notifyOwner(ownerUserId: string, storyId: string): void {
    emitUserEvent(ownerUserId, { type: 'story.collaborators-changed', storyId });
  }

  private async requireOwner(ownerUserId: string, storyId: string): Promise<void> {
    const story = await db.query.stories.findFirst({
      where: and(eq(stories.id, storyId), eq(stories.userId, ownerUserId)),
      columns: { id: true },
    });
    if (!story) {
      throw new AppError(403, 'Unauthorized: Story not found or not owned by user.');
    }
  }

  private assertGrantsKnown(grants: StoryRoleGrants): void {
    const unknown = unknownStoryRoleGrantTypes(grants, getStorySyncEntityTypes());
    if (unknown.length > 0) {
      throw new AppError(400, `Unknown entity types in role grants: ${unknown.join(', ')}.`);
    }
  }

  private toDto(row: typeof storyRoles.$inferSelect): StoryRole {
    return {
      id: row.id,
      storyId: row.storyId,
      name: row.name,
      grants: (row.grants ?? {}) as StoryRoleGrants,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** The live role row, or null — the read permission assignment and policy resolution share. */
  async getLiveRole(storyId: string, roleId: string) {
    const role = await db.query.storyRoles.findFirst({
      where: and(
        eq(storyRoles.id, roleId),
        eq(storyRoles.storyId, storyId),
        eq(storyRoles.isDeleted, false),
      ),
    });
    return role ?? null;
  }

  /** Fails unless `roleId` names a live role of this story — the assignment-time guard. */
  async requireLiveRole(storyId: string, roleId: string) {
    const role = await this.getLiveRole(storyId, roleId);
    if (!role) {
      throw new AppError(404, 'Story role not found for this story.');
    }
    return role;
  }

  async listRoles(ownerUserId: string, storyId: string): Promise<StoryRole[]> {
    await this.requireOwner(ownerUserId, storyId);
    const rows = await db.query.storyRoles.findMany({
      where: and(eq(storyRoles.storyId, storyId), eq(storyRoles.isDeleted, false)),
    });
    return rows.map((row) => this.toDto(row));
  }

  async createRole(
    ownerUserId: string,
    storyId: string,
    name: string,
    grants: StoryRoleGrants,
  ): Promise<StoryRole> {
    await this.requireOwner(ownerUserId, storyId);
    this.assertGrantsKnown(grants);
    const now = new Date();
    // Definition and epoch bump commit together: a crash between them would leave members
    // resolving grants the counter never announced a change for.
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(storyRoles)
        .values({
          id: ulid(),
          storyId,
          name: name.trim(),
          grants,
          version: 1,
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        })
        .returning();
      await bumpCapabilitiesEpoch(storyId, tx);
      return row;
    });
    this.notifyOwner(ownerUserId, storyId);
    return this.toDto(created);
  }

  async updateRole(
    ownerUserId: string,
    storyId: string,
    roleId: string,
    changes: { name?: string; grants?: StoryRoleGrants; version?: number },
  ): Promise<StoryRole> {
    await this.requireOwner(ownerUserId, storyId);
    const existing = await this.requireLiveRole(storyId, roleId);
    if (changes.version !== undefined && changes.version !== existing.version) {
      throw new AppError(409, 'This role changed since you loaded it; reload and try again.');
    }
    if (changes.grants) this.assertGrantsKnown(changes.grants);
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(storyRoles)
        .set({
          ...(changes.name !== undefined ? { name: changes.name.trim() } : {}),
          ...(changes.grants !== undefined ? { grants: changes.grants } : {}),
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(storyRoles.id, roleId))
        .returning();
      await bumpCapabilitiesEpoch(storyId, tx);
      return row;
    });
    this.notifyOwner(ownerUserId, storyId);
    return this.toDto(updated);
  }

  /**
   * Soft-deletes the definition. Refused while a live collaborator still carries the role, or a
   * pending invitation still offers it: silently dropping their grants would change what they
   * can do without the owner choosing a replacement first, so the owner reassigns (or revokes)
   * them explicitly.
   */
  async deleteRole(ownerUserId: string, storyId: string, roleId: string): Promise<void> {
    await this.requireOwner(ownerUserId, storyId);
    const existing = await this.requireLiveRole(storyId, roleId);
    const [inUse] = await db
      .select({ id: storyPermissions.id })
      .from(storyPermissions)
      .where(and(eq(storyPermissions.roleId, roleId), eq(storyPermissions.isDeleted, false)))
      .limit(1);
    // A pending invitation offering this role blocks the delete too: accepting it later would
    // grant a role that no longer exists.
    const [invited] = await db
      .select({ id: storyInvitations.id })
      .from(storyInvitations)
      .where(eq(storyInvitations.roleId, roleId))
      .limit(1);
    if (inUse || invited) {
      throw new AppError(
        409,
        'This role is still assigned to a collaborator or offered in a pending invitation; reassign or revoke them first.',
      );
    }
    await db.transaction(async (tx) => {
      await tx
        .update(storyRoles)
        .set({ isDeleted: true, deletedAt: new Date(), version: existing.version + 1 })
        .where(eq(storyRoles.id, roleId));
      await bumpCapabilitiesEpoch(storyId, tx);
    });
    this.notifyOwner(ownerUserId, storyId);
  }
}

export const storyRoleService = new StoryRoleService();
