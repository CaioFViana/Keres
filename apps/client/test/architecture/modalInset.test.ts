/**
 * @jest-environment node
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * The modal surface's padding is what keeps a modal's title, search field and rows off the card's
 * edges. A `ResponsiveModal` that forgets its `inset` gets the default `none`, and its content grows
 * flush against the sides — exactly how the shared selector regressed once. So every use declares a
 * step on purpose (the step is a design choice per surface: compact pickers, regular dialogs, roomy
 * lists, sheets), and the one modal behind every selector pill, `SelectModal`, always requires the
 * roomy step its content geometry is built on.
 *
 * The allowlist is the sheets that lay themselves out edge to edge instead of sitting inside the
 * surface padding (a thread, an overlay, map sheets): their width is their own layout's business.
 *
 * The same double padding hides in a second pairing: `ModalHeader`'s `bordered` bar is built for a
 * surface with no inset (its own padding is the breathing room, its line runs edge to edge). Inside a
 * padded surface the two paddings stack — the title sits twice as far from the top, and the line ends
 * inset at both sides. So a bordered header and a padded inset never share a file; a header that
 * needs a line inside a padded surface uses the bleeding band pattern instead.
 */

const SOURCE_ROOT = resolve(__dirname, '../../src');
const IMPLEMENTATION = 'components/layout/ResponsiveModal/ResponsiveModal.tsx';
const HEADER_IMPLEMENTATION = 'components/layout/ModalHeader/ModalHeader.tsx';
/**
 * Its bordered headers belong to the fullscreen presence-matrix overlay, whose surface has no
 * padding at all; the regular-inset `ResponsiveModal` in the same file is a separate inner dialog.
 */
const BORDERED_ALLOWLIST = new Set([
  'components/features/presence-matrix/PresenceMatrixViewerContent.tsx',
]);
const SELECT_MODAL = 'components/common/modals/SelectModal/SelectModal.tsx';
const EDGE_TO_EDGE = new Set([
  'components/features/comments/CommentThreadModal/CommentThreadModal.tsx',
  'components/features/graphs/CanvasOverlay/OverlaySheet.tsx',
  'components/features/location-maps/LocationMapMarkerSheet.tsx',
  'components/features/location-maps/TrajectoryPickerSheet.tsx',
]);

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(entry) ? [path] : [];
  });
}

/** Source with block and line comments removed, so explaining the rule here is not breaking it. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * The opening tag of every `<Tag` use, as the raw attribute text of each. The scan tracks brace
 * depth so an arrow function in a prop (`onClose={() => …}`) does not end the tag early.
 */
function openingTagAttributes(source: string, tag: string): string[] {
  const tags: string[] = [];
  let searchFrom = 0;
  for (;;) {
    const start = source.indexOf(`<${tag}`, searchFrom);
    if (start === -1) return tags;
    let depth = 0;
    let end = start;
    while (end < source.length) {
      const char = source[end];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) break;
      end += 1;
    }
    tags.push(source.slice(start, end));
    searchFrom = end + 1;
  }
}

/** The literal `inset` step of a tag, or `undefined` when the tag does not declare one. */
function declaredInset(attributes: string): string | undefined {
  return /inset\s*=\s*["']([a-z]+)["']/.exec(attributes)?.[1];
}

function sourceFiles(): { path: string; source: string }[] {
  return listSourceFiles(SOURCE_ROOT)
    .map((path) => ({
      path: relative(SOURCE_ROOT, path).replace(/\\/g, '/'),
      source: withoutComments(readFileSync(path, 'utf8')),
    }))
    .filter((file) => file.path !== IMPLEMENTATION && file.path !== HEADER_IMPLEMENTATION);
}

describe('the modal surface inset', () => {
  it('is declared by every ResponsiveModal, never left to the none default', () => {
    const offenders = sourceFiles()
      .filter((file) => !EDGE_TO_EDGE.has(file.path))
      .filter((file) =>
        openingTagAttributes(file.source, 'ResponsiveModal').some((attributes) => {
          const inset = declaredInset(attributes);
          return inset === undefined || inset === 'none';
        }),
      )
      .map((file) => file.path)
      .sort();

    expect(offenders).toEqual([]);
  });

  it('never stacks a bordered ModalHeader inside a padded inset in the same file', () => {
    const offenders = sourceFiles()
      .filter((file) => !BORDERED_ALLOWLIST.has(file.path))
      .filter((file) => {
        const hasBorderedHeader = openingTagAttributes(file.source, 'ModalHeader').some(
          (attributes) => /\bbordered\b/.test(attributes),
        );
        if (!hasBorderedHeader) return false;
        return openingTagAttributes(file.source, 'ResponsiveModal').some((attributes) => {
          const inset = declaredInset(attributes);
          return inset !== undefined && inset !== 'none';
        });
      })
      .map((file) => file.path)
      .sort();

    expect(offenders).toEqual([]);
  });

  it('is always roomy in the SelectModal behind every selector', () => {
    const selectModal = sourceFiles().find((file) => file.path === SELECT_MODAL);
    const usages = openingTagAttributes(selectModal?.source ?? '', 'ResponsiveModal');
    const offenders =
      usages.length === 0 || usages.some((attributes) => declaredInset(attributes) !== 'roomy')
        ? [SELECT_MODAL]
        : [];

    expect(offenders).toEqual([]);
  });
});
