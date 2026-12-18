import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminNewsPost } from '@keres/shared';
import { NewsPage } from '@/pages/news/NewsPage';
import { changeInput, click, flush, render, submit } from '@test/helpers/react';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  publish: vi.fn(),
  setHidden: vi.fn(),
  remove: vi.fn(),
  status: vi.fn(),
  upload: vi.fn(),
  storyList: vi.fn(),
}));

vi.mock('@/api/NewsPostsApiService', () => ({ NewsPostsApiService: mocks }));
vi.mock('@/api/AdminStoryApiService', () => ({
  AdminStoryApiService: { list: (...args: unknown[]) => mocks.storyList(...args) },
}));

const author = (username: string, isAdmin: boolean) => ({
  username,
  tag: '0042',
  avatarColor: null,
  avatarIcon: null,
  isAdmin,
});

const attachment = (hash: string, caption: string | null) => ({
  hash,
  mimeType: 'image/png',
  sizeBytes: 128,
  sortOrder: 0,
  caption,
});

const post = (over: Partial<AdminNewsPost>): AdminNewsPost => ({
  id: 'n1',
  kind: 'official',
  status: 'draft',
  title: 'Launch notes',
  body: 'Body one.',
  isNsfw: false,
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
  publishedAt: null,
  isEdited: false,
  isDeleted: false,
  isHidden: false,
  referencedStoryId: 'story-1',
  referencedStoryTitle: 'My story',
  attachments: [attachment('h1', 'Banner'), attachment('h2', null)],
  author: author('root', true),
  ...over,
});

const allPosts = () => [
  post({}),
  post({
    id: 'n2',
    title: '',
    status: 'published',
    publishedAt: '2026-10-02T10:00:00.000Z',
    isNsfw: true,
    referencedStoryId: null,
    attachments: [],
  }),
  post({
    id: 'u1',
    kind: 'user',
    title: 'Teaser',
    status: 'published',
    publishedAt: '2026-10-03T10:00:00.000Z',
    isHidden: true,
    author: author('ana', false),
    attachments: [],
  }),
  post({
    id: 'u2',
    kind: 'user',
    title: 'Work in progress',
    status: 'published',
    publishedAt: '2026-10-04T10:00:00.000Z',
    author: author('ana', false),
    attachments: [],
  }),
  post({
    id: 'u3',
    kind: 'user',
    title: 'Removed post',
    status: 'published',
    publishedAt: '2026-10-05T10:00:00.000Z',
    isDeleted: true,
    author: author('ana', false),
    attachments: [],
  }),
];

const rowsOf = (container: HTMLElement) => Array.from(container.querySelectorAll('tbody tr'));

const buttonIn = (row: Element, text: string) =>
  Array.from(row.querySelectorAll('button')).find((button) => button.textContent === text);

const buttonByText = (container: HTMLElement, text: string) =>
  Array.from(container.querySelectorAll('button')).find((button) => button.textContent === text);

function fieldByLabel<T extends HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
  container: HTMLElement,
  labelText: string,
): T {
  const label = Array.from(container.querySelectorAll('label')).find((candidate) =>
    candidate.textContent?.includes(labelText),
  );
  return label!.querySelector('input, textarea, select') as T;
}

async function pickFiles(input: HTMLInputElement, files: File[]): Promise<void> {
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function imageFile(name: string, type: string, bytes: string): File {
  const file = new File([bytes], name, { type });
  Object.defineProperty(file, 'arrayBuffer', {
    configurable: true,
    value: () => Promise.resolve(new TextEncoder().encode(bytes).buffer),
  });
  return file;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue({ items: allPosts(), total: 5 });
  mocks.create.mockResolvedValue(post({ id: 'n-new' }));
  mocks.update.mockResolvedValue(post({}));
  mocks.publish.mockResolvedValue(post({ status: 'published' }));
  mocks.setHidden.mockResolvedValue(post({}));
  mocks.remove.mockResolvedValue(undefined);
  mocks.upload.mockResolvedValue(undefined);
  mocks.storyList.mockResolvedValue({
    items: [
      {
        id: 'story-9',
        title: 'Falls',
        isNsfw: false,
        isDeleted: false,
        updatedAt: '2026-10-01T10:00:00.000Z',
        ownerUserId: 'user-ana',
        ownerUsername: 'ana',
        ownerTag: '0042',
        ownerDeleted: false,
      },
    ],
    total: 1,
    page: 1,
    pageSize: 10,
  });
  vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('admin News and Timeline page', () => {
  it('lists both collections with the actions each one allows', async () => {
    const view = await render(<NewsPage />);
    await flush();

    const rows = rowsOf(view.container);
    expect(rows).toHaveLength(5);

    expect(rows[0].textContent).toContain('Launch notes');
    expect(rows[0].textContent).toContain('@root');
    expect(rows[0].textContent).toContain('News (official)');
    expect(rows[0].textContent).toContain('Draft');
    expect(rows[0].textContent).toContain('—');
    expect(buttonIn(rows[0], 'Edit')).toBeDefined();
    expect(buttonIn(rows[0], 'Publish')).toBeDefined();
    expect(buttonIn(rows[0], 'Delete')).toBeDefined();

    expect(rows[1].textContent).toContain('Untitled');
    expect(rows[1].textContent).toContain('Adults only');
    expect(rows[1].textContent).toContain('Published');
    expect(buttonIn(rows[1], 'Publish')).toBeUndefined();

    expect(rows[2].textContent).toContain('Timeline (user)');
    expect(rows[2].textContent).toContain('Hidden');
    expect(buttonIn(rows[2], 'Restore')).toBeDefined();
    expect(buttonIn(rows[2], 'Edit')).toBeUndefined();

    expect(buttonIn(rows[3], 'Hide')).toBeDefined();

    expect(rows[4].className).toBe('row-deleted');
    expect(rows[4].textContent).toContain('Deleted');
    expect(rows[4].querySelectorAll('.row-actions button')).toHaveLength(0);

    expect(view.container.textContent).toContain('5 posts');
    await view.unmount();
  });

  it('says so plainly when no post matches the filters', async () => {
    mocks.list.mockResolvedValue({ items: [], total: 0 });
    const view = await render(<NewsPage />);
    await flush();

    expect(view.container.querySelector('.empty-state')?.textContent).toBe(
      'No posts for these filters.',
    );
    await view.unmount();
  });

  it('shows the failure when the list cannot be read', async () => {
    mocks.list.mockRejectedValue(new Error('The panel is unreachable.'));
    const view = await render(<NewsPage />);
    await flush();

    expect(view.container.querySelector('.error-text')!.textContent).toContain(
      'The panel is unreachable.',
    );
    await view.unmount();
  });

  it('passes collection, status, search and deleted filters to the server', async () => {
    const view = await render(<NewsPage />);
    await flush();
    const calls = () => mocks.list.mock.calls.length;

    await changeInput(fieldByLabel(view.container, 'Collection'), 'user');
    await flush();
    expect(mocks.list.mock.calls[calls() - 1][0]).toMatchObject({ kind: 'user' });

    await changeInput(fieldByLabel(view.container, 'Status'), 'draft');
    await flush();
    expect(mocks.list.mock.calls[calls() - 1][0]).toMatchObject({ kind: 'user', status: 'draft' });

    await changeInput(fieldByLabel<HTMLTextAreaElement>(view.container, 'Search'), 'ana');
    await flush();
    expect(mocks.list.mock.calls[calls() - 1][0]).toMatchObject({ q: 'ana' });

    await click(fieldByLabel<HTMLInputElement>(view.container, 'Show deleted'));
    await flush();
    expect(mocks.list.mock.calls[calls() - 1][0]).toMatchObject({ includeDeleted: 'true' });

    const before = calls();
    await submit(view.container.querySelector('form.news-filters')!);
    await flush();
    expect(calls()).toBeGreaterThan(before);
    await view.unmount();
  });

  it('opens a post to read it without offering to edit a user post', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[2], 'Teaser')!);
    await flush();

    const modal = view.container.querySelector('.modal');
    expect(modal?.textContent).toContain('@ana');
    expect(modal?.textContent).toContain('Body one.');
    expect(modal?.querySelector('.modal-body')?.textContent).not.toContain('images');
    await click(modal!.querySelector('.modal-head button')!);
    await flush();
    expect(view.container.querySelector('.modal')).toBeNull();
    await view.unmount();
  });

  it('opens an official post with its image count, and an untitled one by its fallback title', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[0], 'Launch notes')!);
    await flush();
    let modal = view.container.querySelector('.modal');
    expect(modal?.textContent).toContain('@root');
    expect(modal?.textContent).toContain('News (official)');
    expect(modal?.textContent).toContain('2 images');
    await click(modal!.querySelector('.modal-head button')!);
    await flush();

    await click(buttonIn(rowsOf(view.container)[1], 'Untitled')!);
    await flush();
    modal = view.container.querySelector('.modal');
    expect(modal?.querySelector('h3')?.textContent).toBe('Untitled');
    await view.unmount();
  });

  it('publishes an official draft and reloads', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[0], 'Publish')!);
    await flush();

    expect(mocks.publish).toHaveBeenCalledWith('n1');
    expect(mocks.list.mock.calls.length).toBeGreaterThanOrEqual(2);
    await view.unmount();
  });

  it('reports a refused publication in a notice instead of failing silently', async () => {
    mocks.publish.mockRejectedValue(new Error('A draft needs a body.'));
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[0], 'Publish')!);
    await flush();

    expect(view.container.querySelector('.modal')?.textContent).toContain('A draft needs a body.');
    await view.unmount();
  });

  it('hides a visible user post and restores a hidden one', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[3], 'Hide')!);
    await flush();
    expect(mocks.setHidden).toHaveBeenCalledWith('u2', true);

    await click(buttonIn(rowsOf(view.container)[2], 'Restore')!);
    await flush();
    expect(mocks.setHidden).toHaveBeenCalledWith('u1', false);
    await view.unmount();
  });

  it('reports a refused moderation in a notice', async () => {
    mocks.setHidden.mockRejectedValue(new Error('Moderation refused.'));
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[3], 'Hide')!);
    await flush();

    expect(view.container.querySelector('.modal')?.textContent).toContain('Moderation refused.');
    await view.unmount();
  });

  it('deletes only after confirmation, and reports a refusal', async () => {
    const view = await render(<NewsPage />);
    await flush();

    vi.stubGlobal('confirm', vi.fn().mockReturnValue(false));
    await click(buttonIn(rowsOf(view.container)[0], 'Delete')!);
    await flush();
    expect(mocks.remove).not.toHaveBeenCalled();

    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
    await click(buttonIn(rowsOf(view.container)[0], 'Delete')!);
    await flush();
    expect(mocks.remove).toHaveBeenCalledWith('n1');

    mocks.remove.mockRejectedValue(new Error('Delete refused.'));
    await click(buttonIn(rowsOf(view.container)[0], 'Delete')!);
    await flush();
    expect(view.container.querySelector('.modal')?.textContent).toContain('Delete refused.');
    await view.unmount();
  });

  it('creates an official post with its story reference and adults-only flag', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    expect(form).not.toBeNull();

    await changeInput(fieldByLabel<HTMLInputElement>(form, 'Title'), 'Release day');
    await changeInput(fieldByLabel<HTMLTextAreaElement>(form, 'Body'), 'It is out.');
    // The referenced story is picked by searching its title/@owner, never by pasting an id.
    const searchInput = form.querySelector<HTMLInputElement>(
      'input[placeholder="Search by title or @owner"]',
    )!;
    await changeInput(searchInput, 'fal');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await flush();
    expect(mocks.storyList).toHaveBeenCalledWith(
      expect.objectContaining({ search: 'fal', page: 1 }),
    );
    const option = buttonByText(form, 'Falls (@ana#0042)')!;
    expect(option).not.toBeNull();
    await act(async () => {
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await flush();
    expect(form.textContent).toContain('Falls (@ana#0042)');
    await click(fieldByLabel<HTMLInputElement>(form, 'Adults only'));

    await submit(form);
    await flush();

    expect(mocks.create).toHaveBeenCalledWith({
      title: 'Release day',
      body: 'It is out.',
      referencedStoryId: 'story-9',
      isNsfw: true,
      attachments: [],
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(view.container.querySelector('.modal')).toBeNull();
    await view.unmount();
  });

  it('closes the story results when the click lands outside the picker', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    const searchInput = form.querySelector<HTMLInputElement>(
      'input[placeholder="Search by title or @owner"]',
    )!;
    await changeInput(searchInput, 'fal');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await flush();
    expect(buttonByText(form, 'Falls (@ana#0042)')).not.toBeNull();

    // A click on the modal's dead area takes no focus, so blur alone would leave the list open.
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await flush();
    expect(buttonByText(form, 'Falls (@ana#0042)')).toBeUndefined();
    await view.unmount();
  });

  it('hashes a picked image, uploads its bytes after saving, and keeps its caption', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    const fileInput = form.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = imageFile('cover.png', 'image/png', 'abc');

    await pickFiles(fileInput, [file]);
    await flush();
    // The picked file is named, not only typed: the caption is the admin's own words.
    expect(form.textContent).toContain('cover.png');
    expect(form.textContent).toContain('image/png');

    const caption = form.querySelector<HTMLInputElement>('input[placeholder="Caption"]')!;
    await changeInput(caption, ' Cover ');

    await changeInput(fieldByLabel<HTMLInputElement>(form, 'Title'), 'With art');
    await changeInput(fieldByLabel<HTMLTextAreaElement>(form, 'Body'), 'Look.');
    await submit(form);
    await flush();

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          {
            hash: '900150983cd24fb0d6963f7d28e17f72',
            mimeType: 'image/png',
            sizeBytes: 3,
            sortOrder: 0,
            caption: 'Cover',
          },
        ],
      }),
    );
    expect(mocks.upload).toHaveBeenCalledWith('n-new', '900150983cd24fb0d6963f7d28e17f72', file);
    await view.unmount();
  });

  it('refuses a non-image pick and lets a picked image be taken back', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    const fileInput = form.querySelector<HTMLInputElement>('input[type="file"]')!;

    await pickFiles(fileInput, [imageFile('notes.txt', 'text/plain', 'hi')]);
    await flush();
    expect(view.container.querySelector('.error-text')?.textContent).toContain('raster images');

    await pickFiles(fileInput, [imageFile('cover.png', 'image/png', 'abc')]);
    await flush();
    expect(form.textContent).toContain('image/png');

    await click(buttonByText(form, 'Remove')!);
    await flush();
    expect(form.textContent).not.toContain('image/png');
    expect(form.textContent).not.toContain('cover.png');
    await view.unmount();
  });

  it('edits an official post in place, keeping images already on the server unuploaded', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[0], 'Edit')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    expect(view.container.querySelector('.modal h3')?.textContent).toBe('Edit official post');
    expect(fieldByLabel<HTMLInputElement>(form, 'Title').value).toBe('Launch notes');
    // The already-referenced story shows by its title, its id nowhere in the field.
    expect(form.textContent).toContain('My story');
    expect(form.textContent).toContain('image/png');
    // An image already on the server has no file name; its hash prefix stands in for one.
    expect(form.textContent).toContain('h1…');

    const captions = form.querySelectorAll<HTMLInputElement>('input[placeholder="Caption"]');
    expect(captions[0].value).toBe('Banner');
    expect(captions[1].value).toBe('');
    await changeInput(captions[1], 'Second art');

    await changeInput(fieldByLabel<HTMLInputElement>(form, 'Title'), 'Launch notes, soon');
    await submit(form);
    await flush();

    expect(mocks.update).toHaveBeenCalledWith(
      'n1',
      expect.objectContaining({
        title: 'Launch notes, soon',
        attachments: [
          { hash: 'h1', mimeType: 'image/png', sizeBytes: 128, sortOrder: 0, caption: 'Banner' },
          {
            hash: 'h2',
            mimeType: 'image/png',
            sizeBytes: 128,
            sortOrder: 1,
            caption: 'Second art',
          },
        ],
      }),
    );
    expect(mocks.upload).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('clears a marked story back to no reference with its clear button', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[0], 'Edit')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    await click(form.querySelector<HTMLButtonElement>('button[aria-label="No referenced story"]')!);

    await submit(form);
    await flush();

    expect(mocks.update).toHaveBeenCalledWith(
      'n1',
      expect.objectContaining({ referencedStoryId: null }),
    );
    await view.unmount();
  });

  it('sends no caption for a newly picked image left without one', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    await pickFiles(form.querySelector<HTMLInputElement>('input[type="file"]')!, [
      imageFile('cover.png', 'image/png', 'abc'),
    ]);
    await flush();

    await submit(form);
    await flush();

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          {
            hash: '900150983cd24fb0d6963f7d28e17f72',
            mimeType: 'image/png',
            sizeBytes: 3,
            sortOrder: 0,
            caption: null,
          },
        ],
      }),
    );
    await view.unmount();
  });

  it('ignores an empty file pick', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    const fileInput = form.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(fileInput, 'files', { configurable: true, value: null });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();

    expect(form.textContent).not.toContain('image/png');
    expect(view.container.querySelector('.error-text')).toBeNull();
    await view.unmount();
  });

  it('names an untitled post by its fallback in the delete confirmation', async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonIn(rowsOf(view.container)[1], 'Delete')!);
    await flush();

    expect(confirm.mock.calls[0][0]).toContain('Untitled');
    expect(mocks.remove).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('answers with the generic notices when a failure carries no message', async () => {
    const view = await render(<NewsPage />);
    await flush();

    mocks.publish.mockRejectedValue('boom');
    await click(buttonIn(rowsOf(view.container)[0], 'Publish')!);
    await flush();
    expect(view.container.querySelector('.modal')?.textContent).toContain('Save failed.');
    await click(view.container.querySelector('.modal-head button')!);
    await flush();

    mocks.setHidden.mockRejectedValue('boom');
    await click(buttonIn(rowsOf(view.container)[3], 'Hide')!);
    await flush();
    expect(view.container.querySelector('.modal')?.textContent).toContain('Save failed.');
    await click(view.container.querySelector('.modal-head button')!);
    await flush();

    mocks.remove.mockRejectedValue('boom');
    await click(buttonIn(rowsOf(view.container)[0], 'Delete')!);
    await flush();
    expect(view.container.querySelector('.modal')?.textContent).toContain('Delete failed.');
    await click(view.container.querySelector('.modal-head button')!);
    await flush();

    mocks.create.mockRejectedValue('boom');
    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    await submit(view.container.querySelector<HTMLFormElement>('.modal form')!);
    await flush();
    expect(view.container.querySelector('.error-text')?.textContent).toBe('Save failed.');
    await view.unmount();
  });

  it('shows a refused save and keeps the editor open', async () => {
    mocks.create.mockRejectedValue(new Error('Title too long.'));
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    const form = view.container.querySelector<HTMLFormElement>('.modal form')!;
    await submit(form);
    await flush();

    expect(view.container.querySelector('.error-text')!.textContent).toBe('Title too long.');
    expect(view.container.querySelector('.modal form')).not.toBeNull();
    await view.unmount();
  });

  it('cancels an edition without saving', async () => {
    const view = await render(<NewsPage />);
    await flush();

    await click(buttonByText(view.container, 'New official post')!);
    await flush();
    await click(buttonByText(view.container, 'Cancel')!);
    await flush();

    expect(mocks.create).not.toHaveBeenCalled();
    expect(view.container.querySelector('.modal')).toBeNull();
    await view.unmount();
  });
});
