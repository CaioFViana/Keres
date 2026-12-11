/**
 * @jest-environment node
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/**
 * The border between drawing and fetching data, checked rather than agreed.
 *
 * A type imported as a value keeps the whole module in the runtime graph: until
 * recently, ten presentation components dragged 92 modules - drizzle,
 * expo-sqlite, axios and the four stores - along to draw a card, and the screens closed a cycle
 * with the navigator by importing the `ParamList` back as a value. The
 * `@typescript-eslint/consistent-type-imports` rule stops the relapse line by line; these
 * tests stop the structural relapse.
 */

const SOURCE_ROOT = resolve(__dirname, '../../src');

/** `import type` blocks vanish at compile time and do not count towards the runtime graph. */
const TYPE_BLOCK = /^import\s+type\s*\{[^}]*\}\s*from\s*['"][^'"]+['"];?/gm;
const TYPE_DEFAULT = /^import\s+type\s+\w+\s+from\s*['"][^'"]+['"];?/gm;
const IMPORT = /(?:from|import)\s+['"]([^'"]+)['"]/g;

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

function resolveImport(specifier: string, origin: string): string | null {
  const base = specifier.startsWith('@/src/')
    ? join(SOURCE_ROOT, specifier.slice('@/src/'.length))
    : specifier.startsWith('.')
      ? resolve(dirname(origin), specifier)
      : null;
  if (!base) return null;
  for (const candidate of [`${base}.tsx`, `${base}.ts`, join(base, 'index.ts')]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // A non-existent path: the next candidate decides.
    }
  }
  return null;
}

/** Only the edges that survive compilation. */
function valueImportsOf(path: string): string[] {
  const source = readFileSync(path, 'utf8').replace(TYPE_BLOCK, '').replace(TYPE_DEFAULT, '');
  return Array.from(source.matchAll(IMPORT), (match) => match[1])
    .map((specifier) => resolveImport(specifier, path))
    .filter((target): target is string => target !== null);
}

/** Bodies of the simple `useEffect(() => { ... })` form used by screen data lifecycles. */
function effectBodies(source: string): string[] {
  const marker = 'useEffect(() => {';
  const bodies: string[] = [];
  let start = 0;
  while (true) {
    const effectStart = source.indexOf(marker, start);
    if (effectStart === -1) return bodies;
    const bodyStart = effectStart + marker.length;
    let depth = 1;
    let cursor = bodyStart;
    for (; cursor < source.length && depth > 0; cursor += 1) {
      if (source[cursor] === '{') depth += 1;
      else if (source[cursor] === '}') depth -= 1;
    }
    if (depth === 0) bodies.push(source.slice(bodyStart, cursor - 1));
    start = cursor;
  }
}

const sourceFiles = listSourceFiles(SOURCE_ROOT);
const relativeOf = (path: string) => relative(SOURCE_ROOT, path).replace(/\\/g, '/');
const graph = new Map(sourceFiles.map((path) => [path, valueImportsOf(path)]));

/**
 * Components that still fetch their own data. It is known debt, not a licence: the list can only
 * shrink. A new component here means data fetching has dropped back down into the
 * drawing layer - its place is in a screen or a hook, with the data arriving by prop.
 */
const COMPONENTS_THAT_STILL_FETCH = [
  // App bootstrap: wires auth, sync and the local database before any screen mounts.
  'components/features/app/SyncInitializer.tsx',
];

/**
 * Detail screens own their initial fetch, but must do it through the lifecycle hook. This keeps
 * the fetch independent from live-event subscriptions, preventing a refresh from recreating the
 * listener and recursively requesting the same entity.
 */
const ENTITY_DETAIL_SCREEN =
  /^screens\/(?:characters|items|item-journeys|locations|notes|tags|world-rules)\/.*Detail.*Screen\.tsx$|^screens\/narrative-elements\/(?:scenes|chapters|choices)\/.*Detail.*Screen\.tsx$/;

/** Shared lifecycle owners that refresh visible data from local entity events. */
const SHARED_REFRESH_LIFECYCLE_OWNERS = [
  'components/features/app/SyncInitializer.tsx',
  'hooks/lists/useDetailRecord.ts',
  'hooks/lists/useLoadedResource.ts',
  'hooks/arcs/useAppearsInArcs.ts',
  'hooks/arcs/useEntityArcIds.ts',
  'hooks/entity/useCustomAttributeValues.ts',
  'hooks/social/useFavoriters.ts',
  'hooks/sync/useOperationLogs.ts',
  'hooks/comments/useStoryComments.ts',
  'hooks/chapter/useChapterNames.ts',
  'hooks/comments/useEntityComments.ts',
  'hooks/relations/useSeeAlsoRelations.ts',
  'hooks/story/useStoryCalendar.ts',
  'screens/plots/useStoryPlots.ts',
  'hooks/story/useStoryRole.ts',
  'hooks/story/useStorySchemaFields.ts',
  'hooks/story/useStoryStats.ts',
  'mentions/MentionMatcherProvider.tsx',
  'screens/enter-stack/social/FriendDetailScreen.tsx',
] as const;

/** Components that draw story content - the basis of the site's static showcase. */
const PRESENTATIONAL_SEEDS = [
  'components/features/list-items/CharacterListItem.tsx',
  'components/features/list-items/ItemListItem.tsx',
  'components/features/list-items/SceneListItem.tsx',
  'components/common/display/DetailField/DetailField.tsx',
  'components/common/display/EntityMetadata/EntityMetadata.tsx',
  'components/common/display/TagList/TagList.tsx',
  'components/common/display/CollapsibleCard/CollapsibleCard.tsx',
  'components/common/lists/GenericListItem/GenericListItem.tsx',
  'components/features/relations/RelationManager/GenericRelationDisplay.tsx',
];

describe('import boundaries', () => {
  it('keeps sync engine policy in the application composition root', () => {
    const engine = readFileSync(join(SOURCE_ROOT, 'services/sync/SyncEngineService.ts'), 'utf8');
    const composition = readFileSync(join(SOURCE_ROOT, 'services/sync/appSyncEngine.ts'), 'utf8');
    const realtime = readFileSync(
      join(SOURCE_ROOT, 'services/servers/ServerRealtimeService.ts'),
      'utf8',
    );

    // The implementation moved to the package engine in Phase 4; this shim keeps the injected
    // dependencies constructor and the legacy story-id surface the app and its tests call.
    expect(engine).toContain('public constructor(dependencies: SyncEngineDependencies)');
    expect(engine).toContain('extends ClientSyncEngine');
    expect(engine).toContain('public activateStory(');
    expect(engine).toContain('public deactivateStory(');
    expect(engine).not.toMatch(/static\s+(?:instance|getInstance)/);
    expect(engine).not.toMatch(/entityEventEmitter|authTokenManager|createAppSyncNotifier/);

    expect(composition).toContain('new SyncEngineService(createAppSyncEngineDependencies())');
    expect(composition).toContain('export const syncEngine = createAppSyncEngine()');
    expect(realtime).toContain('private readonly syncEngine: RealtimeSyncEngine');
    expect(realtime).not.toContain("from './sync/appSyncEngine'");

    const push = readFileSync(join(SOURCE_ROOT, 'services/sync/SyncPush.ts'), 'utf8');
    const transfer = readFileSync(join(SOURCE_ROOT, 'services/sync/StoryTransfer.ts'), 'utf8');
    expect(push).not.toMatch(/notificationStore|useNotificationStore/);
    expect(transfer).not.toMatch(/notificationStore|useNotificationStore/);
    expect(push).toContain('extends GenericSyncPush');
    expect(push).toContain('toGenericClientContext(context)');
    expect(transfer).toContain('notifier: SyncNotifier');
  });

  it('has no import cycles', () => {
    const state = new Map<string, 'visiting' | 'done'>();
    const cycles: string[] = [];

    const visit = (path: string, trail: string[]) => {
      if (state.get(path) === 'done') return;
      if (state.get(path) === 'visiting') {
        cycles.push([...trail.slice(trail.indexOf(path)), path].map(relativeOf).join(' -> '));
        return;
      }
      state.set(path, 'visiting');
      for (const target of graph.get(path) ?? []) visit(target, [...trail, path]);
      state.set(path, 'done');
    };

    for (const path of sourceFiles) visit(path, []);
    expect(cycles).toEqual([]);
  });

  it('keeps data fetching out of the drawing layer', () => {
    const offenders = sourceFiles
      .filter((path) => relativeOf(path).startsWith('components/'))
      .filter((path) =>
        (graph.get(path) ?? []).some((target) => /^(db|services)\//.test(relativeOf(target))),
      )
      .map(relativeOf)
      .sort();

    // `toEqual` and not `arrayContaining`: the list has to shrink, and a resolved item that
    // stays listed is an error too - otherwise settled debt becomes a forgotten permission.
    expect(offenders).toEqual([...COMPONENTS_THAT_STILL_FETCH].sort());
  });

  it('keeps presentation components away from the database and the services', () => {
    const seen = new Set<string>();
    const queue = PRESENTATIONAL_SEEDS.map((seed) => join(SOURCE_ROOT, seed));
    while (queue.length > 0) {
      const path = queue.pop()!;
      if (seen.has(path)) continue;
      seen.add(path);
      queue.push(...(graph.get(path) ?? []));
    }

    const reached = [...seen].map(relativeOf).sort();
    expect(reached.filter((path) => /^(db|services|state)\//.test(path))).toEqual([]);
  });

  it('never combines an entity subscription with an initial load in one screen effect', () => {
    const screens = sourceFiles.filter((path) => ENTITY_DETAIL_SCREEN.test(relativeOf(path)));
    const offenders = screens
      .filter((path) => {
        const source = readFileSync(path, 'utf8');
        // This deliberately checks the body of one `useEffect`, not merely a file containing both
        // words. A screen may load data and subscribe to events, but those lifecycles must be in
        // different effects (or use `useEntityInitialLoad` + `useEntityEventSubscriptions`).
        return effectBodies(source).some((body) =>
          // An initial loader starts a statement. Calls nested inside an event handler are the
          // intended refresh path and must remain allowed.
          /(?:^|\n)\s*(?:void\s+)?(?:fetch|load|reload|refresh)\w*\([^)]*\);[\s\S]{0,900}entityEventEmitter\.on/.test(
            body,
          ),
        );
      })
      .map(relativeOf)
      .sort();

    expect(offenders).toEqual([]);
  });

  it('uses the entity initial-load lifecycle in every protected refresh owner', () => {
    // A detail screen either runs the lifecycle itself or reads its record through `useDetailRecord`,
    // which runs it (checked among the shared owners below).
    const missingDetailLifecycle = sourceFiles
      .filter((path) => ENTITY_DETAIL_SCREEN.test(relativeOf(path)))
      .filter((path) => {
        const source = readFileSync(path, 'utf8');
        return !source.includes('useEntityInitialLoad(') && !source.includes('useDetailRecord(');
      })
      .map(relativeOf)
      .sort();

    // A shared hook runs the lifecycle itself, or reads through `useLoadedResource`, which does.
    const missingSharedLifecycle = SHARED_REFRESH_LIFECYCLE_OWNERS.filter((path) => {
      const source = readFileSync(join(SOURCE_ROOT, path), 'utf8');
      return !source.includes('useEntityInitialLoad(') && !source.includes('useLoadedResource(');
    }).sort();

    expect({ missingDetailLifecycle, missingSharedLifecycle }).toEqual({
      missingDetailLifecycle: [],
      missingSharedLifecycle: [],
    });
  });
});
