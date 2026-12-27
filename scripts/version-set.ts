import { assertSemver, setAppRelease, setCharonVersions, setPackageVersions } from './lib/version';

/**
 * Aligns the released version across every file that declares one.
 *
 *   bun run version:set 1.4.2 Galatea
 *
 * Charon is versioned on its own schedule, so it is never touched unless asked:
 * `--charon <version>` (alias `--sync`) stamps the Charon packages with that version, and a
 * bare `--charon` stamps them with the application version.
 */
const args = process.argv.slice(2);
const charonFlagIndex = args.findIndex((arg) => arg === '--charon' || arg === '--sync');
const charonVersionArg =
  charonFlagIndex >= 0 && /^\d+\.\d+\.\d+/.test(args[charonFlagIndex + 1] ?? '')
    ? args[charonFlagIndex + 1]
    : undefined;
const positional = args.filter(
  (_arg, index) =>
    index !== charonFlagIndex && !(index === charonFlagIndex + 1 && charonVersionArg),
);
const [version, ...nameParts] = positional;
const name = nameParts.join(' ').trim();
const stampsCharon = charonFlagIndex >= 0;

try {
  assertSemver(version);
  if (!name) {
    throw new Error('Release name cannot be empty.');
  }
  setPackageVersions(version);
  setAppRelease(version, name);
  if (stampsCharon) {
    setCharonVersions(charonVersionArg ?? version);
  }
} catch (error) {
  console.error(
    `Usage: bun run version:set <version> <release name> [--charon [<charon version>]], for example "bun run version:set 1.4.2 Galatea" or "bun run version:set 1.4.2 Galatea --sync 2.0.0"\n${error instanceof Error ? error.message : error}`,
  );
  process.exit(1);
}
