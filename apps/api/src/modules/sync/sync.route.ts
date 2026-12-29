import {
  isProtocolSupported,
  MAX_SYNC_BATCH_SIZE,
  MIN_SUPPORTED_SYNC_PROTOCOL,
  SYNC_PROTOCOL_HEADER,
  SYNC_PROTOCOL_VERSION,
} from '@keres/shared';
import { Elysia, t } from 'elysia';
import { z } from 'zod';
import { env } from '@/config/env';
import type { JWTPayload } from '@/index';
import { syncService } from '@/services/sync/SyncService';
import {
  decodePullQuery,
  encodePullResponse,
  encodePushResponse,
  keresServerWireCodec,
} from '@/services/sync/keresServerWireCodec';
import { logger } from '@/utils/logger';
import { AppError } from '@/utils/errors';
import { createAttemptLimiter } from '@/utils/rateLimiter';

const syncAttemptLimiter = createAttemptLimiter({
  maxAttempts: env.SYNC_REQUESTS_PER_MINUTE,
  windowMs: 60 * 1000,
});

/**
 * Only the batch ceiling is enforced at the edge. Each element is validated inside the push
 * service, where a malformed one becomes a per-operation `validation` conflict: rejecting the
 * whole array here (422) failed every valid operation queued behind a single bad one, on every
 * retry, forever.
 */
const PushBodySchema = z.array(z.unknown()).max(MAX_SYNC_BATCH_SIZE);

/** Mirrors SyncConflictSchema (packages/shared) - not the Zod schema itself, same reasoning
 *  as the body comment below: Elysia's OpenAPI output from a Zod schema isn't valid JSON
 *  Schema, so this is hand-written to actually render in swagger. */
const SyncConflictResponseSchema = t.Object({
  clientOperationId: t.Optional(t.String()),
  entity: t.String(),
  entityId: t.String(),
  type: t.String(),
  reason: t.String(),
  message: t.String(),
  clientVersion: t.Optional(t.Number()),
  serverVersion: t.Optional(t.Number()),
  serverEntity: t.Optional(t.Nullable(t.Record(t.String(), t.Any()))),
  ownEntity: t.Optional(t.Nullable(t.Record(t.String(), t.Any()))),
  attemptedChanges: t.Optional(t.Record(t.String(), t.Any())),
  changedFields: t.Optional(t.Array(t.String())),
  entityOperationVersion: t.Optional(t.Number()),
});

/** Mirrors SyncAppliedOperationSchema (packages/shared). */
const SyncAppliedOperationResponseSchema = t.Object({
  clientOperationId: t.Optional(t.String()),
  operationId: t.Optional(t.String()),
  operationVersion: t.Number(),
  entityVersion: t.Optional(t.Number()),
  entity: t.String(),
  entityId: t.String(),
});

/**
 * Sync is refused across an incompatible synchronization protocol.
 *
 * This is the half of the gate that protects anybody, because the other half lives in the client and
 * an old client does not have it. A newer server can send a row an older client's local schema
 * refuses - a null in a `NOT NULL` column - and that insert fails on the device, wedging the story's
 * sync in a retry loop the writer cannot escape from inside the app. Refusing here turns that into
 * one clear message.
 *
 * It gates on the protocol rather than the release, so two releases that did not change the wire
 * keep working together. A request with no protocol header is refused: a client old enough not to
 * announce one predates the announcement, which is exactly the case being guarded against.
 *
 * Only `/sync` is gated. A mismatched client must still reach `/kerescheck` to find out why, and log
 * in so the app can say something better than "unauthorized".
 */
function assertProtocolCompatible(headers: Record<string, string | undefined>): void {
  const announced = headers[SYNC_PROTOCOL_HEADER];
  if (isProtocolSupported(announced)) return;

  logger.warn(
    `Sync refused: client protocol ${announced ?? '(none)'} against server ${MIN_SUPPORTED_SYNC_PROTOCOL}..${SYNC_PROTOCOL_VERSION}.`,
  );
  throw new AppError(
    426,
    `This app speaks synchronization protocol ${announced ?? '(none)'} and this server supports ` +
      `${MIN_SUPPORTED_SYNC_PROTOCOL} to ${SYNC_PROTOCOL_VERSION}. Update whichever is behind.`,
  );
}

export const syncRoute = new Elysia()
  .decorate('user', null as JWTPayload | null)
  .post(
    '/:storyId',
    async ({ params, body, user, headers }) => {
      assertProtocolCompatible(headers);
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }

      if (!syncAttemptLimiter.registerAttempt(user.userId)) {
        throw new AppError(429, 'Too many sync requests. Try again shortly.');
      }

      const { storyId } = params;
      const parsedUpdates = PushBodySchema.parse(body);

      const { lastOperationVersion, applied, conflicts } =
        await syncService.processAndRecordUpdates(user.userId, storyId, parsedUpdates);

      logger.info('Received sync updates', {
        storyId,
        applied: applied.length,
        conflicts: conflicts.length,
        lastOperationVersion,
      });

      // `permission_revoked` entered the reason enum with protocol 7; a pre-7 client's schema
      // predates the value, so degrade it to the `unauthorized` it already understands.
      const announcedProtocol = Number(headers[SYNC_PROTOCOL_HEADER] ?? 0);
      const wireConflicts =
        announcedProtocol >= SYNC_PROTOCOL_VERSION
          ? conflicts
          : conflicts.map((conflict) =>
              conflict.reason === 'permission_revoked'
                ? { ...conflict, reason: 'unauthorized' as const }
                : conflict,
            );
      return {
        message: `Sync updates received and processed for story ${storyId}`,
        // A per-operation result: without it the client cannot tell which operations went through and which
        // were refused, and ends up marking the refused ones as synchronized.
        ...encodePushResponse({
          processed: parsedUpdates.length,
          maxOperationVersion: lastOperationVersion,
          applied,
          conflicts: wireConflicts,
        }),
      };
    },
    {
      params: t.Object({
        storyId: t.String(), // ULID for the story
      }),
      // Confirmed: Elysia does run this Zod schema at request time (a non-array or oversized body 422s
      // before the handler runs, same as a TypeBox schema would). What it does NOT do well is
      // feed swagger's OpenAPI output - the generated spec for this field is Zod's own internal
      // `_def` AST, not valid JSON Schema, so it won't render meaningfully in Swagger UI or
      // work with any codegen tool that expects a real OpenAPI schema.
      body: PushBodySchema,
      response: {
        200: t.Object({
          message: t.String(),
          processedUpdates: t.Number(),
          serverMaxOperationVersion: t.Number(),
          applied: t.Array(SyncAppliedOperationResponseSchema),
          conflicts: t.Array(SyncConflictResponseSchema),
        }),
        401: t.Object({ message: t.String() }),
      },
      detail: {
        summary: 'Synchronize local story updates with the server',
        description:
          'Receives an array of story updates (create, update, delete) from a client ' +
          'and applies them to the server database, handling conflict resolution. The request ' +
          'body is a JSON array; every element shares this envelope: `type` ' +
          '("create"|"update"|"delete"), `entity` (one of ~25 registered sync entity ' +
          'names, e.g. "Character", "Scene", "TagRelation" - see SyncService.getEntityHandlers), ' +
          '`id`, `operationVersion`, `operationTime` (ISO string), `originatingUser`, and an ' +
          'optional `clientOperationId` used to correlate this operation with its result in the ' +
          "response. On top of that envelope: a `create` carries `data` (the new entity's " +
          'fields), an `update` carries `changes` (a partial patch) plus the base `version` it ' +
          "was built on, and a `delete` carries just that base `version`. A row's place is its " +
          'own `rank` field, moved by an `update` like any other. The exact required ' +
          'fields of `data`/`changes` differ per entity - this is a true union of ~25 shapes, ' +
          'which is why the request body below is documented as an opaque schema rather than ' +
          'a precise one: TypeBox (what would normally render a real shape in swagger for this ' +
          "framework) can't express that union without becoming misleading busywork to keep in " +
          'sync, and Zod (the schema actually enforcing it) produces its own internal ' +
          'representation here instead of standard JSON Schema when Elysia serializes it for ' +
          'this page. The response shape below is precise and can be trusted as-is.',
        tags: ['Sync'],
      },
    },
  )
  .get(
    '/:storyId/pull',
    async ({ params, query, user, headers }) => {
      assertProtocolCompatible(headers);
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }

      if (!syncAttemptLimiter.registerAttempt(user.userId)) {
        throw new AppError(429, 'Too many sync requests. Try again shortly.');
      }

      const { storyId } = params;
      const { lastOperationVersion, lastPublicFavoriteVersion } = query;

      // Both halves of the roster checksum or neither: a half-sent fingerprint is treated
      // as no fingerprint, which keeps old clients on the legacy always-send behaviour.
      const pullRequest = decodePullQuery(query);

      const {
        updates,
        publicFavorites,
        serverMaxOperationVersion,
        role,
        favoritesFingerprint,
        capabilities,
        revealedRows,
      } = await syncService.getUpdatesForStory(
        user.userId,
        storyId,
        lastOperationVersion,
        lastPublicFavoriteVersion,
        pullRequest.extras?.favorites,
        pullRequest.extras?.capabilitiesVersion,
        pullRequest.extras?.lastCapabilityEpoch,
        pullRequest.extras?.hiddenTypes,
      );

      logger.info('Received pull request', {
        storyId,
        lastOperationVersion,
        updatesFound: updates.length,
        serverMaxOperationVersion,
      });

      return {
        message: `Pull request received for story ${storyId}`,
        ...encodePullResponse({
          operations: updates.map((update) => keresServerWireCodec.decodeOperation(update)),
          maxOperationVersion: serverMaxOperationVersion,
          nextCursor: serverMaxOperationVersion,
          hasMore: updates.length > 0,
          extras: { publicFavorites, favoritesFingerprint, role, capabilities, revealedRows },
        }),
      };
    },
    {
      params: t.Object({
        storyId: t.String(), // ULID for the story
      }),
      query: t.Object({
        lastOperationVersion: t.Numeric({ minimum: 0 }),
        lastPublicFavoriteVersion: t.Optional(t.Numeric({ minimum: 0 })),
        favoritesCount: t.Optional(t.Numeric({ minimum: 0 })),
        favoritesMaxVersion: t.Optional(t.Numeric({ minimum: 0 })),
        capabilitiesVersion: t.Optional(t.Numeric({ minimum: 0 })),
        lastCapabilityEpoch: t.Optional(t.Numeric({ minimum: 0 })),
        hiddenTypes: t.Optional(t.String()),
      }),
      detail: {
        summary: 'Pull story updates from the server',
        description:
          'Allows clients to request story updates from the server for a specific story since their last known operation version.',
        tags: ['Sync'],
      },
      response: t.Object({
        message: t.String(),
        updates: t.Array(t.Any()),
        publicFavorites: t.Array(t.Any()),
        serverMaxOperationVersion: t.Number(),
        role: t.Union([t.Literal('owner'), t.Literal('writer'), t.Literal('reader')]),
        // Present only for `individual_public` stories: the roster checksum the client
        // echoes back on the next pull, and adopts for the remaining pages of this one.
        favoritesFingerprint: t.Optional(t.Object({ count: t.Number(), maxVersion: t.Number() })),
        // Protocol 7 only: the caller's resolved grants, when the client opted in.
        capabilities: t.Optional(
          t.Object({
            role: t.String(),
            // A custom role's display name, for the collaborator's own role card: definitions
            // are owner-only to list, so the snapshot is the holder's only copy. Undeclared
            // here, Elysia strips it from the response.
            roleName: t.Optional(t.String()),
            epoch: t.Number(),
            read: t.Record(t.String(), t.Any()),
            write: t.Record(t.String(), t.Boolean()),
          }),
        ),
        revealedRows: t.Optional(t.Record(t.String(), t.Array(t.Record(t.String(), t.Any())))),
      }),
    },
  )
  .get(
    '/pullpreviews',
    async ({ user, headers }) => {
      assertProtocolCompatible(headers);
      if (!user || !user.userId) {
        throw new AppError(401, 'Unauthorized: User not authenticated.');
      }

      const storyPreviews = await syncService.getStoriesWithLastOperationVersionForUser(
        user.userId,
      );

      return {
        message: 'Successfully fetched story previews.',
        storyPreviews: storyPreviews,
      };
    },
    {
      detail: {
        summary: 'Get previews of all stories accessible by the user',
        description:
          'Returns a list of story IDs and their latest operation versions for all stories the authenticated user owns or has read/write permissions for.',
        tags: ['Sync'],
      },
      response: t.Object({
        message: t.String(),
        storyPreviews: t.Array(
          t.Object({
            storyId: t.String(),
            lastOperationVersion: t.Number(),
            role: t.Union([t.Literal('owner'), t.Literal('writer'), t.Literal('reader')]),
          }),
        ),
      }),
    },
  );
