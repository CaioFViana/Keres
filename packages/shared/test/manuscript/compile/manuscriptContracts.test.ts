import { describe, expect, it } from 'vitest';
import { ShowcaseVersionSchema } from '../../../schemas/story/PublicationSchemas';
import {
  DEFAULT_MANUSCRIPT_LABELS,
  FORMAT_META,
  MAX_MANUSCRIPT_BYTES,
  ManuscriptFormatSchema,
  ManuscriptInfoSchema,
  ManuscriptOptionsSchema,
} from '../../../manuscript/compile/manuscriptContracts';

describe('ManuscriptFormatSchema', () => {
  it('accepts every pipeline format and nothing else', () => {
    for (const format of ['docx', 'md', 'txt', 'html', 'pdf', 'epub']) {
      expect(ManuscriptFormatSchema.parse(format)).toBe(format);
    }
    expect(() => ManuscriptFormatSchema.parse('odt')).toThrow();
  });
});

describe('MAX_MANUSCRIPT_BYTES', () => {
  it('is 100 MB', () => {
    expect(MAX_MANUSCRIPT_BYTES).toBe(100 * 1024 * 1024);
  });
});

describe('FORMAT_META', () => {
  it('maps every format to its delivery metadata', () => {
    expect(FORMAT_META).toEqual({
      docx: {
        extension: 'docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      md: { extension: 'md', mimeType: 'text/markdown' },
      txt: { extension: 'txt', mimeType: 'text/plain' },
      html: { extension: 'html', mimeType: 'text/html' },
      pdf: { extension: 'pdf', mimeType: 'application/pdf' },
      epub: { extension: 'epub', mimeType: 'application/epub+zip' },
      fountain: { extension: 'fountain', mimeType: 'text/plain' },
      'screenplay-pdf': { extension: 'pdf', mimeType: 'application/pdf' },
    });
  });
});

describe('DEFAULT_MANUSCRIPT_LABELS', () => {
  it('matches the English export_manuscript_* strings', () => {
    expect(DEFAULT_MANUSCRIPT_LABELS).toEqual({
      goToPage: 'Go to page',
      goToScene: 'See',
      sceneWord: 'scene',
      looseHeading: 'Appendix',
      tocHeading: 'Contents',
      endOfExcerpt: 'end of this excerpt',
      chooseStart: 'Choose where to begin',
      beginAt: 'Begin',
      pageLabel: 'Page',
      frameLabel: 'Frame',
      mediaRemoved: 'Image removed',
      musicLabel: 'Music',
      songsHeading: 'Songs',
    });
  });
});

describe('ManuscriptOptionsSchema', () => {
  /** The device export's defaults: a publication without them reads like a default local file. */
  it('defaults the content switches', () => {
    expect(ManuscriptOptionsSchema.parse({ format: 'md' })).toEqual({
      format: 'md',
      includeCover: true,
      includeLooseScenes: false,
      includeMusicCues: false,
      includeSceneNames: false,
      includeSongs: false,
      includeToc: false,
      pageLayout: 'flow',
      pageNoun: 'page',
      resetSceneNumbers: false,
      sceneOrder: 'discovery',
      scenePerPage: false,
      songChords: false,
      songLanguage: 'sung',
      songRepeat: 'first-only',
      songsPlacement: 'appendix',
    });
  });

  it('accepts partial label overrides and caps each at 80 chars', () => {
    const parsed = ManuscriptOptionsSchema.parse({
      format: 'md',
      labels: { goToScene: 'Ver' },
    });
    expect(parsed.labels).toEqual({ goToScene: 'Ver' });
    expect(
      ManuscriptOptionsSchema.parse({ format: 'md', labels: { goToScene: 'x'.repeat(80) } }).labels,
    ).toEqual({ goToScene: 'x'.repeat(80) });
    expect(() =>
      ManuscriptOptionsSchema.parse({ format: 'md', labels: { goToScene: 'x'.repeat(81) } }),
    ).toThrow();
  });

  it('rejects unknown formats', () => {
    expect(() => ManuscriptOptionsSchema.parse({ format: 'odt' })).toThrow();
  });
});

describe('ManuscriptInfoSchema', () => {
  it('parses format and byte size', () => {
    expect(ManuscriptInfoSchema.parse({ format: 'docx', byteSize: 12 })).toEqual({
      format: 'docx',
      byteSize: 12,
    });
  });
});

describe('ShowcaseVersionSchema manuscript', () => {
  const version = {
    id: '01ARZ3NDEKTSV4RRFFQ69G5F44',
    label: 'v1',
    byteSize: 100,
    mediaIncluded: 0,
    mediaTotal: 0,
    createdAt: '2026-01-01',
  };

  it('accepts a null manuscript', () => {
    expect(ShowcaseVersionSchema.parse({ ...version, manuscript: null }).manuscript).toBeNull();
  });

  it('accepts a manuscript rendition', () => {
    expect(
      ShowcaseVersionSchema.parse({
        ...version,
        manuscript: { format: 'md', byteSize: 42 },
      }).manuscript,
    ).toEqual({ format: 'md', byteSize: 42 });
  });
});
