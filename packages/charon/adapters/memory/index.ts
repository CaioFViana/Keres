/**
 * The in-memory adapter family: reference implementations of the server operation log, the
 * entity store and the client database over plain maps. Zero dependencies — a toy host, an
 * example or a test can run the whole engine without a database.
 */
export {
  MemoryServerOperationLog,
  createMemoryServerOperationLog,
  type MemoryServerOperationLogOptions,
} from './memoryServerOperationLog';
export {
  MemoryEntityStore,
  createMemoryEntityStore,
  type MemoryEntityStoreOptions,
} from './memoryEntityStore';
export {
  MemoryClientDatabase,
  createMemoryClientDatabase,
  type MemoryClientDatabaseOptions,
  type MemoryScopeRecord,
} from './memoryClientDatabase';
