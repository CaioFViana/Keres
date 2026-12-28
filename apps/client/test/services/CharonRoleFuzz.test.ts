/**
 * @jest-environment node
 */
import { eq } from 'drizzle-orm';
import * as schema from '@/src/db/schema';
import { StoryReadOnlyError } from '@/src/services/sync/syncUtils';
import {
  ApiSyncBackend,
  MODELLED_ENTITY_TYPES,
  STORY_ID,
  SyncHarness,
  type SyncDevice,
} from '@/test/helpers/charonDevices';

jest.mock('@/src/state/ui/notificationStore', () => ({
  useNotificationStore: { getState: () => ({ showNotification: jest.fn() }) },
}));
jest.mock('@/src/services/media/MediaSyncService', () => ({
  createMediaSyncService: () => ({
    syncStoryMedia: async () => ({ uploaded: 0, downloaded: 0, failed: 0, offline: false }),
  }),
}));

/**
 * Collaborator fuzz over the real client services and engine, against the in-memory
 * reference backend acting per-device-user: the owner device syncs as the story owner, the
 * collaborator devices as custom-role members whose grants the driver mutates mid-run
 * independently (Character write; Tag read/write); one collaborator additionally loses
 * access entirely for a window (server-side revoke) and is re-added. Collaborators learn
 * each change only through a pull (snapshot import + purge run for real), edits made under
 * a stale snapshot are refused by the server as `permission_revoked` and settled at
 * random, and edits under a closed local gate throw `StoryReadOnlyError`.
 *
 * Invariants: denied work never reaches the server rows; after any completed sync the
 * collaborator holds no live row of a type its snapshot hides; the owner converges fully;
 * each collaborator also converges fully — the model backend's reveal snapshot (mirroring
 * the API pull extras) delivers rows whose operations sat behind the cursor while hidden.
 *
 * Both backends run it: the reference backend acts per-device-user in-process, and the
 * API fuzz backend (`scripts/charon-fuzz-api.ts`) seeds the same two collaborators with
 * per-device tokens and answers role mutations at `/__fuzz/role`.
 */
const COLLAB_USER_ID = 'collab-user';
const COLLAB2_USER_ID = 'collab2-user';
const SEEDS = [5, 17, 29];
const STEPS = 45;

function prng(seed: number) {
  let state = seed >>> 0;
  return () => {
    let t = (state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RoleGrants {
  characterWrite: boolean;
  tagWrite: boolean;
  tagReadNone: boolean;
}

function capabilitiesFor(grants: RoleGrants, epoch: number) {
  const write: Record<string, boolean> = {};
  for (const entityType of MODELLED_ENTITY_TYPES) write[entityType] = false;
  write.Character = grants.characterWrite;
  write.Tag = grants.tagWrite;
  write.Favorite = true;
  return {
    role: 'custom:role-fuzz',
    epoch,
    read: { Tag: grants.tagReadNone ? ('none' as const) : ('all' as const) },
    write,
  };
}

const idFor = (prefix: string, index: number) =>
  `01J00000000000000000FR${prefix}${String(index).padStart(3, '0')}`;

describe('collaborator role fuzz', () => {
  let harness: SyncHarness;

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    await harness?.dispose();
    jest.restoreAllMocks();
  });

  it.each(SEEDS)(
    'seed %i: denied work never lands, hidden types purge, owner converges',
    async (seed) => {
      const random = prng(seed);
      const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
      const chance = (probability: number) => random() < probability;

      const apiOrigin = process.env.CHARON_FUZZ_API;
      harness = new SyncHarness(apiOrigin ? new ApiSyncBackend(apiOrigin) : undefined, 'linear');
      harness.install();
      await harness.prepare([]);

      // In API mode the collaborators are server-registered users: role control and
      // snapshots must name their real ids, not the model-mode constants.
      const biaUserId = harness.backend.collaboratorUserId?.('rolebia') ?? COLLAB_USER_ID;
      const caioUserId = harness.backend.collaboratorUserId?.('rolecaio') ?? COLLAB2_USER_ID;
      const grantsByUser = new Map<string, RoleGrants>([
        [biaUserId, { characterWrite: true, tagWrite: false, tagReadNone: true }],
        [caioUserId, { characterWrite: false, tagWrite: true, tagReadNone: false }],
      ]);
      const revokedUsers = new Set<string>();
      const applyGrants = async (userId: string) => {
        await harness.backend.setCollabGrants?.(
          userId,
          revokedUsers.has(userId) ? null : grantsByUser.get(userId)!,
        );
      };
      for (const userId of grantsByUser.keys()) await applyGrants(userId);

      const seedFor = (userId: string) => {
        const snapshot = harness.backend.snapshotForUser?.(userId) as
          | { epoch?: number }
          | undefined;
        return {
          userId,
          myRole: 'reader',
          capabilities: snapshot ?? capabilitiesFor(grantsByUser.get(userId)!, 1),
          capabilityEpoch: snapshot?.epoch ?? 1,
        };
      };
      const ana = await harness.addDevice('ana');
      // Device names double as the API backend's collaborator-token keys; they must not
      // collide with the convergence fuzz's owner-mode device names (see the fuzz server).
      const bia = await harness.addDevice('rolebia', seedFor(biaUserId));
      const caio = await harness.addDevice('rolecaio', seedFor(caioUserId));
      const devices = [ana, bia, caio];
      // The owner's id is the backend's (the API reset registers a fresh user per run).
      const userOf = (device: SyncDevice) =>
        device === bia ? biaUserId : device === caio ? caioUserId : harness.userId;

      const denied = new Map<string, { entity: string; name: string; type: string }>();
      let localRefusals = 0;
      let toggles = 0;
      let counter = 0;

      const settle = async (device: SyncDevice, forced?: 'keep-server') => {
        for (const conflict of await device.pendingConflicts()) {
          if (device !== ana && conflict.reason === 'permission_revoked') {
            const name = conflict.localValues.name;
            if (typeof name === 'string') {
              denied.set(conflict.entityId, {
                entity: conflict.entityType,
                name,
                type: conflict.localOperationType,
              });
            }
          }
          const choice =
            forced ?? (random() < 0.5 ? 'keep-local' : random() < 0.8 ? 'keep-server' : 'dismiss');
          if (choice === 'keep-local') await device.conflicts.resolveKeepLocal(conflict.id);
          else if (choice === 'keep-server') await device.conflicts.resolveKeepServer(conflict.id);
          else await device.conflicts.dismissConflict(conflict.id);
        }
      };

      const liveRows = async (device: SyncDevice, entityType: 'Character' | 'Tag') => {
        const table = entityType === 'Character' ? schema.characters : schema.tags;
        const rows = await device.database.db
          .select()
          .from(table)
          .where(eq((table as never as { storyId: never }).storyId, STORY_ID));
        return (rows as Record<string, unknown>[]).filter((row) => row.isDeleted !== true);
      };

      const syncChecked = async (device: SyncDevice) => {
        let outcome: string;
        try {
          outcome = await device.sync();
        } catch {
          outcome = 'failed'; // Revoked access surfaces as a refused cycle, not a crash.
        }
        await settle(device);
        if (device !== ana && outcome === 'ok' && !revokedUsers.has(userOf(device))) {
          const story = (await device.story()) as
            | { capabilities?: { read?: Record<string, string> } }
            | undefined;
          if (story?.capabilities?.read?.Tag === 'none') {
            expect(await liveRows(device, 'Tag')).toEqual([]);
          }
        }
        return outcome;
      };

      const attempt = async (work: () => Promise<unknown>) => {
        try {
          await work();
        } catch (error) {
          if (error instanceof StoryReadOnlyError) {
            localRefusals += 1;
            return;
          }
          throw error;
        }
      };

      const REVOKE_FROM = 16;
      const REVOKE_UNTIL = 25;
      for (let step = 0; step < STEPS; step += 1) {
        counter += 1;
        // Bia's access is fully revoked for a window, then restored with whatever grants
        // the toggles left behind; work queued in the window meets the new grants on push.
        if (step === REVOKE_FROM) {
          revokedUsers.add(biaUserId);
          await applyGrants(biaUserId);
        }
        if (step === REVOKE_UNTIL) {
          revokedUsers.delete(biaUserId);
          await applyGrants(biaUserId);
        }
        for (const userId of grantsByUser.keys()) {
          if (revokedUsers.has(userId) || !chance(0.1)) continue;
          const dimension = pick(['characterWrite', 'tagWrite', 'tagReadNone'] as const);
          const next = {
            ...grantsByUser.get(userId)!,
            [dimension]: !grantsByUser.get(userId)![dimension],
          };
          if (next.tagWrite) next.tagReadNone = false;
          if (next.tagReadNone) next.tagWrite = false;
          grantsByUser.set(userId, next);
          await applyGrants(userId);
          toggles += 1;
        }
        const device = pick(devices);
        const userId = userOf(device);
        const roll = random();
        if (roll < 0.3) {
          const id = idFor('C', counter);
          await attempt(() =>
            device.characters.createCharacter(userId, {
              id,
              storyId: STORY_ID,
              name: `role-${seed}-${counter}`,
            } as never),
          );
        } else if (roll < 0.5) {
          const live = await liveRows(device, 'Character');
          if (live.length > 0) {
            const row = pick(live);
            await attempt(() =>
              device.characters.updateCharacter(userId, String(row.id), {
                name: `role-${seed}-${counter}-edit`,
              } as never),
            );
          }
        } else if (roll < 0.62) {
          const live = await liveRows(device, 'Character');
          if (live.length > 0) {
            const row = pick(live);
            await attempt(() => device.characters.deleteCharacter(userId, String(row.id)));
          }
        } else if (roll < 0.72) {
          const id = idFor('T', counter);
          await attempt(() =>
            device.tags.createTag(userId, {
              id,
              storyId: STORY_ID,
              name: `roletag-${seed}-${counter}`,
              color: null,
              isFavorite: false,
              extraNotes: null,
            } as never),
          );
        } else if (roll < 0.82) {
          const live = await liveRows(device, 'Tag');
          if (live.length > 0) {
            const row = pick(live);
            await attempt(() =>
              device.tags.updateTag(userId, String(row.id), {
                name: `roletag-${seed}-${counter}-edit`,
              } as never),
            );
          }
        } else if (roll < 0.9) {
          const live = await liveRows(device, 'Tag');
          if (live.length > 0) {
            const row = pick(live);
            await attempt(() => device.tags.deleteTag(userId, String(row.id)));
          }
        }
        if (chance(0.35)) await syncChecked(device);
      }

      // Final all-grant and quiescence.
      for (const userId of grantsByUser.keys()) {
        revokedUsers.delete(userId);
        grantsByUser.set(userId, { characterWrite: true, tagWrite: true, tagReadNone: false });
        await applyGrants(userId);
      }
      for (let round = 0; round < 12; round += 1) {
        for (const device of devices) {
          try {
            await device.sync();
          } catch {
            // A refused cycle just means more rounds to settle.
          }
        }
        await settle(ana, 'keep-server');
        await settle(bia, round >= 5 ? 'keep-server' : undefined);
        await settle(caio, round >= 5 ? 'keep-server' : undefined);
        const settled = await Promise.all(
          devices.map(async (device) => ({
            pending: (await device.pendingConflicts()).length,
            unsynced: (await device.unsyncedOperations()).length,
          })),
        );
        if (settled.every((s) => s.pending === 0 && s.unsynced === 0)) break;
      }

      // Quiescence of queues is not convergence of cursors: a rebased push can land after
      // another device's last pull in the same round. Two unconditional rounds close that.
      for (let round = 0; round < 2; round += 1) {
        for (const device of devices) {
          try {
            await device.sync();
          } catch {
            // Settled below; the next round retries.
          }
          await settle(device, 'keep-server');
        }
      }
      const serverRows = await harness.backend.rows();
      const serverLive = (entityType: string) =>
        [...serverRows.entries()]
          .filter(([key, row]) => key.startsWith(`${entityType}:`) && row.isDeleted !== true)
          .map(([, row]) => row);

      // Denied work never landed: creates absent, edited names nowhere on the server.
      for (const [entityId, denial] of denied) {
        const key = `${denial.entity}:${entityId}`;
        if (denial.type === 'create') {
          expect(serverRows.has(key)).toBe(false);
        } else if (denial.type === 'update') {
          expect(serverLive(denial.entity).some((row) => row.name === denial.name)).toBe(false);
        }
      }

      // The owner converged fully on both exercised types.
      for (const entityType of ['Character', 'Tag'] as const) {
        const mine = new Map((await liveRows(ana, entityType)).map((row) => [String(row.id), row]));
        const theirs = new Map(serverLive(entityType).map((row) => [String(row.id), row]));
        expect(new Set(mine.keys())).toEqual(new Set(theirs.keys()));
        for (const [id, row] of theirs) {
          expect(mine.get(id)).toMatchObject({ name: row.name, version: row.version });
        }
      }

      // Each collaborator converged fully: the model backend's reveal snapshot delivers
      // rows whose operations sat behind the cursor while their type was hidden, so even
      // tags match the server set exactly — not just the delivered subset.
      for (const device of [bia, caio]) {
        for (const entityType of ['Character', 'Tag'] as const) {
          const theirs = new Map(serverLive(entityType).map((row) => [String(row.id), row]));
          const mine = new Map(
            (await liveRows(device, entityType)).map((row) => [String(row.id), row]),
          );
          expect(new Set(mine.keys())).toEqual(new Set(theirs.keys()));
          for (const [id, row] of theirs) {
            expect(mine.get(id)).toMatchObject({ name: row.name, version: row.version });
          }
        }
      }

      expect(toggles).toBeGreaterThan(0);
      expect(localRefusals + denied.size).toBeGreaterThan(0);
    },
  );
});
