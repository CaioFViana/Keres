/**
 * @jest-environment node
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * The client's layers, checked rather than agreed.
 *
 * The direction is only one: `db` → `services` → `hooks`/`state` → `screens`/`components`. Every rule
 * here already passes today - their value is not to point at debt, it is that the first violation fails a
 * test instead of becoming the normal way of doing things. The `importBoundaries` test takes care of the other
 * half: cycles and data fetching inside the drawing layer.
 */

const SOURCE_ROOT = resolve(__dirname, '../../src');

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

const sourceFiles = listSourceFiles(SOURCE_ROOT);
const relativeOf = (path: string) => relative(SOURCE_ROOT, path).replace(/\\/g, '/');

/** Every imported specifier, be it a type or a value: what matters here is the direction. */
const IMPORT = /(?:from|import)\s+['"]([^'"]+)['"]/g;
const importsOf = (path: string) =>
  Array.from(readFileSync(path, 'utf8').matchAll(IMPORT), (match) => match[1]);

/** The path, inside `src`, a specifier points to - or `null` when it leaves the app. */
function areaOf(specifier: string, origin: string): string | null {
  if (specifier.startsWith('@/src/')) return specifier.slice('@/src/'.length);
  if (!specifier.startsWith('.')) return null;
  const resolved = resolve(join(SOURCE_ROOT, relativeOf(origin), '..'), specifier);
  const inside = relative(SOURCE_ROOT, resolved).replace(/\\/g, '/');
  return inside.startsWith('..') ? null : inside;
}

function filesUnder(area: string) {
  return sourceFiles.filter((path) => relativeOf(path).startsWith(`${area}/`));
}

function offendingImports(files: string[], forbidden: RegExp): string[] {
  return files
    .flatMap((path) =>
      importsOf(path)
        .map((specifier) => areaOf(specifier, path))
        .filter((target): target is string => target !== null && forbidden.test(target))
        .map((target) => `${relativeOf(path)} -> ${target}`),
    )
    .sort();
}

describe('client layers', () => {
  /**
   * A service that imports a screen ties business rules to a layout: from then on there is no way
   * to test the rule without mounting a component, nor to reuse it on another screen.
   */
  it('keeps services and database unaware that a UI exists', () => {
    expect(
      offendingImports(
        [...filesUnder('services'), ...filesUnder('db')],
        /^(components|screens|navigation)\//,
      ),
    ).toEqual([]);
  });

  /** The store holds state, it does not draw: whoever draws subscribes to the store, never the other way round. */
  it('keeps the stores unaware that a UI exists', () => {
    expect(offendingImports(filesUnder('state'), /^(components|screens|navigation)\//)).toEqual([]);
  });

  /**
   * A screen importing a screen is the shortest path to a cycle and to a duplicated
   * `ParamList`. What two screens share becomes a component, a hook or a service.
   */
  it('does not let one screen import another', () => {
    const offenders = filesUnder('screens')
      .flatMap((path) => {
        const home = relativeOf(path).split('/').slice(0, 2).join('/');
        return importsOf(path)
          .map((specifier) => areaOf(specifier, path))
          .filter(
            (target): target is string =>
              target !== null && target.startsWith('screens/') && !target.startsWith(`${home}/`),
          )
          .map((target) => `${relativeOf(path)} -> ${target}`);
      })
      .sort();

    expect(offenders).toEqual([]);
  });
});

describe('scene form responsibilities', () => {
  it('keeps store initialization and persistence coordination outside the screen', () => {
    const screen = readFileSync(
      resolve(SOURCE_ROOT, 'screens/narrative-elements/scenes/SceneFormScreen.tsx'),
      'utf8',
    );

    expect(screen).toContain('useSceneFormResources');
    expect(screen).toContain('useSceneFormState');
    expect(screen).toContain('useSceneFormActions');
    expect(screen).toContain('useSceneFormAssociations');
    expect(screen).not.toMatch(/state\/(chapter|character|item|location)Store/);
    expect(screen).not.toMatch(/createSceneService|setDbAndStoryId|initializeService/);
    expect(screen).not.toMatch(
      /saveSceneWithRelations|createAttributeValueService|AppAlert|entityEventEmitter/,
    );
    expect(screen).not.toMatch(/useEntityEffects|useEntityRelations|useSceneCharacterPresence/);
  });
});

describe('character form responsibilities', () => {
  it('keeps service setup and persistence coordination outside the screen', () => {
    const screen = readFileSync(
      resolve(SOURCE_ROOT, 'screens/characters/CharacterFormScreen.tsx'),
      'utf8',
    );
    const state = readFileSync(
      resolve(SOURCE_ROOT, 'screens/characters/useCharacterFormState.ts'),
      'utf8',
    );
    const actions = readFileSync(
      resolve(SOURCE_ROOT, 'screens/characters/useCharacterFormActions.ts'),
      'utf8',
    );
    const associations = readFileSync(
      resolve(SOURCE_ROOT, 'screens/characters/useCharacterFormAssociations.ts'),
      'utf8',
    );

    expect(screen).toContain('useCharacterFormResources');
    expect(screen).toContain('useCharacterFormState');
    expect(screen).toContain('useCharacterFormActions');
    expect(screen).toContain('useCharacterFormAssociations');
    expect(screen).not.toMatch(/createCharacterService|createCharacterRelationService/);
    expect(screen).not.toMatch(
      /saveEntityWithSecondaryData|createAttributeValueService|AppAlert|entityEventEmitter/,
    );
    expect(screen).not.toMatch(
      /useEntityRelations|useStoryStats|useConfirmDelete|useAsyncOperation/,
    );
    expect(state).toContain('initialCharacterId');
    expect(state).toContain('retainPersistedCharacterId');
    expect(state).not.toMatch(/getById\(currentCharacterId/);
    expect(actions).toContain('useEntityFormActions');
    expect(actions).toContain('retainPersistedCharacterId');
    expect(actions).not.toMatch(/saveEntityWithSecondaryData|AppAlert|createAttributeValueService/);
    expect(associations).toContain('preserveDraftOnEntityCreation: true');
  });
});

describe('location form responsibilities', () => {
  it('keeps service setup and persistence coordination outside the screen', () => {
    const screen = readFileSync(
      resolve(SOURCE_ROOT, 'screens/locations/LocationFormScreen.tsx'),
      'utf8',
    );
    const state = readFileSync(
      resolve(SOURCE_ROOT, 'screens/locations/useLocationFormState.ts'),
      'utf8',
    );
    const actions = readFileSync(
      resolve(SOURCE_ROOT, 'screens/locations/useLocationFormActions.ts'),
      'utf8',
    );
    const associations = readFileSync(
      resolve(SOURCE_ROOT, 'screens/locations/useLocationFormAssociations.ts'),
      'utf8',
    );

    expect(screen).toContain('useLocationFormResources');
    expect(screen).toContain('useLocationFormState');
    expect(screen).toContain('useLocationFormActions');
    expect(screen).toContain('useLocationFormAssociations');
    expect(screen).not.toMatch(/createLocationService|createLocationRelationService/);
    expect(screen).not.toMatch(
      /saveEntityWithSecondaryData|createAttributeValueService|AppAlert|entityEventEmitter/,
    );
    expect(screen).not.toMatch(/useEntityRelations|useConfirmDelete|useAsyncOperation/);
    expect(state).toContain('initialLocationId');
    expect(state).toContain('retainPersistedLocationId');
    expect(state).not.toMatch(/getById\(currentLocationId/);
    // The save/delete flow lives once in the shared hook; the entity's hook only configures it.
    expect(actions).toContain('useEntityFormActions');
    expect(actions).toContain('retainPersistedLocationId');
    expect(actions).not.toMatch(/saveEntityWithSecondaryData|AppAlert|createAttributeValueService/);
    expect(associations).toContain('preserveDraftOnEntityCreation: true');
  });
});

describe('extracted multi-step form responsibilities', () => {
  const forms = [
    {
      label: 'WorldRule',
      dir: 'screens/world-rules',
      screen: 'WorldRuleFormScreen.tsx',
      prefix: 'WorldRule',
      idName: 'WorldRuleId',
      createService: 'createWorldRuleService',
    },
    {
      label: 'Item',
      dir: 'screens/items',
      screen: 'ItemFormScreen.tsx',
      prefix: 'Item',
      idName: 'ItemId',
      createService: 'createItemService',
    },
    {
      label: 'Note',
      dir: 'screens/notes',
      screen: 'NoteFormScreen.tsx',
      prefix: 'Note',
      idName: 'NoteId',
      createService: 'createNoteService',
    },
    {
      label: 'Chapter',
      dir: 'screens/narrative-elements/chapters',
      screen: 'ChapterFormScreen.tsx',
      prefix: 'Chapter',
      idName: 'ChapterId',
      createService: 'createChapterService',
    },
    {
      label: 'Choice',
      dir: 'screens/narrative-elements/choices',
      screen: 'ChoiceFormScreen.tsx',
      prefix: 'Choice',
      idName: 'ChoiceId',
      createService: 'createChoiceService',
    },
    {
      label: 'ItemJourney',
      dir: 'screens/item-journeys',
      screen: 'ItemJourneyFormScreen.tsx',
      prefix: 'ItemJourney',
      idName: 'ItemJourneyId',
      createService: 'createItemJourneyService',
    },
  ] as const;

  // Forms whose save/delete flow is configured on the shared useEntityFormActions hook.
  const sharedActionForms = ['WorldRule', 'Item', 'Chapter', 'Choice', 'ItemJourney', 'Note'];

  it.each(forms)(
    '$label keeps service setup and persistence coordination outside the screen',
    ({ label, dir, screen, prefix, idName, createService }) => {
      const screenSource = readFileSync(resolve(SOURCE_ROOT, dir, screen), 'utf8');
      const state = readFileSync(resolve(SOURCE_ROOT, dir, `use${prefix}FormState.ts`), 'utf8');
      const actions = readFileSync(resolve(SOURCE_ROOT, dir, `use${prefix}FormActions.ts`), 'utf8');
      const associations = readFileSync(
        resolve(SOURCE_ROOT, dir, `use${prefix}FormAssociations.ts`),
        'utf8',
      );

      expect(screenSource).toContain(`use${prefix}FormResources`);
      expect(screenSource).toContain(`use${prefix}FormState`);
      expect(screenSource).toContain(`use${prefix}FormActions`);
      expect(screenSource).toContain(`use${prefix}FormAssociations`);
      expect(screenSource).not.toMatch(new RegExp(createService));
      expect(screenSource).not.toMatch(
        /saveEntityWithSecondaryData|createAttributeValueService|AppAlert|entityEventEmitter/,
      );
      expect(screenSource).not.toMatch(/useEntityRelations|useConfirmDelete|useAsyncOperation/);
      expect(state).toContain(`initial${idName}`);
      expect(state).toContain(`retainPersisted${idName}`);
      expect(state).not.toMatch(new RegExp(`getById\\(current${idName}`));
      if (sharedActionForms.includes(label)) {
        // The save/delete flow lives once in the shared hook; the entity's hook only configures it.
        expect(actions).toContain('useEntityFormActions');
        expect(actions).not.toMatch(
          /saveEntityWithSecondaryData|AppAlert|createAttributeValueService/,
        );
      } else {
        expect(actions).toContain('saveEntityWithSecondaryData');
      }
      expect(actions).toContain(`retainPersisted${idName}`);
      expect(associations).toContain('preserveDraftOnEntityCreation: true');
    },
  );
});

describe('extracted simple form responsibilities', () => {
  const forms = [
    {
      label: 'Story',
      dir: 'screens/enter-stack/story-entry',
      screen: 'StoryFormScreen.tsx',
      prefix: 'Story',
      idParam: 'initialStoryId',
      createService: 'createStoryService',
    },
    {
      label: 'Pack',
      dir: 'screens/packs',
      screen: 'PackFormScreen.tsx',
      prefix: 'Pack',
      idParam: 'initialPackId',
      createService: 'createPackService',
    },
    {
      label: 'Friendship',
      dir: 'screens/enter-stack/social',
      screen: 'FriendshipFormScreen.tsx',
      prefix: 'Friendship',
      idParam: null,
      createService: 'createFriendshipService',
    },
    {
      label: 'StorySchemaField',
      dir: 'screens/story-schema',
      screen: 'StorySchemaFieldFormScreen.tsx',
      prefix: 'StorySchemaField',
      idParam: 'initialFieldId',
      createService: 'createStorySchemaFieldService',
    },
    {
      label: 'Plot',
      dir: 'screens/plots',
      screen: 'PlotFormScreen.tsx',
      prefix: 'Plot',
      idParam: 'plotId',
      createService: 'createPlotService',
    },
    {
      label: 'Tag',
      dir: 'screens/tags',
      screen: 'TagFormScreen.tsx',
      prefix: 'Tag',
      idParam: 'tagId',
      createService: 'createTagService',
    },
    {
      label: 'Stat',
      dir: 'screens/stats',
      screen: 'StatFormScreen.tsx',
      prefix: 'Stat',
      idParam: 'statId',
      createService: 'createStatService',
    },
    {
      label: 'Route',
      dir: 'screens/routes',
      screen: 'RouteFormScreen.tsx',
      prefix: 'Route',
      idParam: 'routeId',
      createService: 'createRouteService',
    },
  ] as const;

  it.each(forms)(
    '$label keeps service setup and persistence coordination outside the screen',
    ({ dir, screen, prefix, idParam, createService }) => {
      const screenSource = readFileSync(resolve(SOURCE_ROOT, dir, screen), 'utf8');
      const state = readFileSync(resolve(SOURCE_ROOT, dir, `use${prefix}FormState.ts`), 'utf8');
      const actions = readFileSync(resolve(SOURCE_ROOT, dir, `use${prefix}FormActions.ts`), 'utf8');

      expect(screenSource).toContain(`use${prefix}FormResources`);
      expect(screenSource).toContain(`use${prefix}FormState`);
      expect(screenSource).toContain(`use${prefix}FormActions`);
      expect(screenSource).not.toMatch(new RegExp(createService));
      expect(screenSource).not.toMatch(
        /AppAlert|entityEventEmitter|useConfirmDelete|useAsyncOperation/,
      );
      if (idParam) {
        expect(state).toContain(idParam);
      }
      expect(actions.length).toBeGreaterThan(0);
    },
  );
});

describe('story map screen responsibilities', () => {
  it('keeps graph data loading outside the screen', () => {
    const screen = readFileSync(
      resolve(SOURCE_ROOT, 'screens/narrative-elements/choices/ChoiceViewScreen.tsx'),
      'utf8',
    );

    expect(screen).toContain('useChoiceGraphData');
    expect(screen).not.toMatch(/useDrizzle/);
    expect(screen).not.toMatch(
      /createSceneService|createChoiceService|createChapterService|createChoiceCheckGroupService|createChoiceCheckService|createEffectService|createItemService|createPlotService|createPlotSceneService/,
    );
  });
});

describe('server detail screen responsibilities', () => {
  it('keeps service setup outside the screen', () => {
    const screen = readFileSync(
      resolve(SOURCE_ROOT, 'screens/enter-stack/servers/ServerDetailScreen.tsx'),
      'utf8',
    );

    expect(screen).toContain('useServerService');
    expect(screen).not.toMatch(/useDrizzle/);
    expect(screen).not.toMatch(/createServerService/);
  });
});

/**
 * A per-file size ceiling.
 *
 * It is not aesthetics: past some six hundred lines, nobody reads the whole file before
 * editing any more, and that is when the same rule starts existing in two places. The list below is
 * today's debt and can only shrink - `toEqual` refuses both a new file blowing the ceiling
 * and a name that stays listed after having been broken up.
 *
 * The ceiling covers the client sources and, since the sync engine moved into `packages/charon`,
 * the Charon packages and the repository scripts too - the same non-test files `code:lines`
 * reports on.
 */
const LINE_LIMIT = 600;
const FILES_OVER_THE_LIMIT: string[] = [];

const REPO_ROOT = resolve(__dirname, '../../../..');

/**
 * The ceiling counter is the repository scripts' own (`scripts/lib/codeLines.ts`) - the same
 * reading `code:lines` reports, so the two can never drift. Loaded by a path resolved from
 * this file because the import-style rule bans `../` specifiers outright.
 */
const codeLineCount: (content: string) => number = require(
  resolve(REPO_ROOT, 'scripts/lib/codeLines.ts'),
).countLines;

/** The roots the ceiling covers, as repo-relative prefixes: client sources, Charon, repo scripts. */
const SIZED_ROOTS: { from: string; prefix: string }[] = [
  { from: SOURCE_ROOT, prefix: 'apps/client/src' },
  { from: join(REPO_ROOT, 'packages/charon'), prefix: 'packages/charon' },
  {
    from: join(REPO_ROOT, 'packages/charon-drizzle-mysql'),
    prefix: 'packages/charon-drizzle-mysql',
  },
  {
    from: join(REPO_ROOT, 'packages/charon-drizzle-postgres'),
    prefix: 'packages/charon-drizzle-postgres',
  },
  {
    from: join(REPO_ROOT, 'packages/charon-drizzle-sqlite'),
    prefix: 'packages/charon-drizzle-sqlite',
  },
  { from: join(REPO_ROOT, 'scripts'), prefix: 'scripts' },
];

/** Non-test sources under one sized root, skipping dependencies and build output (`dist`, `dist-*`). */
function collectSizedFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      if (
        ['node_modules', 'test', 'tests', '__tests__'].includes(entry) ||
        entry === 'dist' ||
        entry.startsWith('dist-')
      ) {
        return [];
      }
      return collectSizedFiles(path);
    }
    return /\.tsx?$/.test(entry) && !entry.endsWith('.d.ts') && !/\.(test|spec)\.tsx?$/.test(entry)
      ? [path]
      : [];
  });
}

const sizedFiles = SIZED_ROOTS.flatMap(({ from, prefix }) =>
  collectSizedFiles(from).map((path) => ({
    path,
    repoPath: `${prefix}/${relative(from, path).replace(/\\/g, '/')}`,
  })),
);

describe('file size', () => {
  it('disregards comments and blank lines when measuring source files', () => {
    expect(
      codeLineCount(
        ['', '// Documentation.', '/* More documentation.', ' */', '', 'const item = 1;'].join(
          '\n',
        ),
      ),
    ).toBe(1);
  });

  it('does not let a new file be born above the ceiling', () => {
    const oversized = sizedFiles
      .filter(({ path }) => codeLineCount(readFileSync(path, 'utf8')) > LINE_LIMIT)
      .map(({ repoPath }) => repoPath)
      .sort();

    expect(oversized).toEqual([...FILES_OVER_THE_LIMIT].sort());
  });
});

describe('folder names', () => {
  /**
   * Folders are kebab-case (AGENTS.md) - one rule for every workspace, enforced here because
   * this test already walks the repository tree for the size ceiling. Tooling conventions are
   * exempt by name: hidden directories (`.tools`, `.expo`, ...) and the test runners'
   * `__snapshots__`/`__tests__`. Dependency and build output is not descended into at all:
   * its names are the tool's, not ours.
   */
  it('keeps every folder name kebab-case', () => {
    const skipped = (name: string) =>
      name === 'node_modules' ||
      name === 'build' ||
      name === 'out' ||
      name === 'dist' ||
      name.startsWith('dist-') ||
      name.startsWith('coverage');
    const exempt = (name: string) =>
      name.startsWith('.') || name === '__snapshots__' || name === '__tests__';
    const kebabCase = /^[a-z0-9]+(-[a-z0-9]+)*$/;

    const offenders: string[] = [];
    const visit = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isDirectory() || skipped(entry.name)) continue;
        const path = join(directory, entry.name);
        const repoPath = relative(REPO_ROOT, path).replace(/\\/g, '/');
        // The folder-per-component layout exception (`docs/structure/file_structure.md`):
        // folders under `components/` carry their component's PascalCase name.
        if (repoPath === 'apps/client/src/components') continue;
        if (!exempt(entry.name) && !kebabCase.test(entry.name)) {
          offenders.push(repoPath);
        }
        visit(path);
      }
    };
    // Source trees only: runtime data (media storage, uploads) names its folders by content,
    // not by convention. Apps keep sources under src/test/scripts; Charon splits client/server
    // at its package root; shared keeps sources at its root.
    const roots: string[] = [join(REPO_ROOT, 'scripts'), join(REPO_ROOT, 'packages/shared')];
    for (const app of readdirSync(join(REPO_ROOT, 'apps'), { withFileTypes: true })) {
      if (!app.isDirectory()) continue;
      for (const sub of ['src', 'test', 'tests', 'scripts']) {
        const root = join(REPO_ROOT, 'apps', app.name, sub);
        if (existsSync(root)) roots.push(root);
      }
    }
    for (const sub of ['client', 'server', 'test']) {
      roots.push(join(REPO_ROOT, 'packages/charon', sub));
    }
    for (const root of roots) visit(root);

    expect(offenders.sort()).toEqual([]);
  });
});

describe('shared entity form actions', () => {
  it('owns the save flow every entity form configures: secondary data, attributes, event, feedback', () => {
    const shared = readFileSync(
      resolve(SOURCE_ROOT, 'hooks/forms/useEntityFormActions.ts'),
      'utf8',
    );

    expect(shared).toContain('saveEntityWithSecondaryData');
    expect(shared).toContain('createAttributeValueService');
    expect(shared).toContain('entityEventEmitter.emit(config.changeEvent');
    expect(shared).toContain('useConfirmDelete');
  });
});
