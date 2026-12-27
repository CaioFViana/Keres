import type { ManuscriptImage } from '../../images/imageInfo';
import type { PageLayout } from '../pageFormat';
import type { SongPrint } from '../songPrint';

/** The minimum the pipeline needs to know about a choice. */
export interface ManuscriptChoice {
  id: string;
  sceneId: string;
  nextSceneId: string;
  text: string;
  /**
   * Pre-rendered requirement lines derived from the choice's check groups (localized by
   * the caller, which owns names and locale). Absent or empty when the choice is open.
   */
  requirements?: string[];
  /** Pre-rendered effect lines for taking this choice; absent or empty when it changes nothing. */
  effects?: string[];
}

export type CompiledSpan = {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
};

/** A page's picture as it is placed: which one, and how it sits in its frame. */
export type CompiledPageImage = { mediaId: string; fit: 'contain' | 'cover' };

export type CompiledBlock =
  | { kind: 'title'; text: string }
  | { kind: 'subtitle'; text: string }
  | { kind: 'chapter'; id: string; number: number | null; name: string; bookmarkId: string }
  | {
      kind: 'scene-heading';
      id: string;
      number: number;
      name: string;
      /** Null when this scene already contributed its bookmark (route loops). */
      bookmarkId: string | null;
      /**
       * Set when the gamebook gives every scene a page of its own in the paged formats (PDF, Word).
       */
      ownPage?: boolean;
    }
  | { kind: 'loose-heading'; label: string; bookmarkId: string }
  | { kind: 'paragraph'; spans: CompiledSpan[] }
  /** One bulleted list item; consecutive items group into one list per renderer. */
  | { kind: 'bullet'; spans: CompiledSpan[] }
  /** One numbered list item; renderers number consecutive items from 1. */
  | { kind: 'ordered'; index: number; spans: CompiledSpan[] }
  /** Between two scenes of one chapter, when a separator is asked for: drawn centered. */
  | { kind: 'scene-break'; text: string }
  /**
   * One page of a comic or frame of a storyboard: its caption and its picture. `image` is `null` when
   * the picture is gone, and `placeholder` says so in its place. The page's text follows as paragraphs.
   */
  | {
      kind: 'page';
      id: string;
      label: string;
      /** The page number (the first of two for a double-page spread, which takes both). */
      number: number;
      /** A double-page spread: one picture over two pages. */
      spread: boolean;
      /** What goes with the page, a line at a time; the flow layout also writes them as the paragraphs that follow. */
      text: string[];
      image: CompiledPageImage | null;
      placeholder: string;
    }
  | {
      kind: 'choice';
      id: string;
      text: string;
      targetSceneId: string;
      /** Null when the target is not part of this export: render name-only, no reference. */
      targetBookmarkId: string | null;
      targetSceneName: string | null;
      /** A gamebook's number for the target scene: the paged formats say it beside the page ("page 12, scene 7"). */
      targetSceneNumber?: number;
      /** Requirement lines carried from the choice input; renderers draw one sub-line each. */
      requirements?: string[];
      /** Effect lines carried from the choice input; renderers draw one sub-line each. */
      effects?: string[];
    };

export type CompiledManuscript = {
  title: string;
  blocks: CompiledBlock[];
  /** The pictures the `page` blocks point at, by `mediaId`. A page whose picture is absent here is a placeholder. */
  images?: Record<string, ManuscriptImage>;
  /** Width over height of the frame pictures are shown in; absent is the comic-book page's. */
  pageAspect?: number;
  /** How the pages are laid out; absent is a flow. */
  pageLayout?: PageLayout;
  /** The cover: a key into `images`. It comes first in the formats that carry pictures. */
  cover?: string;
};

/** Word bookmark names start with a letter, hold no spaces and stay under 40 chars. */
export function bookmarkIdForScene(sceneId: string): string {
  return `scene-${sceneId.replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 40);
}

/** Chapter bookmarks share the constraints; the prefix keeps them collision-free. */
export function bookmarkIdForChapter(chapterId: string): string {
  return `chapter-${chapterId.replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 40);
}

/** A scene heading's text: the number, and the name when the export shows names. */
export function sceneHeadingLabel(block: { number: number; name: string }): string {
  return block.name === '' ? String(block.number) : `${block.number}. ${block.name}`;
}

/** The appendix bookmark: at most one loose section exists per manuscript. */
export const APPENDIX_BOOKMARK_ID = 'appendix';

/**
 * The words and choices a scene's extras carry: a page's caption ("Page"), the stand-in for a
 * missing picture, when set the label the scene's music is written under (it is left out
 * otherwise) and, when set, how the songs the scenes sing are printed (none are otherwise).
 */
export type PageWords = {
  caption: string;
  removed: string;
  /** `flow` (the default) writes a page's text as the paragraphs after it; the other layouts keep it in the page. */
  layout?: PageLayout;
  musicLabel?: string;
  songs?: SongPrint;
};

/** One clickable index line: chapters and the appendix at level 0, scenes at 1. */
export type ManuscriptTocEntry = { level: 0 | 1; text: string; bookmarkId: string };

/**
 * The index over compiled blocks, in document order. Repeat visits in a
 * looping route resolve to the scene's first bookmark, like choices do;
 * without scene names there are no scene blocks, so chapters stand alone.
 */
export function manuscriptTocEntries(blocks: CompiledBlock[]): ManuscriptTocEntry[] {
  const sceneBookmark = new Map<string, string>();
  for (const block of blocks) {
    if (block.kind === 'scene-heading' && block.bookmarkId !== null) {
      if (!sceneBookmark.has(block.id)) sceneBookmark.set(block.id, block.bookmarkId);
    }
  }
  const entries: ManuscriptTocEntry[] = [];
  for (const block of blocks) {
    if (block.kind === 'chapter') {
      entries.push({
        level: 0,
        text: block.number === null ? block.name : `${block.number}. ${block.name}`,
        bookmarkId: block.bookmarkId,
      });
    } else if (block.kind === 'loose-heading') {
      entries.push({ level: 0, text: block.label, bookmarkId: block.bookmarkId });
    } else if (block.kind === 'scene-heading') {
      const target = block.bookmarkId ?? sceneBookmark.get(block.id) ?? null;
      if (target !== null)
        entries.push({ level: 1, text: sceneHeadingLabel(block), bookmarkId: target });
    }
  }
  return entries;
}

/**
 * Writer flags shared by the renderers; each reads the ones its format can honor and ignores the
 * rest (plain text reads none). Every one defaults to the renderer's own long-standing look.
 */
export type ManuscriptRenderOptions = {
  /** Clickable index after the title block. Defaults to off. */
  includeToc?: boolean;
  /** First-line indents, or blocks separated by space. */
  paragraphStyle?: 'indent' | 'block';
  /** Body size in points. */
  fontSize?: number;
  /** Line height as a multiple of the body size. */
  lineSpacing?: number;
  /** Body face (DOCX, HTML, EPUB); the PDF is always set in Times. */
  fontFamily?: 'serif' | 'sans';
  /** Page geometry (PDF). */
  pageSize?: 'a4' | '6x9';
  /** How a comic's pages are laid out; a PDF of spreads is set on landscape sheets, one opening to a sheet. */
  pageLayout?: PageLayout;
};
