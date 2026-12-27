import {
  isLooseScene,
  type ManuscriptChapter,
  type ManuscriptScene,
  type ManuscriptSection,
  type ManuscriptSong,
} from '../manuscriptSections';
import { parseManuscriptMarkdown } from '../parseManuscriptMarkdown';
import type { BlockPresenter } from '../manuscriptStyle';
import {
  type PrintedSongs,
  SONGS_BOOKMARK_ID,
  songBlocks,
  songMentionBlock,
  songTitleBlock,
  sungSongsOf,
} from '../songPrint';
import {
  APPENDIX_BOOKMARK_ID,
  bookmarkIdForChapter,
  bookmarkIdForScene,
  type CompiledBlock,
  type CompiledSpan,
  type ManuscriptChoice,
  type PageWords,
} from './compiledBlocks';

function toSpans(block: {
  inlines: {
    text: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strikethrough?: boolean;
  }[];
}): CompiledSpan[] {
  return block.inlines.map((span) => ({
    text: span.text,
    bold: span.bold ?? false,
    italic: span.italic ?? false,
    underline: span.underline ?? false,
    strikethrough: span.strikethrough ?? false,
  }));
}

type SectionsInput = {
  sections: ManuscriptSection[];
  choicesBySceneId: Map<string, ManuscriptChoice[]>;
  sceneNameById: Map<string, string>;
  looseHeadingLabel: string;
  includeSceneNames: boolean;
  resetSceneNumbersPerChapter: boolean;
  sceneSeparator: string | null;
  /**
   * A gamebook: every scene carries its number as a heading (the name too, when `showNames`), and a
   * choice into a scene that is not in the export ends there, saying so with `endLabel`.
   */
  gamebook?: { showNames: boolean; endLabel: string; scenePerPage?: boolean };
  /** What a page is called and what stands in for a picture that is gone. */
  pageWords?: PageWords;
  /**
   * Presents each block at creation (the pipeline's fused path): the parsed
   * inlines never survive beside a second full copy of the spans. Absent, blocks
   * come out raw exactly as before.
   */
  present?: BlockPresenter;
};

export const DEFAULT_PAGE_WORDS: PageWords = { caption: 'Page', removed: 'Image removed' };

export const plainSpan = (text: string): CompiledSpan => ({
  text,
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
});

/** `Music: Title - cue`, or nothing for a link with neither a title nor a cue. */
export function musicCueLine(
  label: string,
  music: { title: string | null; cue: string | null },
): string {
  const title = music.title?.trim() ?? '';
  const cue = (music.cue ?? '').replace(/\s+/g, ' ').trim();
  if (!title && !cue) return '';
  return `${label}: ${[title, cue].filter(Boolean).join(' \u2014 ')}`;
}

export function sectionsToBlocks({
  sections,
  choicesBySceneId,
  sceneNameById,
  looseHeadingLabel,
  includeSceneNames,
  resetSceneNumbersPerChapter,
  sceneSeparator,
  gamebook,
  pageWords = DEFAULT_PAGE_WORDS,
  present,
}: SectionsInput): CompiledBlock[] {
  // Pages are numbered through the whole manuscript, as the pages of an issue are.
  let pageNumber = 0;
  // First occurrence wins: a looping route bookmarks the scene once, and every choice
  // points at that bookmark.
  const bookmarkFor = new Map<string, string>();
  for (const section of sections) {
    if (section.kind === 'scene' && !bookmarkFor.has(section.scene.id)) {
      bookmarkFor.set(section.scene.id, bookmarkIdForScene(section.scene.id));
    }
  }
  const positionOf = new Map<string, number>();
  for (const section of sections) {
    if (section.kind === 'scene' && !positionOf.has(section.scene.id)) {
      positionOf.set(section.scene.id, section.position);
    }
  }
  const emitted = new Set<string>();
  // What the songs have printed so far, and the songs an appendix will gather, in the order sung.
  const printedSongs: PrintedSongs = new Set();
  const appendixSongs = new Map<string, ManuscriptSong>();
  const blocks: CompiledBlock[] = [];
  const emit = (block: CompiledBlock): void => {
    blocks.push(present ? present(block) : block);
  };
  // Per-group scene counters for restarted numbering: each container and the
  // appendix count their own scenes from 1. Routes never open a group, so the
  // single implicit group reproduces the global positions exactly.
  let groupKey = '';
  const groupCounts = new Map<string, number>();
  for (const section of sections) {
    if (section.kind === 'container') {
      groupKey = section.containerId;
      emit({
        kind: 'chapter',
        id: section.containerId,
        number: section.containerType === 'chapter' ? section.index : null,
        name: section.name,
        bookmarkId: bookmarkIdForChapter(section.containerId),
      });
      continue;
    }
    if (section.kind === 'loose-heading') {
      groupKey = APPENDIX_BOOKMARK_ID;
      emit({
        kind: 'loose-heading',
        label: looseHeadingLabel,
        bookmarkId: APPENDIX_BOOKMARK_ID,
      });
      continue;
    }
    const groupNumber = (groupCounts.get(groupKey) ?? 0) + 1;
    groupCounts.set(groupKey, groupNumber);
    // A separator marks where one scene ends and the next begins inside a chapter - never
    // before a chapter's first scene, which its heading already opens.
    if (sceneSeparator !== null && groupNumber > 1) {
      emit({ kind: 'scene-break', text: sceneSeparator });
    }
    const bookmarkId = bookmarkFor.get(section.scene.id) ?? null;
    // Without scene names there is no heading to hang the bookmark on, so
    // choices degrade to bare text: any reference would name a scene.
    if (includeSceneNames || gamebook) {
      emit({
        kind: 'scene-heading',
        id: section.scene.id,
        number: resetSceneNumbersPerChapter ? groupNumber : section.position,
        name: gamebook && !gamebook.showNames ? '' : section.scene.name,
        bookmarkId: bookmarkId && !emitted.has(bookmarkId) ? bookmarkId : null,
        ...(gamebook?.scenePerPage ? { ownPage: true } : {}),
      });
    }
    if (bookmarkId) emitted.add(bookmarkId);
    if (section.scene.body) {
      for (const parsed of parseManuscriptMarkdown(section.scene.body)) {
        if (parsed.kind === 'bullet') emit({ kind: 'bullet', spans: toSpans(parsed) });
        else if (parsed.kind === 'ordered')
          emit({ kind: 'ordered', index: parsed.index, spans: toSpans(parsed) });
        else emit({ kind: 'paragraph', spans: toSpans(parsed) });
      }
    }
    for (const page of section.scene.pages ?? []) {
      // A page whose picture is gone stays in the story, waiting for another, but is not in the
      // manuscript: no number, no caption, and its text stays with it.
      if (!page.mediaId) continue;
      const spread = page.spread === true;
      const first = pageNumber + 1;
      pageNumber += spread ? 2 : 1;
      // What goes with the page, a line at a time: a script's lines are not one paragraph.
      const lines = (page.text ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '');
      emit({
        kind: 'page',
        id: page.id,
        label: spread
          ? `${pageWords.caption} ${first}\u2013${first + 1}`
          : `${pageWords.caption} ${first}`,
        number: first,
        spread,
        text: lines,
        image: page.mediaId ? { mediaId: page.mediaId, fit: page.fit } : null,
        placeholder: pageWords.removed,
      });
      if (!pageWords.layout || pageWords.layout === 'flow') {
        for (const line of lines) emit({ kind: 'paragraph', spans: [plainSpan(line)] });
      }
    }
    if (pageWords.musicLabel) {
      for (const music of section.scene.music ?? []) {
        const line = musicCueLine(pageWords.musicLabel, music);
        if (line) emit({ kind: 'paragraph', spans: [{ ...plainSpan(line), italic: true }] });
      }
    }
    if (pageWords.songs) {
      for (const song of sungSongsOf(section.scene.music)) {
        if (pageWords.songs.placement === 'appendix') {
          if (!appendixSongs.has(song.id)) appendixSongs.set(song.id, song);
          continue;
        }
        const once = pageWords.songs.repeat === 'first-only';
        const printedHere = songBlocks(song, song.sections, printedSongs, {
          print: pageWords.songs,
          showLabels: false,
          skipPrinted: once,
        });
        // A part sung before is not set again: the scene says which song it is, and no more.
        if (printedHere.length > 0) for (const block of printedHere) emit(block);
        else if (once) emit(songMentionBlock(song.title));
      }
    }
    for (const choice of choicesBySceneId.get(section.scene.id) ?? []) {
      if (gamebook) {
        const targetBookmarkId = bookmarkFor.get(choice.nextSceneId) ?? null;
        const targetPosition = positionOf.get(choice.nextSceneId);
        emit({
          kind: 'choice',
          id: choice.id,
          text: targetBookmarkId ? choice.text : `${choice.text} — ${gamebook.endLabel}`,
          targetSceneId: choice.nextSceneId,
          targetBookmarkId,
          targetSceneNumber: targetBookmarkId ? targetPosition : undefined,
          // Without names a reference is the scene's number: "See 12".
          targetSceneName:
            targetBookmarkId && targetPosition !== undefined
              ? gamebook.showNames
                ? (sceneNameById.get(choice.nextSceneId) ?? String(targetPosition))
                : String(targetPosition)
              : null,
          requirements: choice.requirements,
          effects: choice.effects,
        });
        continue;
      }
      emit({
        kind: 'choice',
        id: choice.id,
        text: choice.text,
        targetSceneId: choice.nextSceneId,
        targetBookmarkId: includeSceneNames ? (bookmarkFor.get(choice.nextSceneId) ?? null) : null,
        targetSceneName: includeSceneNames ? (sceneNameById.get(choice.nextSceneId) ?? null) : null,
        requirements: choice.requirements,
        effects: choice.effects,
      });
    }
  }
  if (pageWords.songs && appendixSongs.size > 0) {
    // The appendix is the work complete: every song once, whole, whatever each scene sang of it.
    emit({ kind: 'loose-heading', label: pageWords.songs.heading, bookmarkId: SONGS_BOOKMARK_ID });
    for (const song of appendixSongs.values()) {
      emit(songTitleBlock(song.title));
      for (const block of songBlocks(song, null, new Set(), {
        print: pageWords.songs,
        showLabels: true,
        skipPrinted: false,
      })) {
        emit(block);
      }
    }
  }
  return blocks;
}

/** Drops loose scene rows plus the containers and heading they would leave behind. */
export function withoutLooseSections(
  sections: ManuscriptSection[],
  chaptersById: Map<string, Pick<ManuscriptChapter, 'type'>>,
): ManuscriptSection[] {
  const kept = sections.filter(
    (section) => section.kind !== 'scene' || !isLooseScene(section.scene, chaptersById),
  );
  const usedContainers = new Set(
    kept
      .filter((s) => s.kind === 'scene')
      .map((s) => (s as { scene: ManuscriptScene }).scene.chapterId),
  );
  return kept.filter((section) => {
    if (section.kind === 'container') return usedContainers.has(section.containerId);
    if (section.kind === 'loose-heading') {
      const at = kept.indexOf(section);
      return kept.slice(at + 1).some((later) => later.kind === 'scene');
    }
    return true;
  });
}

export function groupChoices(choices: ManuscriptChoice[]): Map<string, ManuscriptChoice[]> {
  const byScene = new Map<string, ManuscriptChoice[]>();
  for (const choice of choices) {
    const list = byScene.get(choice.sceneId) ?? [];
    list.push(choice);
    byScene.set(choice.sceneId, list);
  }
  return byScene;
}
