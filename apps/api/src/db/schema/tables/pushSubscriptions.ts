import { ulid } from 'ulid';
import { dbEnum, index, table, text, timestampNow, uniqueIndex } from '@/db/schema/columns';
import { users } from './users';

/** How a wake reaches a device: a browser Web Push subscription, or a UnifiedPush distributor endpoint. */
export const pushSubscriptionKindEnum = dbEnum('push_subscription_kind', [
  'web-vapid',
  'unifiedpush',
]);

/**
 * One device's registration for server wakes (see `docs/structure/notifications.md`, ADR-03):
 * the row is the only trace a device leaves — the server keeps no per-device delivery record and
 * no notification queue. `endpoint` is globally unique (a push endpoint belongs to one device);
 * re-registering updates the owner and keys in place. Deleting the account cascades.
 */
export const pushSubscriptions = table(
  'push_subscriptions',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => ulid()),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    kind: pushSubscriptionKindEnum('kind').notNull(),
    /** Web Push encryption keys (base64url); null for UnifiedPush registrations. */
    p256dh: text('p256dh'),
    auth: text('auth'),
    createdAt: timestampNow('created_at'),
    lastSeenAt: timestampNow('last_seen_at'),
  },
  (table) => [
    uniqueIndex('push_subscriptions_endpoint_idx').on(table.endpoint),
    index('push_subscriptions_user_idx').on(table.userId),
  ],
);
