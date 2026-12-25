/**
 * Stamps the Keres icon and version strings into the local Electron binary, for Windows dev
 * runs only.
 *
 * On Windows the shell resolves a running app's taskbar and toast identity from its
 * AppUserModelId - unpackaged, that is the executable's own path (see the `setAppUserModelId`
 * call in main.ts) - and the icon it shows comes from that executable's resources, not from
 * the BrowserWindow icon. A stock `electron.exe` therefore brands every dev launch as
 * Electron, and no shortcut trick survives an icon-cache rebuild. Replacing the binary's
 * embedded icon with the app's (the same edit electron-builder makes on the packaged exe)
 * makes the identity the shell resolves Keres permanently, for taskbar and toasts alike.
 *
 * Idempotent: a binary whose FileDescription already reads Keres is left untouched, so a
 * pristine binary (every `bun install` restores one) is stamped on the next `desktop:start`
 * and never again. A failure - the exe locked by a running instance, say - warns and lets
 * dev start proceed with whatever identity the binary already has.
 *
 *   bun run desktop:start   (wired into the start script)
 */
import electronModule from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

// Imported from outside Electron, the `electron` package exports the binary's path - the
// published typings describe the main-process API, which is the other side of the same package.
const electronBinary = electronModule as unknown as string;
const desktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function applyDevIcon(): void {
  if (process.platform !== 'win32') {
    return;
  }
  const executable = NtExecutable.from(readFileSync(electronBinary));
  const resources = NtExecutableResource.from(executable);
  const versionInfos = Resource.VersionInfo.fromEntries(resources.entries);
  const versionInfo =
    versionInfos.length > 0 ? versionInfos[0] : Resource.VersionInfo.createEmpty();
  const languages = versionInfo.getAllLanguagesForStringValues();
  const lang = languages.length > 0 ? languages[0] : { lang: 0x0409, codepage: 1200 };

  if (versionInfo.getStringValues(lang)?.FileDescription === 'Keres') {
    return;
  }

  versionInfo.setStringValues(lang, {
    CompanyName: 'Keres',
    FileDescription: 'Keres',
    ProductName: 'Keres',
  });
  versionInfo.outputToResourceEntries(resources.entries);

  const iconFile = Data.IconFile.from(
    readFileSync(join(desktopRoot, 'assets', 'desktop_icon.ico')),
  );
  Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    1,
    lang.lang,
    iconFile.icons.map((icon) => icon.data),
  );

  resources.outputResource(executable);
  writeFileSync(electronBinary, Buffer.from(executable.generate()));
  console.log('[desktop:dev-icon] stamped the Keres icon into the local Electron binary');
}

try {
  applyDevIcon();
} catch (error) {
  console.warn(
    '[desktop:dev-icon] could not stamp the Electron binary (dev continues unbranded):',
    error,
  );
}
