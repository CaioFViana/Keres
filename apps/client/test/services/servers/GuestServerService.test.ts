/**
 * @jest-environment node
 */
import * as schema from '@/src/db/schema';
import {
  createGuestServerService,
  GuestServerUrlAlreadySavedError,
  ServerUrlNotSecureError,
} from '@/src/services/servers/GuestServerService';
import { defaultServerUrl } from '@/src/utils/auth/defaultServer';
import { entityBase } from '@/test/helpers/storyTestData';
import { createTestDatabase, listTables, type TestDatabase } from '@/test/helpers/testDb';

let database: TestDatabase;

beforeEach(async () => {
  database = await createTestDatabase();
});

afterEach(() => database.close());

it('the migration creates the guest_servers table', () => {
  expect(listTables(database.raw)).toContain('guest_servers');
});

it('saves a visited server by its canonical address and lists it in the order saved', async () => {
  const service = createGuestServerService(database.db);

  const first = await service.createGuestServer('https://Beta.example/');
  const second = await service.createGuestServer('https://alpha.example:443');

  expect(first.url).toBe('https://beta.example');
  expect(second.url).toBe('https://alpha.example');
  expect((await service.getAllGuestServers()).map(({ url }) => url)).toEqual([
    'https://beta.example',
    'https://alpha.example',
  ]);
  expect(await service.getGuestServerByUrl('https://BETA.example/')).toMatchObject({
    id: first.id,
  });
});

it('refuses the same address twice, however it is typed', async () => {
  const service = createGuestServerService(database.db);
  await service.createGuestServer('https://keres.example');

  await expect(service.createGuestServer('https://Keres.example/')).rejects.toBeInstanceOf(
    GuestServerUrlAlreadySavedError,
  );
});

it('refuses an address that is already one of the own servers', async () => {
  await database.db.insert(schema.servers).values({
    id: 'own-server',
    idUser: 'local-user',
    userName: 'Caio',
    name: 'Principal',
    url: 'https://principal.example',
    ...entityBase,
  });
  const service = createGuestServerService(database.db);

  await expect(service.createGuestServer('https://principal.example')).rejects.toBeInstanceOf(
    GuestServerUrlAlreadySavedError,
  );
  expect(await service.getAllGuestServers()).toEqual([]);
});

it('refuses the official server address, which is always there as a guest already', async () => {
  const service = createGuestServerService(database.db);

  await expect(service.createGuestServer(defaultServerUrl())).rejects.toBeInstanceOf(
    GuestServerUrlAlreadySavedError,
  );
  expect(await service.getAllGuestServers()).toEqual([]);
});

it('refuses plain http to the internet, and allows it on this device', async () => {
  const service = createGuestServerService(database.db);

  await expect(service.createGuestServer('http://keres.example')).rejects.toBeInstanceOf(
    ServerUrlNotSecureError,
  );
  const local = await service.createGuestServer('http://localhost:3187');
  expect(local.url).toBe('http://localhost:3187');
});

it('removing a visit frees its address to be saved again', async () => {
  const service = createGuestServerService(database.db);
  const created = await service.createGuestServer('https://free.example');

  await service.deleteGuestServer(created.id);
  expect(await service.getAllGuestServers()).toEqual([]);

  const recreated = await service.createGuestServer('https://free.example');
  expect(recreated.id).not.toBe(created.id);
});
