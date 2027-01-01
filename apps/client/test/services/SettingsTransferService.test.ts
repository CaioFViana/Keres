/**
 * @jest-environment node
 */
import * as schema from '@/src/db/schema';
import { getClientSettings } from '@/src/services/account/ClientSettingsService';
import {
  applySettingsImport,
  buildSettingsExport,
  parseSettingsExport,
  SettingsExportParseError,
  type SettingsExportFile,
} from '@/src/services/account/SettingsTransferService';
import { createGuestServerService } from '@/src/services/servers/GuestServerService';
import { createServerService } from '@/src/services/servers/ServerService';
import { createTestDatabase, type TestDatabase } from '@/test/helpers/testDb';

const NOW = new Date('2026-08-14T12:00:00.000Z');
const base = { createdAt: NOW, updatedAt: NOW, version: 1, isDeleted: false };

let database: TestDatabase;

async function seedSettings(id: string, overrides: Partial<schema.ClientSettingsInsert> = {}) {
  await database.db.insert(schema.clientSettings).values({
    id,
    localUsername: 'caio',
    language: 'pt',
    darkMode: true,
    use24HourTime: false,
    dateDisplayFormat: 'dmy',
    showContextualHelp: true,
    suggestLiteraryDevices: true,
    exportFormat: 'svg',
    warnPaymentDue: true,
    allowCommunityServers: true,
    showTutorials: true,
    seenTutorials: '{"appearance":true}',
    notificationSettings: '{"daily":true}',
    ...base,
    ...overrides,
  });
}

async function seedStory(id: string) {
  await database.db.insert(schema.stories).values({
    id,
    userId: 'local-user',
    title: 'A Queda',
    type: 'linear',
    ...base,
  });
}

beforeEach(async () => {
  database = await createTestDatabase();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  database.close();
  jest.restoreAllMocks();
});

describe('buildSettingsExport', () => {
  it('exports the option values, the registered servers and the guest visits — and no session material', async () => {
    await seedSettings('user-1');
    const servers = createServerService(database.db);
    await servers.createServer({
      idUser: 'account-1',
      userName: 'caio',
      tag: '@caio',
      name: 'Mine',
      url: 'https://one.example.com',
    });
    // A tombstoned server is not carried over.
    await database.db.insert(schema.servers).values({
      id: 'gone',
      idUser: 'account-9',
      userName: 'caio',
      name: 'Gone',
      url: 'https://gone.example.com',
      ...base,
      isDeleted: true,
      deletedAt: NOW,
    });
    await createGuestServerService(database.db).createGuestServer('https://guest.example.com');

    const file = await buildSettingsExport(database.db);

    expect(file.kind).toBe('keres-settings');
    expect(file.settings).toMatchObject({
      localUsername: 'caio',
      language: 'pt',
      darkMode: true,
      dateDisplayFormat: 'dmy',
      seenTutorials: '{"appearance":true}',
    });
    expect(file.servers).toEqual([
      {
        idUser: 'account-1',
        userName: 'caio',
        tag: '@caio',
        name: 'Mine',
        url: 'https://one.example.com',
      },
    ]);
    expect(file.guestServers).toEqual([{ url: 'https://guest.example.com' }]);
    expect(JSON.stringify(file)).not.toMatch(/token|jwt|password/i);
  });
});

describe('parseSettingsExport', () => {
  const validFile = (): SettingsExportFile => ({
    kind: 'keres-settings',
    version: 1,
    exportedAt: NOW.toISOString(),
    settings: {
      localUsername: 'caio',
      language: 'en',
      darkMode: false,
      use24HourTime: true,
      dateDisplayFormat: 'iso',
      showContextualHelp: false,
      suggestLiteraryDevices: false,
      exportFormat: 'png',
      warnPaymentDue: false,
      allowCommunityServers: false,
      showTutorials: false,
      seenTutorials: '{}',
      notificationSettings: '{}',
    },
    servers: [],
    guestServers: [],
  });

  it('refuses anything that is not a well-formed settings file, whole', () => {
    const cases: [string, string][] = [
      ['not json', ''],
      ['wrong kind', JSON.stringify({ ...validFile(), kind: 'keres-story' })],
      ['future version', JSON.stringify({ ...validFile(), version: 2 })],
      [
        'boolean as string',
        JSON.stringify({
          ...validFile(),
          settings: { ...validFile().settings, darkMode: 'yes' },
        }),
      ],
      [
        'unknown date format',
        JSON.stringify({
          ...validFile(),
          settings: { ...validFile().settings, dateDisplayFormat: 'weekly' },
        }),
      ],
      [
        'corrupt tutorials JSON',
        JSON.stringify({
          ...validFile(),
          settings: { ...validFile().settings, seenTutorials: '{oops' },
        }),
      ],
      [
        'insecure server address',
        JSON.stringify({
          ...validFile(),
          servers: [
            {
              idUser: 'u',
              userName: 'caio',
              tag: null,
              name: 'Bad',
              url: 'http://public.example.com',
            },
          ],
        }),
      ],
    ];

    for (const [name, text] of cases) {
      expect(() => parseSettingsExport(text)).toThrow(SettingsExportParseError);
      expect(name).toBeTruthy();
    }
  });

  it('strips anything a server entry carries beyond the registration fields', () => {
    const parsed = parseSettingsExport(
      JSON.stringify({
        ...validFile(),
        servers: [
          {
            idUser: 'u1',
            userName: 'caio',
            tag: null,
            name: 'Mine',
            url: 'https://one.example.com',
            jwtToken: 'must-not-survive',
          },
        ],
      }),
    );

    expect(parsed.servers).toEqual([
      { idUser: 'u1', userName: 'caio', tag: null, name: 'Mine', url: 'https://one.example.com' },
    ]);
    expect(JSON.stringify(parsed)).not.toContain('must-not-survive');
  });
});

describe('applySettingsImport', () => {
  it('overwrites the options on this device\u2019s own row and registers the missing servers and visits', async () => {
    await seedSettings('user-1', { language: 'pt', darkMode: true });
    await seedStory('story-keep');
    const file: SettingsExportFile = {
      kind: 'keres-settings',
      version: 1,
      exportedAt: NOW.toISOString(),
      settings: {
        localUsername: 'caio',
        language: 'en',
        darkMode: false,
        use24HourTime: true,
        dateDisplayFormat: 'iso',
        showContextualHelp: false,
        suggestLiteraryDevices: false,
        exportFormat: 'png',
        warnPaymentDue: false,
        allowCommunityServers: false,
        showTutorials: false,
        seenTutorials: '{}',
        notificationSettings: '{}',
      },
      servers: [
        {
          idUser: 'account-1',
          userName: 'caio',
          tag: '@caio',
          name: 'Mine',
          url: 'https://one.example.com',
        },
      ],
      guestServers: [{ url: 'https://guest.example.com' }],
    };

    const summary = await applySettingsImport(database.db, file);

    expect(summary).toEqual({
      serversAdded: 1,
      serversSkipped: 0,
      guestServersAdded: 1,
      guestServersSkipped: 0,
    });

    const settings = await getClientSettings(database.db);
    expect(settings?.id).toBe('user-1');
    expect(settings).toMatchObject({ language: 'en', darkMode: false, exportFormat: 'png' });

    const registered = await createServerService(database.db).getServerByUrl(
      'https://one.example.com',
    );
    expect(registered).toMatchObject({ idUser: 'account-1', userName: 'caio', tag: '@caio' });

    const guests = await createGuestServerService(database.db).getAllGuestServers();
    expect(guests.map((guest) => guest.url)).toContain(
      'https://one.example.com'.replace('one', 'guest'),
    );

    // Stories on this device are untouched.
    const stories = await database.db.query.stories.findMany();
    expect(stories.map((story) => story.id)).toEqual(['story-keep']);
  });

  it('leaves servers and visits already present exactly as they are', async () => {
    await seedSettings('user-1');
    const servers = createServerService(database.db);
    await servers.createServer({
      idUser: 'account-original',
      userName: 'caio',
      tag: null,
      name: 'Mine',
      url: 'https://one.example.com',
    });
    await createGuestServerService(database.db).createGuestServer('https://guest.example.com');

    const file = await buildSettingsExport(database.db);
    const summary = await applySettingsImport(database.db, {
      ...file,
      servers: [
        {
          idUser: 'account-other',
          userName: 'caio',
          tag: '@other',
          name: 'Renamed',
          url: 'https://one.example.com',
        },
        // A guest visit at an address the file also registers as a server does not survive both.
        {
          idUser: 'account-2',
          userName: 'caio',
          tag: null,
          name: 'Two',
          url: 'https://two.example.com',
        },
      ],
      guestServers: [{ url: 'https://guest.example.com' }, { url: 'https://two.example.com' }],
    });

    expect(summary).toEqual({
      serversAdded: 1,
      serversSkipped: 1,
      guestServersAdded: 0,
      guestServersSkipped: 2,
    });
    const kept = await servers.getServerByUrl('https://one.example.com');
    expect(kept).toMatchObject({ idUser: 'account-original', name: 'Mine' });
    const guests = await createGuestServerService(database.db).getAllGuestServers();
    expect(guests.map((guest) => guest.url)).toEqual(['https://guest.example.com']);
  });
});
