import { describe, expect, it } from 'vitest';
import {
  compileStoryDocument,
  extractStoryDocument,
} from '../../../manuscript/reader/storyDocumentPackage';
import {
  applyDocumentEffects,
  documentChoiceAvailable,
  emptyDocumentReadingState,
  enterDocumentScene,
  replayDocumentSteps,
} from '../../../manuscript/reader/storyDocumentSimulation';
import type { CompileStoryReaderInput } from '../../../manuscript/reader/storyReader';

const scene = (
  id: string,
  name: string,
  index: number,
  body: string,
  overrides: Record<string, unknown> = {},
) => ({ id, chapterId: null, name, index, body, isDeleted: false, ...overrides });

async function keyDocument() {
  const input: CompileStoryReaderInput = {
    storyTitle: 'The Key',
    storyType: 'branching',
    chapters: [],
    scenes: [
      scene('a', 'Hall', 1, 'You stand in the hall.', { isStart: true }),
      scene('b', 'Cellar', 2, 'Damp stone.'),
      scene('c', 'Vault', 3, 'Gold, everywhere.'),
    ],
    choices: [
      { id: 'c-key', sceneId: 'a', nextSceneId: 'b', text: 'Fetch the key' },
      { id: 'c-door', sceneId: 'a', nextSceneId: 'c', text: 'Open the locked door' },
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
      groups: [{ id: 'g-door', choiceId: 'c-door', combinator: 'AND', isDeleted: false }],
      checks: [
        {
          groupId: 'g-door',
          mode: 'enable',
          type: 'inventory',
          sceneId: null,
          minVisits: null,
          itemId: 'key',
          itemPresence: 'has',
          triggerName: null,
          triggerState: null,
          isDeleted: false,
        },
      ],
    },
  };
  const compiled = await compileStoryDocument(input, { language: 'en' });
  return (await extractStoryDocument(compiled.bytes, 'test.zip')).document;
}

describe('storyDocumentSimulation', () => {
  it('gates a choice on inventory, granted by an effect', async () => {
    const document = await keyDocument();
    const start = emptyDocumentReadingState();
    expect(documentChoiceAvailable(document, 'c-door', start)).toBe(false);
    expect(documentChoiceAvailable(document, 'c-key', start)).toBe(true);

    const granted = applyDocumentEffects(
      start,
      'Choice',
      'c-key',
      document.choiceEffects['c-key'] ?? [],
    );
    expect(granted.inventory).toEqual(['key']);
    expect(documentChoiceAvailable(document, 'c-door', granted)).toBe(true);
  });

  it('counts visits on scene entry and replays a saved path', async () => {
    const document = await keyDocument();
    const entered = enterDocumentScene(emptyDocumentReadingState(), 'a', []);
    expect(entered.visits).toEqual({ a: 1 });

    const replayed = replayDocumentSteps(document, [
      { s: 'a', c: null },
      { s: 'b', c: 'c-key' },
    ]);
    expect(replayed?.visits).toEqual({ a: 1, b: 1 });
    expect(replayed?.inventory).toEqual(['key']);
    expect(replayDocumentSteps(document, [{ s: 'nowhere', c: null }])).toBeNull();
  });
});
