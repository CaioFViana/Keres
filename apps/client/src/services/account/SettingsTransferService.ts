import type { AppDrizzleClient, ClientSettingsSelect } from '@/src/db';
import {
  getClientSettings,
  updateClientSettings,
} from '@/src/services/account/ClientSettingsService';
import {
  createGuestServerService,
  GuestServerUrlAlreadySavedError,
} from '@/src/services/servers/GuestServerService';
import {
  createServerService,
  ServerUrlAlreadyRegisteredError,
  ServerUrlNotSecureError,
} from '@/src/services/servers/ServerService';
import { deliverFile, pickTextFile } from '@/src/utils/io/storyTransfer';
import { normalizeLocalUsername } from '@/src/utils/auth/localUsername';
import { isAllowedServerUrl } from '@/src/utils/auth/serverUrl';
import { logger } from '@/src/utils/logging/logger';

/**
 * Moving the app to a new device without redoing every option by hand: the device's own
 * settings — the `client_settings` row's values and the two server lists — out to one JSON
 * file, and back in on the other side.
 *
 * The file is table values and nothing else, by design:
 *
 * - it carries no stories and touches none on either device;
 * - it carries no session: no JWT, no refresh token, nothing of `AuthTokenManager`'s. A
 *   registered server is re-registered by address and account name only, so the person still
 *   signs in on the new device (its expired-session row already offers the way back in);
 * - the settings row keeps this device's own `id` on import: options are overwritten, the
 *   local identity the row's id stands for is not adopted from another device.
 *
 * Importing registers each server the device does not already have (by canonical address) and
 * each guest visit likewise; what is already here is left exactly as it is.
 */
export type SettingsExportValues = Pick<
  ClientSettingsSelect,
  | 'localUsername'
  | 'language'
  | 'darkMode'
  | 'use24HourTime'
  | 'dateDisplayFormat'
  | 'showContextualHelp'
  | 'suggestLiteraryDevices'
  | 'exportFormat'
  | 'warnPaymentDue'
  | 'allowCommunityServers'
  | 'showTutorials'
  | 'seenTutorials'
  | 'notificationSettings'
>;

export interface ServerExportEntry {
  idUser: string;
  userName: string;
  tag: string | null;
  name: string;
  url: string;
}

export interface SettingsExportFile {
  kind: 'keres-settings';
  version: 1;
  exportedAt: string;
  settings: SettingsExportValues;
  servers: ServerExportEntry[];
  guestServers: { url: string }[];
}

export interface SettingsImportSummary {
  serversAdded: number;
  serversSkipped: number;
  guestServersAdded: number;
  guestServersSkipped: number;
}

export class SettingsExportParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsExportParseError';
  }
}

const BOOLEAN_SETTING_FIELDS = [
  'darkMode',
  'use24HourTime',
  'showContextualHelp',
  'suggestLiteraryDevices',
  'showTutorials',
  'warnPaymentDue',
  'allowCommunityServers',
] as const;

const MAX_SERVERS = 1000;
const MAX_STRING = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new SettingsExportParseError(message);
}

function requiredString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_STRING) {
    fail(`Settings file: "${field}" must be a non-empty string.`);
  }
  return value;
}

function parseSettingsValues(raw: unknown): SettingsExportValues {
  if (!isRecord(raw)) fail('Settings file: "settings" must be an object.');

  const booleans = {} as Record<(typeof BOOLEAN_SETTING_FIELDS)[number], boolean>;
  for (const field of BOOLEAN_SETTING_FIELDS) {
    if (typeof raw[field] !== 'boolean') fail(`Settings file: "${field}" must be true or false.`);
    booleans[field] = raw[field] as boolean;
  }

  const localUsername = requiredString(raw, 'localUsername');
  if (!normalizeLocalUsername(localUsername)) {
    fail('Settings file: "localUsername" is not a usable name.');
  }
  const language = requiredString(raw, 'language');
  if (language.length > 32) fail('Settings file: "language" is too long.');

  const dateDisplayFormat = raw.dateDisplayFormat;
  if (dateDisplayFormat !== 'iso' && dateDisplayFormat !== 'dmy' && dateDisplayFormat !== 'mdy') {
    fail('Settings file: "dateDisplayFormat" is not a known format.');
  }
  const exportFormat = raw.exportFormat;
  if (exportFormat !== 'svg' && exportFormat !== 'png') {
    fail('Settings file: "exportFormat" is not a known format.');
  }

  for (const field of ['seenTutorials', 'notificationSettings'] as const) {
    const text = requiredString(raw, field);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      fail(`Settings file: "${field}" is not valid JSON.`);
    }
    if (!isRecord(parsed)) fail(`Settings file: "${field}" must hold a JSON object.`);
  }

  return {
    localUsername,
    language,
    dateDisplayFormat,
    exportFormat,
    seenTutorials: raw.seenTutorials as string,
    notificationSettings: raw.notificationSettings as string,
    ...booleans,
  };
}

function parseServerEntry(raw: unknown, index: number): ServerExportEntry {
  if (!isRecord(raw)) fail(`Settings file: servers[${index}] must be an object.`);
  const tag = raw.tag;
  if (tag !== null && typeof tag !== 'string') {
    fail(`Settings file: servers[${index}].tag must be a string or null.`);
  }
  const url = requiredString(raw, 'url');
  if (!isAllowedServerUrl(url)) {
    fail(`Settings file: servers[${index}].url is not an allowed server address.`);
  }
  return {
    idUser: requiredString(raw, 'idUser'),
    userName: requiredString(raw, 'userName'),
    tag,
    name: requiredString(raw, 'name'),
    url,
  };
}

function parseGuestEntry(raw: unknown, index: number): { url: string } {
  if (!isRecord(raw)) fail(`Settings file: guestServers[${index}] must be an object.`);
  const url = requiredString(raw, 'url');
  if (!isAllowedServerUrl(url)) {
    fail(`Settings file: guestServers[${index}].url is not an allowed server address.`);
  }
  return { url };
}

/** Reads and validates a settings file. Anything off-spec is refused whole: nothing is applied. */
export function parseSettingsExport(text: string): SettingsExportFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    fail('Settings file is not valid JSON.');
  }
  if (!isRecord(parsed)) fail('Settings file must be a JSON object.');
  if (parsed.kind !== 'keres-settings') fail('This file is not a Keres settings export.');
  if (parsed.version !== 1) fail('This settings file was made by a newer version of the app.');
  if (typeof parsed.exportedAt !== 'string' || !parsed.exportedAt) {
    fail('Settings file: "exportedAt" is missing.');
  }
  if (!Array.isArray(parsed.servers) || parsed.servers.length > MAX_SERVERS) {
    fail('Settings file: "servers" must be a list.');
  }
  if (!Array.isArray(parsed.guestServers) || parsed.guestServers.length > MAX_SERVERS) {
    fail('Settings file: "guestServers" must be a list.');
  }

  return {
    kind: 'keres-settings',
    version: 1,
    exportedAt: parsed.exportedAt,
    settings: parseSettingsValues(parsed.settings),
    servers: parsed.servers.map(parseServerEntry),
    guestServers: parsed.guestServers.map(parseGuestEntry),
  };
}

/** The settings file's contents, read from this device's tables: options, servers, guest visits. */
export async function buildSettingsExport(db: AppDrizzleClient): Promise<SettingsExportFile> {
  const settings = await getClientSettings(db);
  if (!settings) {
    throw new Error('Settings export: client settings not found. Cold install required.');
  }
  const {
    localUsername,
    language,
    darkMode,
    use24HourTime,
    dateDisplayFormat,
    showContextualHelp,
    suggestLiteraryDevices,
    exportFormat,
    warnPaymentDue,
    allowCommunityServers,
    showTutorials,
    seenTutorials,
    notificationSettings,
  } = settings;

  const servers = await createServerService(db).getAllServers();
  const guestServers = await createGuestServerService(db).getAllGuestServers();

  return {
    kind: 'keres-settings',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: {
      localUsername,
      language,
      darkMode,
      use24HourTime,
      dateDisplayFormat,
      showContextualHelp,
      suggestLiteraryDevices,
      exportFormat,
      warnPaymentDue,
      allowCommunityServers,
      showTutorials,
      seenTutorials,
      notificationSettings,
    },
    servers: servers.map((server) => ({
      idUser: server.idUser,
      userName: server.userName,
      tag: server.tag,
      name: server.name,
      url: server.url,
    })),
    guestServers: guestServers.map((guest) => ({ url: guest.url })),
  };
}

/**
 * Applies a validated settings file: the current options are overwritten with the file's, and
 * each server or guest visit the device does not already have is registered by address.
 * Stories are never read or written here.
 */
export async function applySettingsImport(
  db: AppDrizzleClient,
  file: SettingsExportFile,
): Promise<SettingsImportSummary> {
  await updateClientSettings(db, file.settings);

  const summary: SettingsImportSummary = {
    serversAdded: 0,
    serversSkipped: 0,
    guestServersAdded: 0,
    guestServersSkipped: 0,
  };

  const serverService = createServerService(db);
  for (const entry of file.servers) {
    if (await serverService.getServerByUrl(entry.url)) {
      summary.serversSkipped += 1;
      continue;
    }
    try {
      await serverService.createServer(entry);
      summary.serversAdded += 1;
    } catch (error) {
      if (error instanceof ServerUrlAlreadyRegisteredError) {
        summary.serversSkipped += 1;
      } else if (error instanceof ServerUrlNotSecureError) {
        logger.debug(`Settings import skipped insecure server address ${entry.url}.`);
        summary.serversSkipped += 1;
      } else {
        throw error;
      }
    }
  }

  const guestService = createGuestServerService(db);
  for (const entry of file.guestServers) {
    try {
      await guestService.createGuestServer(entry.url);
      summary.guestServersAdded += 1;
    } catch (error) {
      if (
        error instanceof GuestServerUrlAlreadySavedError ||
        error instanceof ServerUrlNotSecureError
      ) {
        summary.guestServersSkipped += 1;
      } else {
        throw error;
      }
    }
  }

  return summary;
}

/** Builds the settings file from this device and hands it to the user (download/share sheet). */
export async function exportSettingsFile(db: AppDrizzleClient) {
  const file = await buildSettingsExport(db);
  return deliverFile(
    JSON.stringify(file, null, 2),
    `keres-settings-${file.exportedAt.slice(0, 10)}.json`,
    'application/json',
    'public.json',
  );
}

/** The picked settings file's text, or `null` when the picker was cancelled. */
export async function pickSettingsFile(): Promise<string | null> {
  const picked = await pickTextFile();
  return picked?.text ?? null;
}
