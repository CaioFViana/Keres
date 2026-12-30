/**
 * The envelope every synced row carries around its own fields - identity, story scope,
 * stamps, version, tombstone - and therefore the keys a create payload never sends: the
 * server sets them. `SomeRowSchema.omit(ROW_ENVELOPE_OMIT)` is the create-data schema;
 * the Partial variant is its `.partial()`.
 */
export const ROW_ENVELOPE_OMIT = {
  id: true,
  storyId: true,
  createdAt: true,
  updatedAt: true,
  version: true,
  isDeleted: true,
  deletedAt: true,
} as const;
