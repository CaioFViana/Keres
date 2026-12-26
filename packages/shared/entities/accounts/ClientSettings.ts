import type { GregorianDateDisplayFormat } from '../../utils/attributeDateValue';

/** File format for map, graph, board and timeline exports on this device. */
export type MapExportFormat = 'svg' | 'png';

export interface ClientSettings {
  id: string; // ULID for unique identification
  localUsername: string; // Local display name for the client
  language: string; // Preferred language for this device
  darkMode: boolean; // Preferred dark mode setting for this device
  /** Time format of the Date features on this device: `true` = 24h, `false` = AM/PM. */
  use24HourTime: boolean;
  /** How civil Gregorian story dates are written for this device. */
  dateDisplayFormat: GregorianDateDisplayFormat;
  /** When on, it shows the contextual help shortcut in the application's headers. */
  showContextualHelp: boolean;
  /** When on, the menu offers the list of literary devices. */
  suggestLiteraryDevices: boolean;
  /** File format for map, graph, board and timeline exports on this device. */
  exportFormat: MapExportFormat;
  /** When on, the app reminds the user that a paid period is about to end (on servers that sell plans). */
  warnPaymentDue: boolean;
  /** When on, servers other than the official one may be added by address. */
  allowCommunityServers: boolean;
  /** When on, first-open guided tours may appear on this device. */
  showTutorials: boolean;
  /** Raw JSON `{version, seen[]}` with the tour ids already completed or skipped. */
  seenTutorials: string;
  /** Raw JSON notification preferences (categories + digest interval; see `notificationSettings`). */
  notificationSettings: string;
  createdAt: Date;
  updatedAt: Date;
  version: number; // For synchronization and conflict resolution
  isDeleted: boolean; // For tombstone-based conflict resolution
  deletedAt: Date | null; // For tombstone-based conflict resolution
}
