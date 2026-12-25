/**
 * Packages Keres Server: the Bun binary + libSQL's native sidecar + SQL + the admin panel.
 *
 * `bun build --compile` on its own does not resolve `@libsql/<platform>` (the native addon is a
 * dynamic `require()`). The zip carries that folder next to the executable. Migrations and the
 * admin's dist go alongside too - this Bun version's `--asset` does not embed folders.
 *
 * Icon on Windows: Bun 1.2.19's `--windows-icon` prints "Failed to set executable icon" and leaves
 * Bun's icon in place. rcedit (Electron) writes the .ico after the compile.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import pngToIco from 'png-to-ico';
import { WEB_BUNDLES } from '@/config/resourceRoot';

const apiRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.join(apiRoot, '..', '..');
const outRoot = path.join(apiRoot, 'dist-server');
const toolsDir = path.join(apiRoot, '.tools');
const bundleName = 'keres-server';
const bundleDir = path.join(outRoot, bundleName);
const exeName = process.platform === 'win32' ? 'keres-server.exe' : 'keres-server';
const RCEDIT_URL = 'https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe';

function run(command: string, args: string[], cwd: string = repoRoot): void {
  // Sem `shell: true`: no Windows o cmd.exe partia `--windows-title=Keres Server`
  // em entry points extra (`Server`, `home`, `API`).
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with ${result.status}`);
  }
}

function platformSlug(): string {
  const osName =
    process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return `${osName}-${arch}`;
}

function zipBundle(zipFileName: string): void {
  if (process.platform === 'win32') {
    run('tar', ['-a', '-cf', zipFileName, bundleName], outRoot);
    return;
  }
  run('zip', ['-r', zipFileName, bundleName], outRoot);
}

function libsqlNativePackage(): string {
  const platform = process.platform;
  const arch = process.arch;
  if (platform === 'win32' && arch === 'x64') return '@libsql/win32-x64-msvc';
  if (platform === 'linux' && arch === 'x64') return '@libsql/linux-x64-gnu';
  if (platform === 'linux' && arch === 'arm64') return '@libsql/linux-arm64-gnu';
  if (platform === 'darwin' && arch === 'arm64') return '@libsql/darwin-arm64';
  if (platform === 'darwin' && arch === 'x64') return '@libsql/darwin-x64';
  throw new Error(`No libSQL native package mapping for ${platform}/${arch}`);
}

/**
 * Copies every web bundle the API serves (`WEB_BUNDLES`: panel, showcase, landing, client) from where
 * its build left it to its packaged folder, and requires an `index.html` in each: a missing or
 * half-built `dist` only showed up later, as the server answering 404 - the client's copy was once
 * conditional and a release shipped without it with not a single line of warning.
 */
function copyWebBundles(): void {
  for (const bundle of Object.values(WEB_BUNDLES)) {
    const source = path.join(repoRoot, 'apps', ...bundle.checkout);
    if (!existsSync(path.join(source, 'index.html'))) {
      throw new Error(
        `Bundle web ausente em ${source} - \`bun run ${bundle.buildScript}\` não produziu index.html.`,
      );
    }
    cpSync(source, path.join(bundleDir, bundle.packaged), { recursive: true });
  }
}

async function ensureRcedit(): Promise<string> {
  mkdirSync(toolsDir, { recursive: true });
  const dest = path.join(toolsDir, 'rcedit-x64.exe');
  if (existsSync(dest) && statSync(dest).size > 100_000) {
    return dest;
  }
  console.log(`Downloading rcedit from ${RCEDIT_URL}`);
  const response = await fetch(RCEDIT_URL);
  if (!response.ok) {
    throw new Error(`Could not download rcedit: HTTP ${response.status}`);
  }
  writeFileSync(dest, Buffer.from(await response.arrayBuffer()));
  return dest;
}

async function applyWindowsIcon(exePath: string): Promise<void> {
  const png = path.join(repoRoot, 'apps', 'client', 'assets', 'images', 'desktop_icon.png');
  const ico = path.join(toolsDir, 'keres-server.ico');
  mkdirSync(toolsDir, { recursive: true });
  writeFileSync(ico, await pngToIco(png));
  const rcedit = await ensureRcedit();
  run(rcedit, [
    exePath,
    '--set-icon',
    ico,
    '--set-version-string',
    'FileDescription',
    'Keres Server',
    '--set-version-string',
    'ProductName',
    'Keres Server',
  ]);
}

rmSync(outRoot, { recursive: true, force: true });
mkdirSync(bundleDir, { recursive: true });

// The web bundles (`WEB_BUNDLES`) come from the API's `prebuild` - see the
// `package.json` here. This script packages, it does not build; if a bundle is missing,
// `copyWebBundles` says which one and how to generate it, instead of the zip coming out
// half-empty and the server answering 404.

const exePath = path.join(bundleDir, exeName);
run('bun', [
  'build',
  path.join(apiRoot, 'src', 'launcher.ts'),
  '--compile',
  '--no-compile-autoload-dotenv',
  '--outfile',
  exePath,
]);

if (process.platform === 'win32') {
  await applyWindowsIcon(exePath);
}

cpSync(path.join(apiRoot, 'drizzle'), path.join(bundleDir, 'drizzle'), { recursive: true });
cpSync(path.join(apiRoot, 'drizzle-sqlite'), path.join(bundleDir, 'drizzle-sqlite'), {
  recursive: true,
});
copyWebBundles();
cpSync(
  path.join(repoRoot, 'apps', 'client', 'assets', 'images', 'desktop_icon.png'),
  path.join(bundleDir, 'desktop_icon.png'),
);
cpSync(path.join(apiRoot, 'packaging', 'README.md'), path.join(bundleDir, 'README.md'));
// PDF serif matrices for server-side manuscript compiles: fetched by `fonts:fetch` (cached in
// `assets/fonts`, never committed), required here - a zip without them silently falls back to
// Times, and a release is exactly where that silence would hide longest.
const fontsSource = path.join(apiRoot, 'assets', 'fonts');
if (!existsSync(path.join(fontsSource, 'NotoSerif-Variable.ttf'))) {
  throw new Error(
    `PDF fonts missing in ${fontsSource} - run \`bun run fonts:fetch\` in apps/api first.`,
  );
}
cpSync(fontsSource, path.join(bundleDir, 'assets', 'fonts'), { recursive: true });

// Social-card artwork for the generated og:image PNGs (services/showcase/ogCardAssets):
// the Roboto faces the client ships, and the avatar-icon SVGs a profile picture can draw
// from - Ionicons by bare name, the vendored Keres pack under its `keres-<name>` file name.
for (const fontName of ['Roboto-Regular.ttf', 'Roboto-Medium.ttf']) {
  cpSync(
    path.join(repoRoot, 'apps', 'client', 'assets', 'fonts', fontName),
    path.join(bundleDir, 'assets', 'fonts', fontName),
  );
}
const avatarIconsDir = path.join(bundleDir, 'assets', 'avatar-icons');
mkdirSync(avatarIconsDir, { recursive: true });
const readJsonNames = (file: string): string[] =>
  (JSON.parse(readFileSync(file, 'utf8')) as Array<{ name: string } | string>).map((entry) =>
    typeof entry === 'string' ? entry : entry.name,
  );
for (const name of readJsonNames(
  path.join(repoRoot, 'packages', 'shared', 'metadata', 'avatarIcons.json'),
)) {
  cpSync(
    path.join(repoRoot, 'node_modules', 'ionicons', 'dist', 'svg', `${name}.svg`),
    path.join(avatarIconsDir, `${name}.svg`),
  );
}
for (const name of readJsonNames(
  path.join(repoRoot, 'packages', 'shared', 'metadata', 'keresIcons.json'),
)) {
  cpSync(
    path.join(repoRoot, 'packages', 'shared', 'metadata', 'keres', `${name}.svg`),
    path.join(avatarIconsDir, `keres-${name}.svg`),
  );
}

const nativeName = libsqlNativePackage();
const nativeSource = path.join(repoRoot, 'node_modules', ...nativeName.split('/'));
cpSync(nativeSource, path.join(bundleDir, 'node_modules', ...nativeName.split('/')), {
  recursive: true,
});

const version = JSON.parse(readFileSync(path.join(apiRoot, 'package.json'), 'utf8'))
  .version as string;
const zipFileName = `Keres-Server-${platformSlug()}-${version}.zip`;
zipBundle(zipFileName);

console.log(`Keres Server packaged at ${bundleDir}`);
console.log(`Archive: ${path.join(outRoot, zipFileName)}`);
