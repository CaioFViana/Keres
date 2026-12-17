import {
  linearManuscriptSections,
  type ManuscriptChapter,
  type ManuscriptScene,
  type ManuscriptSection,
} from '../manuscriptSections';
import type { BlockPresenter } from '../manuscriptStyle';
import type {
  CompiledBlock,
  CompiledManuscript,
  ManuscriptChoice,
  PageWords,
} from './compiledBlocks';
import { groupChoices, sectionsToBlocks, withoutLooseSections } from './sectionsToBlocks';

export type CompileLinearOptions = {
  title: string;
  chapters: ManuscriptChapter[];
  scenes: ManuscriptScene[];
  choices: ManuscriptChoice[];
  includeLooseScenes: boolean;
  looseHeadingLabel: string;
  /** Scene headings on/off; off also renders choices without target references. Defaults to on. */
  includeSceneNames?: boolean;
  /** Restart scene numbers in every chapter and the appendix. Defaults to off. */
  resetSceneNumbersPerChapter?: boolean;
  /** Only this arc's containers and scenes; unchaptered and orphan scenes stay. Defaults to all. */
  arcId?: string | null;
  /** Text drawn between two scenes of a chapter (`#`, `* * *`...). Defaults to none. */
  sceneSeparator?: string | null;
  pageWords?: PageWords;
  /**
   * Presents each block at creation (the pipeline's fused path). Absent, blocks
   * come out raw exactly as before.
   */
  present?: BlockPresenter;
};

/**
 * Arcs are separate generations: a single-arc export numbers its chapters from 1 in
 * emission order, no matter their story-wide indexes. Events carry no number either
 * way, and scene positions already restart over the visible scenes.
 */
function renumberArcChapters(sections: ManuscriptSection[]): ManuscriptSection[] {
  let number = 0;
  return sections.map((section) => {
    if (section.kind !== 'container' || section.containerType !== 'chapter') return section;
    number += 1;
    return { ...section, index: number };
  });
}

export function compileLinearManuscript({
  title,
  chapters,
  scenes,
  choices,
  includeLooseScenes,
  looseHeadingLabel,
  includeSceneNames = true,
  resetSceneNumbersPerChapter = false,
  arcId = null,
  sceneSeparator = null,
  pageWords,
  present,
}: CompileLinearOptions): CompiledManuscript {
  const chaptersById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  let sections = linearManuscriptSections(chapters, scenes, { arcId });
  if (!includeLooseScenes) sections = withoutLooseSections(sections, chaptersById);
  if (arcId) sections = renumberArcChapters(sections);
  const at = (block: CompiledBlock): CompiledBlock => (present ? present(block) : block);
  return {
    title,
    blocks: [
      at({ kind: 'title', text: title }),
      ...sectionsToBlocks({
        sections,
        choicesBySceneId: groupChoices(choices),
        sceneNameById: new Map(scenes.map((scene) => [scene.id, scene.name])),
        looseHeadingLabel,
        includeSceneNames,
        resetSceneNumbersPerChapter,
        sceneSeparator,
        pageWords,
        present,
      }),
    ],
  };
}
