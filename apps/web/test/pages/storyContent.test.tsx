import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminStoryApiService } from '@/api/AdminStoryApiService';
import { StoryContent } from '@/pages/stories/components/StoryContent';
import { click, flush, render } from '@test/helpers/react';

vi.mock('@/api/AdminStoryApiService', () => ({
  AdminStoryApiService: {
    media: vi.fn(),
    boards: vi.fn(),
    sketches: vi.fn(),
    locationMaps: vi.fn(),
    blob: vi.fn(),
    entityTypes: vi.fn(),
    entities: vi.fn(),
  },
}));

const story = {
  id: 'story-1',
  title: 'A Queda',
  isNsfw: true,
  isDeleted: false,
  updatedAt: new Date().toISOString(),
  ownerUserId: 'user-1',
  ownerUsername: 'ana',
  ownerTag: 'ana#1',
  ownerDeleted: false,
} as const;

const mediaItem = {
  id: 'media-1',
  fileName: 'retrato.png',
  title: 'Retrato',
  mediaType: 'image',
  mimeType: 'image/png',
  sizeBytes: 12,
  hash: 'a'.repeat(32),
  sourceUrl: null,
  extraNotes: 'rascunho',
  isFavorite: false,
  updatedAt: new Date().toISOString(),
};

const boardRow = {
  id: 'board-1',
  name: 'Relações',
  description: null,
  updatedAt: new Date().toISOString(),
  summary: {
    nodeCount: 1,
    edgeCount: 0,
    entityPins: [{ entityType: 'Character', entityId: 'char-1', label: 'Herói', note: null }],
    notes: [],
    edgeLabels: [],
  },
};

const mapRow = {
  id: 'map-1',
  name: 'Reino',
  description: null,
  updatedAt: new Date().toISOString(),
  summary: {
    imageCount: 1,
    nodeCount: 0,
    baseGalleryIds: ['media-1'],
    locationIds: [],
    markers: [{ title: 'Tesouro', note: 'atrás da porta' }],
    relationTexts: [],
  },
};

const sketchRow = {
  id: 'sketch-1',
  name: 'Planta baixa',
  description: null,
  updatedAt: new Date().toISOString(),
  summary: {
    layerCount: 2,
    strokeCount: 5,
    fillCount: 1,
    overlayCount: 1,
    kinds: { sketch: 1 },
    texts: ['Entrada secreta'],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(AdminStoryApiService.media).mockResolvedValue([mediaItem]);
  vi.mocked(AdminStoryApiService.boards).mockResolvedValue([boardRow]);
  vi.mocked(AdminStoryApiService.sketches).mockResolvedValue([sketchRow]);
  vi.mocked(AdminStoryApiService.locationMaps).mockResolvedValue([mapRow]);
  vi.mocked(AdminStoryApiService.blob).mockResolvedValue(
    new Blob(['bytes'], { type: 'image/png' }),
  );
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

async function open() {
  const view = await render(<StoryContent story={{ ...story }} />);
  await click(view.container.querySelector('button')!);
  await flush();
  return view;
}

describe('StoryContent moderation viewer', () => {
  it('loads at once when the list row asked for it, with no second button to press', async () => {
    const view = await render(<StoryContent story={{ ...story }} autoOpen />);
    await flush();

    expect(AdminStoryApiService.media).toHaveBeenCalledWith('story-1');
    expect(view.container.textContent).toContain('Retrato');
    await view.unmount();
  });

  it('loads media, boards and maps in parallel when opened', async () => {
    const view = await open();

    expect(AdminStoryApiService.media).toHaveBeenCalledWith('story-1');
    expect(AdminStoryApiService.boards).toHaveBeenCalledWith('story-1');
    expect(AdminStoryApiService.sketches).toHaveBeenCalledWith('story-1');
    expect(AdminStoryApiService.locationMaps).toHaveBeenCalledWith('story-1');
    expect(view.container.textContent).toContain('Retrato');
    await view.unmount();
  });

  it('previews the image bytes behind the story hash', async () => {
    const view = await open();
    await flush();

    const img = view.container.querySelector('img');
    expect(AdminStoryApiService.blob).toHaveBeenCalledWith('story-1', mediaItem.hash);
    expect(img?.getAttribute('src')).toBe('blob:preview');
    await view.unmount();
  });

  it('switches to the board and map summaries', async () => {
    const view = await open();
    const tabs = Array.from(view.container.querySelectorAll('[role="tab"]'));

    await click(tabs.find((tab) => tab.textContent === 'Boards')!);
    await flush();
    expect(view.container.textContent).toContain('Herói');

    await click(tabs.find((tab) => tab.textContent === 'Sketches')!);
    await flush();
    expect(view.container.textContent).toContain('Planta baixa');
    expect(view.container.textContent).toContain('2 layers · 5 strokes · 1 fills · 1 objects');
    expect(view.container.textContent).toContain('Entrada secreta');

    await click(tabs.find((tab) => tab.textContent === 'Maps')!);
    await flush();
    expect(view.container.textContent).toContain('Tesouro');
    await view.unmount();
  });

  it('shows empty states when the story stores nothing yet', async () => {
    vi.mocked(AdminStoryApiService.media).mockResolvedValue([]);
    vi.mocked(AdminStoryApiService.boards).mockResolvedValue([]);
    vi.mocked(AdminStoryApiService.sketches).mockResolvedValue([]);
    vi.mocked(AdminStoryApiService.locationMaps).mockResolvedValue([]);

    const view = await open();

    expect(view.container.textContent).toContain('No media files.');
    await view.unmount();
  });

  it('shows the failure instead of an empty viewer', async () => {
    vi.mocked(AdminStoryApiService.media).mockRejectedValue(new Error('No acesso.'));

    const view = await open();

    expect(view.container.textContent).toContain('No acesso.');
    await view.unmount();
  });

  it('browses raw entity rows on the entities tab', async () => {
    vi.mocked(AdminStoryApiService.entityTypes).mockResolvedValue([
      { entityType: 'Character', liveCount: 1 },
      { entityType: 'Note', liveCount: 0 },
    ]);
    vi.mocked(AdminStoryApiService.entities).mockResolvedValue({
      items: [{ id: 'char-1', name: 'Herói', description: 'protagonista', _displayName: 'Herói' }],
      total: 1,
      page: 1,
      pageSize: 25,
    });

    const view = await open();
    const tabs = Array.from(view.container.querySelectorAll('[role="tab"]'));
    await click(tabs.find((tab) => tab.textContent === 'Entities')!);
    await flush();
    await flush();

    expect(AdminStoryApiService.entityTypes).toHaveBeenCalledWith('story-1');
    expect(AdminStoryApiService.entities).toHaveBeenCalledWith('story-1', 'Character', 1);
    expect(view.container.textContent).toContain('Character (1)');
    expect(view.container.textContent).toContain('Herói');
    expect(view.container.textContent).toContain('protagonista');
    // The summary names the row and shows its id at once - no opening it to learn what it is -
    // and the resolved name is not repeated as a raw field inside.
    const summary = view.container.querySelector('summary');
    expect(summary?.textContent).toContain('Herói');
    expect(summary?.textContent).toContain('char-1');
    expect(view.container.textContent).not.toContain('_displayName');
    await view.unmount();
  });

  it('names a row by the words it carries when it has no name, rather than by its id', async () => {
    vi.mocked(AdminStoryApiService.entityTypes).mockResolvedValue([
      { entityType: 'Choice', liveCount: 1 },
    ]);
    vi.mocked(AdminStoryApiService.entities).mockResolvedValue({
      items: [{ id: '01HZ-CHOICE', text: 'Let go and fall' }],
      total: 1,
      page: 1,
      pageSize: 25,
    });

    const view = await open();
    const tabs = Array.from(view.container.querySelectorAll('[role="tab"]'));
    await click(tabs.find((tab) => tab.textContent === 'Entities')!);
    await flush();
    await flush();

    expect(view.container.querySelector('summary')?.textContent).toBe(
      'Let go and fall 01HZ-CHOICE',
    );
    await view.unmount();
  });

  it('advances entity pages through the pagination controls', async () => {
    vi.mocked(AdminStoryApiService.entityTypes).mockResolvedValue([
      { entityType: 'OperationLog', liveCount: 3 },
    ]);
    vi.mocked(AdminStoryApiService.entities).mockImplementation(async (_story, _type, page) => ({
      items: [{ id: `op-${page}` }],
      total: 3,
      page: page ?? 1,
      pageSize: 2,
    }));

    const view = await open();
    const tabs = Array.from(view.container.querySelectorAll('[role="tab"]'));
    await click(tabs.find((tab) => tab.textContent === 'Entities')!);
    await flush();
    await flush();

    expect(view.container.textContent).toContain('Page 1 of 2 (3 total)');
    const next = Array.from(view.container.querySelectorAll('.pagination button')).find(
      (button) => button.textContent === 'Next',
    )!;
    await click(next);
    await flush();
    await flush();

    expect(AdminStoryApiService.entities).toHaveBeenLastCalledWith('story-1', 'OperationLog', 2);
    expect(view.container.textContent).toContain('Page 2 of 2 (3 total)');
    await view.unmount();
  });
});
