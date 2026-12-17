import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Generates `locationMapIconPaths.ts` from the ionicons package's SVGs (a transitive dependency
// of @expo/vector-icons), so the exported SVG can draw each map point's icon as a path.
const names = JSON.parse(
  readFileSync(join(process.cwd(), 'packages/shared/metadata/mapIcons.json'), 'utf8'),
) as string[];

const svgDir = join(process.cwd(), 'node_modules/ionicons/dist/svg');
const entries: string[] = [];
const failures: string[] = [];
for (const name of names) {
  try {
    const svg = readFileSync(join(svgDir, `${name}.svg`), 'utf8');
    // Keep every filled shape (paths and the occasional circle, e.g. `location`), not only `<path>`.
    const shapes = [...svg.matchAll(/<(?:path|circle|rect|polygon)\b[^>]*\/>/g)]
      .map((match) =>
        match[0]
          // Outline icons draw with `stroke="currentColor"` and no fill; the exported map fills
          // the icon with the node's colour, so the stroke becomes the fill.
          .replace(/\sfill="none"/g, '')
          .replace(/\sstroke="currentColor"/g, '')
          .replace(/\sclass="[^"]*"/g, ''),
      )
      .join('');
    entries.push(`  '${name}': '${shapes.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}',`);
  } catch (error) {
    // A missing or unreadable icon must fail the generation, not ship as an empty path that
    // silently renders as a plain coloured circle (same contract as generate-keres-icon-paths).
    failures.push(`${name}: ${(error as Error).message}`);
  }
}
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}

const out = `/**
 * SVG paths of the map icons (from the ionicons package, viewBox 0 0 512 512), keyed by the
 * names in \`MAP_ICON_OPTIONS\`. The exported map draws each point's icon as these paths; a
 * name with no entry renders as a coloured circle only.
 * Regenerate with: bun scripts/generate-map-icon-paths.ts
 */
export const LOCATION_MAP_ICON_PATHS: Record<string, string> = {
${entries.join('\n')}
};
`;

writeFileSync(join(process.cwd(), 'apps/client/src/utils/svg/locationMapIconPaths.ts'), out);
console.log(`wrote ${entries.length} icons`);
