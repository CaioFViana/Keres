import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  StoryDocumentReadError,
  type StoryDocument,
} from '../../../manuscript/reader/storyDocument';
import {
  compileStoryDocument,
  extractStoryDocument,
} from '../../../manuscript/reader/storyDocumentPackage';
import type { CompileStoryReaderInput } from '../../../manuscript/reader/storyReader';

const scene = (
  id: string,
  name: string,
  index: number,
  body: string,
  overrides: Record<string, unknown> = {},
) => ({ id, chapterId: null, name, index, body, isDeleted: false, ...overrides });

function branchingInput(): CompileStoryReaderInput {
  return {
    storyTitle: 'The Key',
    storyType: 'branching',
    chapters: [],
    scenes: [
      scene('a', 'Hall', 1, 'You stand in the ^^hall^^, %%cold%%.', { isStart: true }),
      scene('b', 'Cellar', 2, 'Damp stone.'),
    ],
    choices: [
      { id: 'c-key', sceneId: 'a', nextSceneId: 'b', text: 'Fetch the key' },
      { id: 'c-back', sceneId: 'b', nextSceneId: 'a', text: 'Return upstairs' },
    ],
    rules: {
      items: [{ id: 'key', name: 'Brass Key' }],
      effects: [
        {
          entityType: 'Choice',
          entityId: 'c-key',
          effectType: 'itemGrant',
          itemId: 'key',
          triggerName: null,
          isDeleted: false,
        },
      ],
      groups: [],
      checks: [],
    },
  };
}

describe('compileStoryDocument', () => {
  it('round-trips a branching story with rules and effect marks', async () => {
    const compiled = await compileStoryDocument(branchingInput(), { language: 'en' });
    const { document, media } = await extractStoryDocument(compiled.bytes, 'test.zip');

    expect(document.kind).toBe('branching');
    expect(document.title).toBe('The Key');
    expect(document.start.options).toEqual([{ text: 'Begin', to: 'a' }]);
    expect(document.scenes.map((entry) => entry.id)).toContain('a');
    const hall = document.scenes.find((entry) => entry.id === 'a')!;
    expect(hall.choices).toContainEqual({ i: 'c-key', text: 'Fetch the key', to: 'b' });
    expect(hall.blocks[0]).toMatchObject({
      kind: 'paragraph',
      spans: [{ text: 'You stand in the ^^hall^^, %%cold%%.' }],
    });
    expect(document.choiceEffects['c-key']).toEqual([
      { effectType: 'itemGrant', itemId: 'key', triggerName: null },
    ]);
    expect(document.items).toEqual({ key: 'Brass Key' });
    expect(media).toEqual([]);
  });

  it('compiles a linear story in chapter order', async () => {
    const compiled = await compileStoryDocument(
      {
        storyTitle: 'A Tale',
        storyType: 'linear',
        chapters: [{ id: 'ch1', name: 'Opening', index: 1, type: 'chapter' }],
        scenes: [
          { ...scene('s1', 'First', 1, 'Once upon a time.'), chapterId: 'ch1' },
          { ...scene('s2', 'Second', 2, 'And then.'), chapterId: 'ch1' },
        ],
        choices: [],
      },
      { language: 'en' },
    );
    const { document } = await extractStoryDocument(compiled.bytes, 'test.zip');
    expect(document.kind).toBe('linear');
    expect(document.chapters).toEqual([{ id: 'ch1', name: 'Opening', number: 1 }]);
    expect(document.scenes.map((entry) => entry.id)).toEqual(['s1', 's2']);
    expect(document.scenes[0].chapterId).toBe('ch1');
  });

  it('records whether scene names are shown, and keeps them out of the start options when off', async () => {
    const input: CompileStoryReaderInput = {
      storyTitle: 'Forked',
      storyType: 'branching',
      chapters: [],
      scenes: [
        scene('a', 'Hall', 1, 'Text A.', { isStart: true }),
        scene('b', 'Cellar', 2, 'Text B.', { isStart: true }),
      ],
      choices: [],
    };

    const off = await compileStoryDocument(input, { language: 'en', includeSceneNames: false });
    expect(off.document.showSceneNames).toBe(false);
    expect(off.document.start.options.map((option) => option.text)).not.toContain('Hall');
    expect(off.document.start.options.map((option) => option.text)).not.toContain('Cellar');

    const on = await compileStoryDocument(input, { language: 'en', includeSceneNames: true });
    expect(on.document.showSceneNames).toBe(true);
    expect(on.document.start.options.map((option) => option.text)).toEqual(['Hall', 'Cellar']);

    const { document } = await extractStoryDocument(on.bytes, 'test.zip');
    expect(document.showSceneNames).toBe(true);
  });
});

describe('extractStoryDocument', () => {
  it('rejects non-zip bytes', async () => {
    await expect(extractStoryDocument(new Uint8Array([1, 2, 3]), 'nope.zip')).rejects.toMatchObject(
      { name: 'StoryDocumentReadError', reason: 'unreadable' },
    );
  });

  it('rejects a future document version', async () => {
    const zip = new JSZip();
    zip.file('document.json', JSON.stringify({ version: 2 }));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(extractStoryDocument(bytes, 'v2.zip')).rejects.toBeInstanceOf(
      StoryDocumentReadError,
    );
    await expect(extractStoryDocument(bytes, 'v2.zip')).rejects.toMatchObject({
      reason: 'unsupported_version',
    });
  });

  it('rejects undeclared media references', async () => {
    const document: StoryDocument = {
      version: 1,
      kind: 'linear',
      title: 'T',
      author: null,
      language: 'en',
      labels: {
        back: 'Back',
        path: 'Path',
        inventory: 'Inventory',
        inventoryEmpty: 'None',
        saves: 'Saves',
        save: 'Save',
        saveName: 'Name',
        load: 'Load',
        remove: 'Delete',
        autosave: 'Autosave',
        noSaves: 'None',
        notSaving: 'No',
        continueLabel: 'Continue',
        newGame: 'Start',
        restart: 'Restart',
        theEnd: 'End',
        contents: 'Contents',
        previousPage: 'Previous',
        nextPage: 'Next',
        script: 'Script',
        appearance: 'Appearance',
        theme: 'Theme',
        themeAuto: 'Auto',
        themeLight: 'Light',
        themeDark: 'Dark',
        themeSepia: 'Sepia',
        textSize: 'Size',
        stepsWord: 'steps',
        scene: 'Scene',
        journey: 'Journey',
        empty: 'Empty',
        close: 'Close',
      },
      start: { prompt: null, options: [] },
      chapters: [],
      scenes: [
        {
          id: 's1',
          number: 1,
          name: 'One',
          chapterId: null,
          blocks: [
            {
              kind: 'page',
              id: 'p1',
              label: 'Page 1',
              number: 1,
              spread: false,
              text: [],
              mediaId: 'missing',
              placeholder: 'Image removed',
            },
          ],
          choices: [],
          effects: [],
        },
      ],
      choiceRules: {},
      choiceEffects: {},
      items: {},
      cover: null,
      media: [],
    };
    const zip = new JSZip();
    zip.file('document.json', JSON.stringify(document));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(extractStoryDocument(bytes, 'bad.zip')).rejects.toMatchObject({
      reason: 'invalid_format',
    });
  });
});
