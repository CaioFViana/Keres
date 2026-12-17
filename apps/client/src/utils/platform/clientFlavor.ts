import { Platform } from 'react-native';

/**
 * Which build of the client is running - the one question every "does this exist here?" check is
 * really asking.
 *
 * - `native`: the mobile apps. Official app.
 * - `desktop`: the Electron shell (`apps/desktop`). Official app.
 * - `web`: a browser build with a server behind it - the client the API serves (it can only talk to
 *   that one server) or a local web build (`expo start --web`), which behaves the same for a person.
 * - `serverless-web`: the browser build on GitHub Pages. It ships without any server feature and
 *   runs entirely on the device.
 */
export type ClientFlavor = 'native' | 'desktop' | 'web' | 'serverless-web';

/** What the Electron preload exposes to the page; its presence is how the shell is told apart. */
type DesktopBridges = { keresAuth?: unknown; keresMedia?: unknown };

/**
 * A build input (`EXPO_PUBLIC_SERVERLESS=1`, inlined by Expo at export time), never a setting - so
 * screens that exist only to talk to a server are left out of the navigators altogether instead of
 * being hidden at runtime, and nothing can navigate to them.
 */
function isServerlessBuild(): boolean {
  return process.env.EXPO_PUBLIC_SERVERLESS === '1';
}

/**
 * The operating system under the JS runtime, for the rare check the flavor cannot answer
 * (Android against iOS). This module is the only file allowed to import `Platform`: every
 * "which build/OS am I running on" decision goes through here, so flavor stays unified.
 */
export type PlatformOS = Platform['OS'];

export function getPlatformOS(): PlatformOS {
  return Platform.OS as PlatformOS;
}

/**
 * Whether this build runs on web technology (browser or Electron shell), as opposed to a mobile
 * app: the plain OS question, answered without consulting the flavor's build flags.
 */
export function isWebPlatform(): boolean {
  return getPlatformOS() === 'web';
}

export function getClientFlavor(): ClientFlavor {
  if (isServerlessBuild()) return 'serverless-web';
  if (Platform.OS !== 'web') return 'native';
  if (typeof window !== 'undefined') {
    const bridges = window as unknown as DesktopBridges;
    if (bridges.keresAuth || bridges.keresMedia) return 'desktop';
  }
  return 'web';
}

/** Whether this build ships without any server feature (the web client published on GitHub Pages). */
export function isServerless(): boolean {
  return getClientFlavor() === 'serverless-web';
}

/** The mobile apps and the desktop shell: the builds with no browser limits at all. */
export function isOfficialApp(flavor: ClientFlavor = getClientFlavor()): boolean {
  return flavor === 'native' || flavor === 'desktop';
}

/**
 * The web client co-hosted by the API, at `/client`: the export made for it says so itself
 * (`EXPO_PUBLIC_HOSTED=1`, set by `build:hosted` like the serverless build's flag), and the HTML the
 * API serves carries `meta[name=keres-hosted]` as well - either marks the client that keeps the session
 * in an HttpOnly cookie and talks to the server that served it, only. A local web build
 * (`expo start --web`) has neither.
 */
export function isHostedByApi(): boolean {
  if (getClientFlavor() !== 'web') return false;
  if (process.env.EXPO_PUBLIC_HOSTED === '1') return true;
  if (typeof document === 'undefined') return false;
  return document.querySelector('meta[name="keres-hosted"]') !== null;
}
