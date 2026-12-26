import {
  gamebookManuscriptSections,
  gamebookStartScenes,
  type GamebookOrder,
  type ManuscriptScene,
} from '../manuscriptSections';
import type { BlockPresenter } from '../manuscriptStyle';
import {
  bookmarkIdForScene,
  type CompiledBlock,
  type CompiledManuscript,
  type ManuscriptChoice,
  type PageWords,
} from './compiledBlocks';
import { groupChoices, sectionsToBlocks } from './sectionsToBlocks';

export type CompileGamebookOptions = {
  title: string;
  /** Only the scenes to consider (an arc export passes the arc's own). */
  scenes: ManuscriptScene[];
  choices: ManuscriptChoice[];
  order: GamebookOrder;
  /** Seed of the shuffled order; any string. Defaults to the start scene's id. */
  seed?: string;
  /** Scene names beside the numbers, in headings and in references. */
  showSceneNames: boolean;
  /** Said after a choice whose target is not part of this export. */
  endLabel: string;
  /**
   * A story with several starts opens on a page saying `choose` and offering each start under
   * `begin`.
   */
  startLabels: { choose: string; begin: string };
  /** Text drawn between two consecutive scenes. Defaults to none. */
  sceneSeparator?: string | null;
  /** Every scene opens a page of its own in the paged formats. */
  scenePerPage?: boolean;
  pageWords?: PageWords;
  /**
   * Presents each block at creation (the pipeline's fused path). Absent, blocks
   * come out raw exactly as before.
   */
  present?: BlockPresenter;
};

/**
 * A branching story as a gamebook: the scenes the reader can reach from the start, numbered in
 * `order`, each choice pointing at its target's number (a "page N" in the PDF, a link elsewhere).
 */
export function compileGamebookManuscript({
  title,
  scenes,
  choices,
  order,
  seed,
  showSceneNames,
  endLabel,
  startLabels,
  sceneSeparator = null,
  scenePerPage = false,
  pageWords,
  present,
}: CompileGamebookOptions): CompiledManuscript {
  const sections = gamebookManuscriptSections(scenes, choices, { order, seed });
  const positionOf = new Map(
    sections.flatMap((section) =>
      section.kind === 'scene' ? [[section.scene.id, section.position] as const] : [],
    ),
  );
  const starts = gamebookStartScenes(scenes).filter((scene) => positionOf.has(scene.id));
  const opening: CompiledBlock[] =
    starts.length > 1
      ? [
          {
            kind: 'paragraph',
            spans: [
              {
                text: startLabels.choose,
                bold: true,
                italic: false,
                underline: false,
                strikethrough: false,
              },
            ],
          },
          ...starts.map(
            (start): CompiledBlock => ({
              kind: 'choice',
              id: `start-${start.id}`,
              text: startLabels.begin,
              targetSceneId: start.id,
              targetBookmarkId: bookmarkIdForScene(start.id),
              targetSceneName: showSceneNames ? start.name : String(positionOf.get(start.id)),
              targetSceneNumber: positionOf.get(start.id),
            }),
          ),
        ]
      : [];
  const at = (block: CompiledBlock): CompiledBlock => (present ? present(block) : block);
  return {
    title,
    blocks: [
      at({ kind: 'title', text: title }),
      ...opening.map(at),
      ...sectionsToBlocks({
        sections,
        choicesBySceneId: groupChoices(choices),
        sceneNameById: new Map(scenes.map((scene) => [scene.id, scene.name])),
        looseHeadingLabel: '',
        includeSceneNames: true,
        resetSceneNumbersPerChapter: false,
        sceneSeparator,
        gamebook: { showNames: showSceneNames, endLabel, scenePerPage },
        pageWords,
        present,
      }),
    ],
  };
}
