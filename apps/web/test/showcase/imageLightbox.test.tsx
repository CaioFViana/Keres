import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { NewsPostAttachment, NewsPostSummary } from '@keres/shared';
import { ShowcaseAuthProvider } from '@/showcase/auth/ShowcaseAuthProvider';
import { PostCard, PostImage } from '@/showcase/components/PostCard';
import { clampScale, MAX_SCALE, zoomAroundPoint } from '@/showcase/components/ImageLightbox';
import { click, flush, render } from '@test/helpers/react';

const mocks = vi.hoisted(() => ({
  fetchPostMediaObjectUrl: vi.fn(),
}));

vi.mock('@/showcase/api/showcaseApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/showcase/api/showcaseApi')>();
  return { ...actual, fetchPostMediaObjectUrl: mocks.fetchPostMediaObjectUrl };
});

const attachment: NewsPostAttachment = {
  hash: '0123456789abcdef0123456789abcdef',
  mimeType: 'image/png',
  sizeBytes: 10,
  sortOrder: 0,
  caption: null,
};

const dispatch = async (element: Element, event: Event) => {
  await act(async () => {
    element.dispatchEvent(event);
  });
};

// jsdom has no PointerEvent constructor: a MouseEvent of the pointer type plus a defined
// pointerId is what React's synthetic pointer handlers read.
const pointer = (type: string, pointerId: number, x: number, y: number): Event => {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
};

const mockBackdropRect = (dialog: HTMLElement) => {
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 1000,
    bottom: 800,
    width: 1000,
    height: 800,
    toJSON: () => ({}),
  } as DOMRect);
};

const translateOf = (): [number, number] => {
  const img = document.querySelector<HTMLImageElement>('.image-lightbox-image');
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(img?.style.transform ?? '');
  return match ? [Number(match[1]), Number(match[2])] : [0, 0];
};

// The viewer renders through a portal on the body, outside the tested tree.
const scaleOf = (): number => {
  const img = document.querySelector<HTMLImageElement>('.image-lightbox-image');
  const match = /scale\(([-\d.]+)\)/.exec(img?.style.transform ?? '');
  return match ? Number(match[1]) : 0;
};

describe('zoom maths', () => {
  it('clamps the scale to what the viewer allows', () => {
    expect(clampScale(0.5)).toBe(1);
    expect(clampScale(99)).toBe(MAX_SCALE);
  });

  it('keeps the image point under the focus fixed while zooming', () => {
    const zoomed = zoomAroundPoint({ scale: 1, x: 0, y: 0 }, { x: 100, y: 50 }, 2);
    // The point that sat under the focus at fit size still renders under it, zoomed.
    expect(zoomed.x + zoomed.scale * 100).toBe(100);
    expect(zoomed.y + zoomed.scale * 50).toBe(50);
  });

  it('keeps the transform when zooming to the scale already shown', () => {
    const current = { scale: 2, x: 5, y: 5 };
    expect(zoomAroundPoint(current, { x: 100, y: 50 }, 2)).toBe(current);
  });
});

describe('post image viewer', () => {
  it('opens the image in full screen on tap, zooms on the wheel and closes on Escape', async () => {
    const view = await render(
      <PostImage postId="post-1" attachment={attachment} isNsfw={false} alt="Cover" />,
    );
    await flush();

    const trigger = view.container.querySelector<HTMLButtonElement>('.post-image-trigger');
    expect(trigger).not.toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await click(trigger!);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.querySelector('img')?.getAttribute('src')).toContain(attachment.hash);
    expect(scaleOf()).toBe(1);

    await dispatch(
      dialog!,
      new WheelEvent('wheel', { deltaY: -240, bubbles: true, cancelable: true }),
    );
    expect(scaleOf()).toBeGreaterThan(1);

    await dispatch(dialog!, new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(scaleOf()).toBe(1);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await view.unmount();
  });

  it('closes only on a click outside the image, so a click on it cannot eat the zoom', async () => {
    const view = await render(
      <PostImage postId="post-1" attachment={attachment} isNsfw={false} alt="Cover" />,
    );
    await flush();
    await click(view.container.querySelector('.post-image-trigger')!);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const img = dialog.querySelector('img')!;
    vi.spyOn(img, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 200,
      bottom: 200,
      width: 200,
      height: 200,
      toJSON: () => ({}),
    } as DOMRect);

    // Inside the image: stays open (a double-click's first click lands here too).
    await dispatch(dialog, new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 100 }));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    // On the backdrop around it: closes.
    await dispatch(dialog, new MouseEvent('click', { bubbles: true, clientX: 500, clientY: 500 }));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await view.unmount();
  });

  it('drags a zoomed image, ignores dragging at fit size, and closes from its button', async () => {
    const view = await render(
      <PostImage postId="post-1" attachment={attachment} isNsfw={false} alt="Cover" />,
    );
    await flush();
    await click(view.container.querySelector('.post-image-trigger')!);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    mockBackdropRect(dialog);

    // At fit size a drag moves nothing: the whole image is already showing.
    await dispatch(dialog, pointer('pointerdown', 1, 500, 400));
    await dispatch(dialog, pointer('pointermove', 1, 560, 440));
    expect(translateOf()).toEqual([0, 0]);
    await dispatch(dialog, pointer('pointerup', 1, 560, 440));

    // A move from a pointer that never went down is ignored.
    await dispatch(dialog, pointer('pointermove', 99, 600, 400));
    expect(scaleOf()).toBe(1);

    // Zoomed, the same drag pans the image by the pointer's travel.
    await dispatch(
      dialog,
      new MouseEvent('dblclick', { bubbles: true, clientX: 500, clientY: 400 }),
    );
    expect(scaleOf()).toBe(2.5);
    await dispatch(dialog, pointer('pointerdown', 1, 500, 400));
    await dispatch(dialog, pointer('pointermove', 1, 550, 430));
    expect(translateOf()).toEqual([50, 30]);
    await dispatch(dialog, pointer('pointerup', 1, 550, 430));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    await click(dialog.querySelector('.image-lightbox-close')!);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await view.unmount();
  });

  it('pinches to zoom between two pointers', async () => {
    const view = await render(
      <PostImage postId="post-1" attachment={attachment} isNsfw={false} alt="Cover" />,
    );
    await flush();
    await click(view.container.querySelector('.post-image-trigger')!);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    mockBackdropRect(dialog);

    await dispatch(dialog, pointer('pointerdown', 1, 400, 400));
    await dispatch(dialog, pointer('pointerdown', 2, 600, 400));
    // A third pointer going down and up does not cancel the pinch being set up.
    await dispatch(dialog, pointer('pointerdown', 3, 650, 400));
    await dispatch(dialog, pointer('pointerup', 3, 650, 400));
    // A move onto the other pointer's spot has no distance to record yet.
    await dispatch(dialog, pointer('pointermove', 2, 400, 400));
    expect(scaleOf()).toBe(1);
    // The first move only records the starting distance; the next one zooms by its growth.
    await dispatch(dialog, pointer('pointermove', 2, 700, 400));
    expect(scaleOf()).toBe(1);
    await dispatch(dialog, pointer('pointermove', 2, 900, 400));
    expect(scaleOf()).toBeCloseTo(500 / 300, 3);

    await dispatch(dialog, pointer('pointerup', 2, 900, 400));
    await dispatch(dialog, pointer('pointercancel', 1, 400, 400));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await view.unmount();
  });

  it('opens the viewer from a feed card’s cover instead of navigating away', async () => {
    const post = {
      id: 'post-1',
      kind: 'official',
      title: 'Hello',
      excerpt: 'Excerpt.',
      body: 'Body.',
      isNsfw: false,
      isEdited: false,
      publishedAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      author: { username: 'ana', tag: 'ana', avatarColor: null, avatarIcon: null, isAdmin: false },
      cover: attachment,
      attachmentCount: 1,
      referencedStory: null,
      reactions: {
        counts: { like: 0, love: 0, fire: 0, applause: 0, wow: 0, joy: 0 },
        total: 0,
        mine: null,
      },
    } as unknown as NewsPostSummary;

    const view = await render(
      <MemoryRouter>
        <ShowcaseAuthProvider>
          <PostCard post={post} detailPath="/news/post-1" />
        </ShowcaseAuthProvider>
      </MemoryRouter>,
    );
    await flush();

    // The cover is a viewer trigger now, not a link to the post.
    expect(view.container.querySelector('.post-card-cover a')).toBeNull();
    await click(view.container.querySelector('.post-image-trigger')!);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    // Portalled out of the card: no banner-cover ancestor can crop the full image again.
    expect(document.querySelector('.image-lightbox')?.closest('.post-card-cover')).toBeNull();
    await view.unmount();
  });

  it('shows an adults-only image only once its object URL arrives, and revokes it on unmount', async () => {
    const revoke = vi.fn();
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'revokeObjectURL', { value: revoke, configurable: true });
    try {
      let resolveUrl!: (url: string | null) => void;
      mocks.fetchPostMediaObjectUrl.mockImplementation(
        () =>
          new Promise<string | null>((resolve) => {
            resolveUrl = resolve;
          }),
      );
      const view = await render(
        <PostImage postId="post-1" attachment={attachment} isNsfw alt="Cover" />,
      );
      await flush();

      // Nothing to show (and nothing to tap) until the credentialed fetch lands.
      expect(view.container.querySelector('.post-image-trigger')).toBeNull();

      await act(async () => {
        resolveUrl('blob:cover');
      });
      await flush();
      expect(view.container.querySelector('.post-image-trigger')).not.toBeNull();

      await view.unmount();
      expect(revoke).toHaveBeenCalledWith('blob:cover');
    } finally {
      Object.defineProperty(URL, 'revokeObjectURL', {
        value: originalRevoke,
        configurable: true,
      });
    }
  });

  it('revokes a late adults-only object URL that arrives after unmount', async () => {
    const revoke = vi.fn();
    const originalRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'revokeObjectURL', { value: revoke, configurable: true });
    try {
      let resolveUrl!: (url: string | null) => void;
      mocks.fetchPostMediaObjectUrl.mockImplementation(
        () =>
          new Promise<string | null>((resolve) => {
            resolveUrl = resolve;
          }),
      );
      const view = await render(
        <PostImage postId="post-1" attachment={attachment} isNsfw alt="Cover" />,
      );
      await flush();
      await view.unmount();

      await act(async () => {
        resolveUrl('blob:late');
      });
      expect(revoke).toHaveBeenCalledWith('blob:late');
    } finally {
      Object.defineProperty(URL, 'revokeObjectURL', {
        value: originalRevoke,
        configurable: true,
      });
    }
  });
});
