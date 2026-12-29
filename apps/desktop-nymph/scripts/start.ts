/**
 * Dev launch, mirroring `apps/desktop`'s start: build the client's web export, compile the
 * shell with it embedded, then run the binary in the foreground.
 *
 * Deliberately not `tauri dev`: without a devUrl the Tauri CLI loads its default
 * `http://localhost:1420` — a black window here and a browser tab there — because its dev mode
 * expects a frontend dev server. The Electron shell never had one (it serves the export from
 * disk), so the cargo-built binary serving embedded assets is the same shape, with no server
 * and no browser involved at any point.
 *
 *   bun run desktop-nymph:start   (wired into the start and dev scripts)
 */
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const clientRoot = resolve(root, '..', 'client');
const manifest = join(root, 'src-tauri', 'Cargo.toml');
const binaryName = process.platform === 'win32' ? 'keres-desktop-nymph.exe' : 'keres-desktop-nymph';
const binary = join(root, 'src-tauri', 'target', 'debug', binaryName);

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('bun', ['run', '--cwd', clientRoot, 'build']);
run('cargo', ['build', '--manifest-path', manifest]);
run(binary, []);
