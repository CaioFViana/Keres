/**
 * The scoped coverage floors' shapes: which report each scope is measured from and which file
 * prefixes it covers. `coverage-check.ts` enforces the floors per project and
 * `coverage-update.ts` raises them; both read this one definition, so a scope added or moved
 * in one place cannot silently diverge in the other (the floor would be raised against a
 * different set of files than the one being checked).
 */
export interface ScopedCoverage {
  reports: [string, string][];
  prefixes: string[];
}

const clientReports: [string, string][] = [['apps/client', 'coverage']];
const apiReports: [string, string][] = [['apps/api', 'coverage']];

/** Every scoped floor, by its threshold name in `scripts/coverage-thresholds.json`. */
export const SCOPED_COVERAGE: Record<string, ScopedCoverage> = {
  clientSyncCore: {
    reports: clientReports,
    prefixes: [
      'src/services/sync/',
      'src/services/sync/SyncEngineService.ts',
      'src/services/sync/SyncConflictService.ts',
      'src/services/sync/ConflictSummaryService.ts',
    ],
  },
  clientSyncHandlers: {
    reports: clientReports,
    prefixes: ['src/services/entity-sync-handlers/'],
  },
  clientStoryServices: {
    reports: clientReports,
    prefixes: ['src/services/storymanagement/'],
  },
  apiSyncCore: {
    reports: apiReports,
    prefixes: ['src/services/sync/SyncService.ts'],
  },
  apiSyncHandlers: {
    reports: apiReports,
    prefixes: ['src/services/entity-sync-handlers/'],
  },
  apiExportImport: {
    reports: apiReports,
    prefixes: ['src/services/stories/StoryExportImportService.ts'],
  },
};

/** The scopes `coverage-check.ts` enforces for a project, in report order. */
export const COVERAGE_SCOPES_BY_PROJECT: Record<string, string[]> = {
  client: ['clientSyncCore', 'clientSyncHandlers', 'clientStoryServices'],
  api: ['apiSyncCore', 'apiSyncHandlers', 'apiExportImport'],
};
