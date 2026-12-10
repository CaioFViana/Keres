import type { CreateStoryUpdate, DeleteStoryUpdate, UpdateStoryUpdate } from '@keres/shared';
import { eq } from 'drizzle-orm';
import type { AppDrizzleClient, AppDrizzleTransaction } from '@/src/db';
import {
  CLIENT_COMMON_PROTECTED_FIELDS,
  normalizeEntityColumns,
  omitProtectedFields,
} from '@/src/db/entityColumns';
import * as schema from '@/src/db/schema';
import type { ClientSyncEntityHandler } from './ClientSyncEntityHandler';

const PROTECTED_FIELDS: ReadonlySet<string> = new Set(CLIENT_COMMON_PROTECTED_FIELDS);

export class SuggestionClientSyncHandler implements ClientSyncEntityHandler {
  entityName = 'Suggestion';
  readonly protectedFields = CLIENT_COMMON_PROTECTED_FIELDS;
  private dbInstance: AppDrizzleClient | AppDrizzleTransaction | null = null;

  setDb(dbInstance: AppDrizzleClient | AppDrizzleTransaction): void {
    this.dbInstance = dbInstance;
  }

  private get db(): AppDrizzleClient | AppDrizzleTransaction {
    if (!this.dbInstance) {
      throw new Error('SuggestionClientSyncHandler: Drizzle client (db) is not set.');
    }
    return this.dbInstance;
  }

  async applyCreate(update: CreateStoryUpdate, storyId: string): Promise<void> {
    if (update.entity !== this.entityName || !update.id) return;

    const data = omitProtectedFields(PROTECTED_FIELDS, update.data);
    await this.db.insert(schema.suggestions).values({
      ...normalizeEntityColumns(schema.suggestions, PROTECTED_FIELDS, data),
      id: update.id,
      storyId,
      type: data.type,
      value: data.value,
      createdAt: new Date(data.createdAt ?? Date.now()),
      updatedAt: new Date(data.updatedAt ?? Date.now()),
      deletedAt: data.deletedAt ? new Date(data.deletedAt) : null,
      version: data.version ?? 1,
      isDeleted: data.isDeleted ?? false,
    });
  }

  async applyUpdate(update: UpdateStoryUpdate): Promise<void> {
    if (update.entity !== this.entityName || !update.id) return;

    const columns = normalizeEntityColumns(
      schema.suggestions,
      PROTECTED_FIELDS,
      omitProtectedFields(PROTECTED_FIELDS, update.changes),
    );
    if (Object.keys(columns).length === 0) return;

    await this.db
      .update(schema.suggestions)
      .set({ ...columns, updatedAt: new Date() })
      .where(eq(schema.suggestions.id, update.id));
  }

  async applyDelete(update: DeleteStoryUpdate): Promise<void> {
    if (update.entity !== this.entityName || !update.id) return;

    await this.db
      .update(schema.suggestions)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(schema.suggestions.id, update.id));
  }

  async getById(id: string): Promise<unknown> {
    return this.db.query.suggestions.findFirst({
      where: eq(schema.suggestions.id, id),
    });
  }
}
