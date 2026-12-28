/**
 * @jest-environment node
 */
import { eq } from 'drizzle-orm';
import * as schema from '@/src/db/schema';
import { StoryReadOnlyError } from '@/src/services/sync/syncUtils';
import {
  MODELLED_ENTITY_TYPES,
  STORY_ID,
  SyncHarness,
  type SyncDevice,
  USER_ID,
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
 * collaborator device as a custom-role member whose grants the driver mutates mid-run
 * (Character write; Tag read/write). The collaborator learns each change only through a
 * pull (snapshot import + purge run for real), edits made under a stale snapshot are
 * refused by the server as `permission_revoked` and settled at random, and edits under a
 * closed local gate throw `StoryReadOnlyError` before anything is written.
 *
 * Invariants: denied work never reaches the server rows; after any completed sync the
 * collaborator holds no live row of a type its snapshot hides; the owner converges fully;
 * the collaborator converges on everything delivered to it (hidden-era rows stay behind
 * its cursor — the model backend wires no reveal snapshot, the API layer's job, covered
 * deterministically in `storyPermission.integration.test.ts`).
 *
 * Model backend only: the API fuzz backend acts as the single seeded user, so role
 * scenarios there run owner-mode (see `scripts/charon-fuzz-api.ts`).
 */
const COLLAB_USER_ID = 'collab-user';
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

const describeRoles = process.env.CHARON_FUZZ_API ? describe.skip : describe;
describeRoles('collaborator role fuzz (model backend)', () => {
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

      harness = new SyncHarness(undefined, 'linear');
      harness.install();
      await harness.prepare([]);
      const policy = harness.server.mutablePolicy!;
      expect(policy).toBeDefined();

      let grants: RoleGrants = { characterWrite: true, tagWrite: false, tagReadNone: true };
      let epoch = 1;
      const applyGrants = () => {
        policy.setCapabilities(COLLAB_USER_ID, capabilitiesFor(grants, epoch) as never);
      };
      applyGrants();

      const ana = await harness.addDevice('ana');
      const bia = await harness.addDevice('bia', {
        userId: COLLAB_USER_ID,
        myRole: 'reader',
        capabilities: capabilitiesFor(grants, epoch),
        capabilityEpoch: epoch,
      });
      const devices = [ana, bia];
      const userOf = (device: SyncDevice) => (device === bia ? COLLAB_USER_ID : USER_ID);

      const denied = new Map<string, { entity: string; name: string; type: string }>();
      let localRefusals = 0;
      let toggles = 0;
      let counter = 0;

      const settle = async (device: SyncDevice, forced?: 'keep-server') => {
        for (const conflict of await device.pendingConflicts()) {
          if (device === bia && conflict.reason === 'permission_revoked') {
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
        const outcome = await device.sync();
        await settle(device);
        if (device === bia && outcome === 'ok') {
          const story = (await bia.story()) as
            | { capabilities?: { read?: Record<string, string> } }
            | undefined;
          if (story?.capabilities?.read?.Tag === 'none') {
            expect(await liveRows(bia, 'Tag')).toEqual([]);
          }
        }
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

      for (let step = 0; step < STEPS; step += 1) {
        counter += 1;
        if (chance(0.14)) {
          const dimension = pick(['characterWrite', 'tagWrite', 'tagReadNone'] as const);
          grants = { ...grants, [dimension]: !grants[dimension] };
          if (grants.tagWrite) grants.tagReadNone = false;
          if (grants.tagReadNone) grants.tagWrite = false;
          epoch += 1;
          applyGrants();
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
      grants = { characterWrite: true, tagWrite: true, tagReadNone: false };
      epoch += 1;
      applyGrants();
      for (let round = 0; round < 8; round += 1) {
        await ana.sync();
        await bia.sync();
        await settle(ana, 'keep-server');
        await settle(bia, round >= 5 ? 'keep-server' : undefined);
        if (
          (await bia.pendingConflicts()).length === 0 &&
          (await ana.pendingConflicts()).length === 0 &&
          (await bia.unsyncedOperations()).length === 0 &&
          (await ana.unsyncedOperations()).length === 0
        ) {
          break;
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

      // The collaborator holds nothing live the server lacks, and held rows match it.
      for (const entityType of ['Character', 'Tag'] as const) {
        const theirs = new Map(serverLive(entityType).map((row) => [String(row.id), row]));
        for (const row of await liveRows(bia, entityType)) {
          const serverRow = theirs.get(String(row.id));
          expect(serverRow).toBeDefined();
          expect(row).toMatchObject({ name: serverRow!.name, version: serverRow!.version });
        }
      }

      expect(toggles).toBeGreaterThan(0);
      expect(localRefusals + denied.size).toBeGreaterThan(0);
    },
  );
});
