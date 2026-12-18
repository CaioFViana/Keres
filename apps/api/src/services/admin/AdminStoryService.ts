import type {
  BoardContentType,
  LocationMapContentType,
  SketchContentType,
  UpdateStoryUpdate,
} from '@keres/shared';
import { decodeSketchItems, getSimpleDisplayName, OperationLogEntityType } from '@keres/shared';
import { and, asc, count, desc, eq, getTableColumns, type SQL } from 'drizzle-orm';
import type { Column } from 'drizzle-orm/column';
import { db, withTransaction } from '@/db';
import {
  boards,
  galleries,
  locationMaps,
  sketches,
  stories,
  storyInvitations,
  storyPermissions,
  users,
} from '@/db/schema';
import type { ApplicationTable } from '@/db/schema/columns';
import { insensitiveLike } from '@/db/sqlOperators';
import { emitUserEvent } from '@/modules/web-socket/webSocket.route';
import { AppError } from '@/utils/errors';
import { API_ENTITY_TABLES } from '@/db/entityTables';
import {
  enrichDeletedDisplayNames,
  enrichOperationLogNames,
} from '@/services/auth/AdminRecoveryDisplayNames';
import { mediaStorageService } from '@/services/media-storage/MediaStorageService';
import { storyNsfwService } from '@/services/stories/StoryNsfwService';
import { syncService } from '@/services/sync/SyncService';

const HASH_PATTERN = /^[a-f0-9]{32}$/;

/** Fallback page size and hard ceiling for entity moderation reads. */
export const ADMIN_ENTITY_DEFAULT_PAGE_SIZE = 25;
const ADMIN_ENTITY_MAX_PAGE_SIZE = 100;

interface BrowsableEntityTable {
  entityType: string;
  table: ApplicationTable;
  /** Column binding the rows to the story: `storyId` everywhere, `id` on the story row itself. */
  storyColumn: Column;
  isDeletedColumn: Column | null;
  orderColumn: Column | null;
  idColumn: Column | null;
}

/**
 * Every synced entity table bound to a story, derived from the same registry the sync handlers
 * use - a new entity type becomes browsable without touching this service. Tables with no story
 * binding (users) stay out; the story row matches on its own id.
 */
function browsableEntityTables(): BrowsableEntityTable[] {
  const entries: BrowsableEntityTable[] = [];
  for (const [entityType, table] of Object.entries(API_ENTITY_TABLES)) {
    if (!table) continue;
    const columns = getTableColumns(table);
    const storyColumn =
      columns.storyId ?? (entityType === OperationLogEntityType.Story ? columns.id : undefined);
    if (!storyColumn) continue;
    entries.push({
      entityType,
      table,
      storyColumn,
      isDeletedColumn: columns.isDeleted ?? null,
      orderColumn: columns.updatedAt ?? columns.operationVersion ?? columns.createdAt ?? null,
      idColumn: columns.id ?? null,
    });
  }
  return entries;
}

const BROWSABLE_ENTITIES = browsableEntityTables();

/**
 * A board distilled to what moderation can judge without rendering the canvas: pin labels,
 * free-note texts and edge labels. The JSON may predate the current schema, so everything is
 * read defensively - an unknown shape yields empty lists, never a 500.
 */
function summarizeBoardContent(content: BoardContentType | null | undefined) {
  const nodes = Array.isArray((content as { nodes?: unknown } | null)?.nodes)
    ? (content as { nodes: Array<Record<string, unknown>> }).nodes
    : [];
  const edges = Array.isArray((content as { edges?: unknown } | null)?.edges)
    ? (content as { edges: Array<Record<string, unknown>> }).edges
    : [];
  const entityPins = [];
  const notes = [];
  for (const node of nodes) {
    if (node?.kind === 'entity') {
      entityPins.push({
        entityType: typeof node.entityType === 'string' ? node.entityType : 'unknown',
        entityId: typeof node.entityId === 'string' ? node.entityId : '',
        label: typeof node.labelAtPin === 'string' ? node.labelAtPin : '',
        note: typeof node.cardNote === 'string' ? node.cardNote : null,
      });
    } else if (node?.kind === 'note') {
      notes.push({
        title: typeof node.title === 'string' ? node.title : '',
        body: typeof node.body === 'string' ? node.body : null,
      });
    }
  }
  return {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    entityPins,
    notes,
    edgeLabels: edges
      .map((edge) => edge?.label)
      .filter((label): label is string => typeof label === 'string' && label.length > 0),
  };
}

/** Stroke/fill counts of one stored layer; a layer that fails to decode counts as empty. */
function countSketchLayerItems(data: unknown): { strokes: number; fills: number } {
  if (typeof data !== 'string') return { strokes: 0, fills: 0 };
  try {
    const items = decodeSketchItems(data);
    return {
      strokes: items.filter((item) => item.kind === 'stroke').length,
      fills: items.filter((item) => item.kind === 'fill').length,
    };
  } catch {
    return { strokes: 0, fills: 0 };
  }
}

/**
 * Same idea for a sketch: layer/stroke counts, overlay counts, free texts and stamp labels.
 * The JSON may predate the current schema, so everything is read defensively.
 */
function summarizeSketchContent(content: SketchContentType | null | undefined) {
  const layers = Array.isArray((content as { layers?: unknown } | null)?.layers)
    ? (content as { layers: Array<Record<string, unknown>> }).layers
    : [];
  let strokeCount = 0;
  let fillCount = 0;
  for (const layer of layers) {
    const counted = countSketchLayerItems(layer?.data);
    strokeCount += counted.strokes;
    fillCount += counted.fills;
  }
  const overlays = Array.isArray((content as { overlays?: unknown } | null)?.overlays)
    ? (content as { overlays: Array<Record<string, unknown>> }).overlays
    : [];
  const kinds: Record<string, number> = {};
  const texts: string[] = [];
  for (const overlay of overlays) {
    const kind = typeof overlay?.kind === 'string' ? overlay.kind : 'unknown';
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    if (
      (kind === 'text' || kind === 'balloon') &&
      typeof overlay.content === 'string' &&
      overlay.content.length > 0
    ) {
      texts.push(overlay.content.slice(0, 500));
    }
    if (kind === 'stamp' && typeof overlay.label === 'string' && overlay.label.length > 0) {
      texts.push(overlay.label.slice(0, 200));
    }
  }
  return {
    layerCount: layers.length,
    strokeCount,
    fillCount,
    overlayCount: overlays.length,
    kinds,
    texts,
  };
}

/** Same idea for a location map: base images, pinned locations and free-marker texts. */
function summarizeLocationMapContent(content: LocationMapContentType | null | undefined) {
  const record = (content ?? {}) as Record<string, unknown>;
  const images = Array.isArray(record.images) ? record.images : [];
  const nodes = Array.isArray(record.nodes) ? record.nodes : [];
  const markers = Array.isArray(record.markers) ? record.markers : [];
  const relationTexts = Array.isArray(record.relationTexts) ? record.relationTexts : [];
  return {
    imageCount: images.length,
    nodeCount: nodes.length,
    baseGalleryIds: images
      .map((image) => (image as Record<string, unknown>)?.galleryId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
    locationIds: nodes
      .map((node) => (node as Record<string, unknown>)?.locationId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
    markers: (markers as Array<Record<string, unknown>>).map((marker) => ({
      title: typeof marker?.title === 'string' ? marker.title : '',
      note: typeof marker?.note === 'string' ? marker.note : null,
    })),
    relationTexts: (relationTexts as Array<Record<string, unknown>>)
      .map((entry) => entry?.text)
      .filter((text): text is string => typeof text === 'string' && text.length > 0),
  };
}

export interface AdminStoryListQuery {
  search?: string;
  nsfw?: boolean;
  page: number;
  pageSize: number;
}

/**
 * Story-level moderation for the administrators: finding NSFW stories, toggling the flag,
 * removing a collaborator, and reading a story's media, boards and location maps for review.
 * Removing never requires the friendship the owner's own revocation does - the administrator
 * acts outside that relationship.
 */
export class AdminStoryService {
  async list(query: AdminStoryListQuery) {
    const conditions = [];
    if (query.nsfw !== undefined) {
      conditions.push(eq(stories.isNsfw, query.nsfw));
    }
    if (query.search) {
      const pattern = `%${query.search}%`;
      conditions.push(insensitiveLike(stories.title, pattern));
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: stories.id,
          title: stories.title,
          isNsfw: stories.isNsfw,
          isDeleted: stories.isDeleted,
          updatedAt: stories.updatedAt,
          ownerUserId: stories.userId,
          ownerUsername: users.username,
          ownerTag: users.tag,
          ownerDeleted: users.isDeleted,
        })
        .from(stories)
        .innerJoin(users, eq(users.id, stories.userId))
        .where(where)
        .orderBy(desc(stories.updatedAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      db.select({ total: count() }).from(stories).where(where),
    ]);
    return { items: rows, total, page: query.page, pageSize: query.pageSize };
  }

  /**
   * Toggles the adults-only flag through the story's own sync handler, in one transaction with
   * its operation-log entry - the same path AdminRecoveryService uses for restores. Writing the
   * row directly (the old way) bumped the version but recorded nothing, so collaborators
   * pulling incrementally never saw the flag change. Turning it on expels whoever is not
   * age-verified, at once; that runs after the commit, on the committed flag.
   */
  async setNsfw(storyId: string, isNsfw: boolean, adminUserId: string) {
    const handler = syncService.getEntityHandlers().get(OperationLogEntityType.Story);
    if (!handler) {
      throw new AppError(500, 'Story sync handler is not registered.');
    }
    const current = await handler.findById(storyId);
    if (!current || current.isDeleted) {
      throw new AppError(404, 'Story not found.');
    }
    const update: UpdateStoryUpdate = {
      type: 'update',
      entity: OperationLogEntityType.Story,
      id: storyId,
      changes: { isNsfw, version: current.version },
      operationTime: new Date().toISOString(),
    };
    const updated = await withTransaction(async (tx) => {
      await handler.update(update, current, { userId: adminUserId, storyId, database: tx });
      const stored = await handler.findById(storyId, tx);
      await syncService.appendOperationLog(
        {
          storyId,
          userId: adminUserId,
          update,
          entityId: storyId,
          entityVersion: stored?.version,
        },
        tx,
      );
      return stored;
    });
    if (isNsfw) {
      await storyNsfwService.revokeUnverifiedCollaborators(storyId);
    }
    return { id: storyId, title: updated?.title, isNsfw: updated?.isNsfw };
  }

  /** Who collaborates on a story right now (owner excluded - they cannot be removed). */
  async collaborators(storyId: string) {
    const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });
    if (!story || story.isDeleted) {
      throw new AppError(404, 'Story not found.');
    }
    return db
      .select({
        permissionId: storyPermissions.id,
        userId: users.id,
        username: users.username,
        tag: users.tag,
        permissionType: storyPermissions.permissionType,
      })
      .from(storyPermissions)
      .innerJoin(users, eq(users.id, storyPermissions.userId))
      .where(
        and(
          eq(storyPermissions.storyId, storyId),
          eq(storyPermissions.isDeleted, false),
          eq(users.isDeleted, false),
        ),
      );
  }

  /**
   * Removes one collaborator (and their open invitations) from a story. The owner cannot be
   * removed - the story is theirs. Unlike the owner's revocation, no friendship is required.
   */
  async removeCollaborator(storyId: string, targetUserId: string) {
    const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });
    if (!story || story.isDeleted) {
      throw new AppError(404, 'Story not found.');
    }
    if (story.userId === targetUserId) {
      throw new AppError(400, 'The owner cannot be removed from their own story.');
    }
    const permission = await db.query.storyPermissions.findFirst({
      where: and(
        eq(storyPermissions.storyId, storyId),
        eq(storyPermissions.userId, targetUserId),
        eq(storyPermissions.isDeleted, false),
      ),
    });
    if (!permission) {
      throw new AppError(404, 'This user does not collaborate on the story.');
    }
    // Permissions and invitations are not synced entities (no operation log to record), but the
    // tombstone and the invitation sweep are one act: both or neither.
    await withTransaction(async (tx) => {
      await tx
        .update(storyPermissions)
        .set({
          isDeleted: true,
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: permission.version + 1,
        })
        .where(eq(storyPermissions.id, permission.id));
      await tx
        .delete(storyInvitations)
        .where(
          and(eq(storyInvitations.storyId, storyId), eq(storyInvitations.inviteeId, targetUserId)),
        );
    });
    emitUserEvent(targetUserId, {
      type: 'story.access-revoked',
      storyId,
      storyTitle: story.title,
      reason: 'removed-by-admin',
    });
    emitUserEvent(targetUserId, { type: 'stories.catalog-changed' });
    emitUserEvent(story.userId, { type: 'story.collaborators-changed', storyId });
    return { message: 'Collaborator removed.' };
  }

  private async requireStory(storyId: string) {
    const story = await db.query.stories.findFirst({ where: eq(stories.id, storyId) });
    if (!story || story.isDeleted) {
      throw new AppError(404, 'Story not found.');
    }
    return story;
  }

  /** Live (non-deleted) media metadata of a story. Bytes stay behind the blob endpoint. */
  async media(storyId: string) {
    await this.requireStory(storyId);
    return db
      .select({
        id: galleries.id,
        fileName: galleries.fileName,
        title: galleries.title,
        mediaType: galleries.mediaType,
        mimeType: galleries.mimeType,
        sizeBytes: galleries.sizeBytes,
        hash: galleries.hash,
        sourceUrl: galleries.sourceUrl,
        extraNotes: galleries.extraNotes,
        isFavorite: galleries.isFavorite,
        updatedAt: galleries.updatedAt,
      })
      .from(galleries)
      .where(and(eq(galleries.storyId, storyId), eq(galleries.isDeleted, false)))
      .orderBy(desc(galleries.updatedAt));
  }

  /** Boards with a moderation summary (pins, notes, edge labels) instead of the raw drawing. */
  async boards(storyId: string) {
    await this.requireStory(storyId);
    const rows = await db
      .select({
        id: boards.id,
        name: boards.name,
        description: boards.description,
        content: boards.content,
        updatedAt: boards.updatedAt,
      })
      .from(boards)
      .where(and(eq(boards.storyId, storyId), eq(boards.isDeleted, false)))
      .orderBy(desc(boards.updatedAt));
    const summaries = rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      updatedAt: row.updatedAt,
      summary: summarizeBoardContent(row.content),
    }));
    // A pin pasted without its label shows the entity's name instead of a blank - the same
    // resolution the operation logs use, loaded from the current rows.
    const unlabeled = summaries.flatMap((board) =>
      board.summary.entityPins
        .filter((pin) => pin.entityId && !pin.label.trim())
        .map((pin) => ({ board, pin })),
    );
    if (unlabeled.length > 0) {
      const names = await enrichOperationLogNames(
        unlabeled.map((entry, index) => ({
          id: `pin:${index}`,
          entityType: entry.pin.entityType,
          entityId: entry.pin.entityId,
          storyId,
          userId: '',
          payload: {},
        })),
      );
      unlabeled.forEach((entry, index) => {
        entry.pin.label = names.get(`pin:${index}`)?.entityName ?? '';
      });
    }
    return summaries;
  }

  /** Sketches with a moderation summary (overlay kinds and texts) instead of the raw drawing. */
  async sketches(storyId: string) {
    await this.requireStory(storyId);
    const rows = await db
      .select({
        id: sketches.id,
        name: sketches.name,
        description: sketches.description,
        content: sketches.content,
        updatedAt: sketches.updatedAt,
      })
      .from(sketches)
      .where(and(eq(sketches.storyId, storyId), eq(sketches.isDeleted, false)))
      .orderBy(desc(sketches.updatedAt));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      updatedAt: row.updatedAt,
      summary: summarizeSketchContent(row.content),
    }));
  }

  /** Location maps with a moderation summary (bases, pins, marker texts). */
  async locationMaps(storyId: string) {
    await this.requireStory(storyId);
    const rows = await db
      .select({
        id: locationMaps.id,
        name: locationMaps.name,
        description: locationMaps.description,
        content: locationMaps.content,
        updatedAt: locationMaps.updatedAt,
      })
      .from(locationMaps)
      .where(and(eq(locationMaps.storyId, storyId), eq(locationMaps.isDeleted, false)))
      .orderBy(desc(locationMaps.updatedAt));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      updatedAt: row.updatedAt,
      summary: summarizeLocationMapContent(row.content),
    }));
  }

  /**
   * One media blob for moderation viewing. Same two gates as the user-facing download route:
   * the hash must be referenced by a live gallery row of this story, and the bytes must exist.
   * The admin check happens at the route - this service only proves the story/hash binding.
   */
  async blob(storyId: string, hash: string) {
    await this.requireStory(storyId);
    if (!HASH_PATTERN.test(hash)) {
      throw new AppError(400, 'Invalid media hash.');
    }
    if (!(await mediaStorageService.isReferencedInStory(storyId, hash))) {
      throw new AppError(404, 'Media not found in this story.');
    }
    const blob = await mediaStorageService.read(hash);
    if (!blob) {
      throw new AppError(404, 'Media content not available on this server.');
    }
    return blob;
  }

  private liveWhere(entry: BrowsableEntityTable, storyId: string) {
    const conditions = [eq(entry.storyColumn, storyId)];
    if (entry.isDeletedColumn) {
      conditions.push(eq(entry.isDeletedColumn, false));
    }
    return conditions.length > 1 ? and(...conditions) : conditions[0];
  }

  /** Every browsable entity type of a story with its live row count, in registry order. */
  async entityTypes(storyId: string) {
    await this.requireStory(storyId);
    const counts = await Promise.all(
      BROWSABLE_ENTITIES.map(async (entry) => {
        const [{ total }] = await db
          .select({ total: count() })
          .from(entry.table)
          .where(this.liveWhere(entry, storyId));
        return { entityType: entry.entityType, liveCount: total };
      }),
    );
    return counts;
  }

  /**
   * Raw rows of one entity type, every column as stored - moderation analysis, not a pretty
   * view. Live rows only (the operation log has no deletion flag, so it returns everything).
   */
  async entities(storyId: string, entityType: string, page: number, pageSize: number) {
    await this.requireStory(storyId);
    const entry = BROWSABLE_ENTITIES.find((candidate) => candidate.entityType === entityType);
    if (!entry) {
      throw new AppError(400, 'Unknown or non-story entity type.');
    }
    if (!Number.isInteger(page) || page < 1) {
      throw new AppError(400, 'Invalid page.');
    }
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > ADMIN_ENTITY_MAX_PAGE_SIZE) {
      throw new AppError(400, 'Invalid page size.');
    }
    const where = this.liveWhere(entry, storyId);
    const ordering: SQL[] = [];
    if (entry.orderColumn !== null) {
      ordering.push(desc(entry.orderColumn));
    }
    if (entry.idColumn !== null) {
      ordering.push(asc(entry.idColumn));
    }
    const base = db.select().from(entry.table).where(where);
    const rows = await (ordering.length > 0 ? base.orderBy(...ordering) : base)
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const [{ total }] = await db.select({ total: count() }).from(entry.table).where(where);
    // Each row carries the name the shared handlers call it by (composites resolved through
    // their references, like the operation logs), so the listing can name a row by its name
    // and id together instead of making the reviewer open it to learn what it is.
    const { names } = await enrichDeletedDisplayNames(
      rows.map((row) => ({
        entityType,
        id: String((row as { id: unknown }).id),
        storyId,
        name: getSimpleDisplayName(entityType, row as Record<string, unknown>),
        row: row as Record<string, unknown>,
      })),
    );
    const items = rows.map((row) => ({
      ...row,
      _displayName: names.get(`${entityType}:${(row as { id: unknown }).id}`) ?? null,
    }));
    return { items, total, page, pageSize };
  }
}

export const adminStoryService = new AdminStoryService();
