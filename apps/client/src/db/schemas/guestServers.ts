import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';

/**
 * A server the person only visits: no account, no session, nothing of theirs ever sent to it. Saved by
 * address in Server management so its public site and News can be reopened from the Showcase and News
 * lists without pasting the link again. Kept apart from `servers`, which is the signed-in sync identity
 * of a server (an account id and a user name the visit never has) and must not gain rows that cannot sync.
 */
export const guestServers = sqliteTable('guest_servers', {
  id: text('id').primaryKey(),
  /** The server's address in canonical form (`normalizeServerUrl`), as every other lookup compares it. */
  url: text('url').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
});
export type GuestServerInsert = InferInsertModel<typeof guestServers>;
export type GuestServerSelect = InferSelectModel<typeof guestServers>;
