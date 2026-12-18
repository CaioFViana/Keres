import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { NewsPostAttachment, NewsPostSummary } from '@keres/shared';
import { ShowcaseAuthProvider } from '@/showcase/auth/ShowcaseAuthProvider';
import { PostCard, PostImage } from '@/showcase/components/PostCard';
import { clampScale, MAX_SCALE, zoomAroundPoint } from '@/showcase/components/ImageLightbox';
import { click, flush, render } from '@test/helpers/react';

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
});
