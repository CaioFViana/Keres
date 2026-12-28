import { describe, expect, it, vi } from 'vitest';
import { FavoriteCount, FavoriteStar } from '@/showcase/components/FavoriteStar';
import { click, flush, render } from '@test/helpers/react';

describe('FavoriteStar', () => {
  it('draws large beside a name and reports the toggle', async () => {
    const onToggle = vi.fn();
    const view = await render(
      <FavoriteStar favorited large label="Favourite ana" onToggle={onToggle} />,
    );
    const star = view.container.querySelector('button')!;

    expect(star.className).toContain('favorite-star-lg');
    expect(star.getAttribute('aria-pressed')).toBe('true');

    await click(star);
    await flush();
    expect(onToggle).toHaveBeenCalledOnce();
    await view.unmount();
  });
});

describe('FavoriteCount', () => {
  it('draws the total large beside a name', async () => {
    const view = await render(<FavoriteCount count={7} label="7 favourites" large />);

    const count = view.container.querySelector('span');
    expect(count?.className).toContain('favorite-count-lg');
    expect(count?.textContent).toContain('7');
    await view.unmount();
  });

  it('draws nothing when the server sent no total', async () => {
    const view = await render(<FavoriteCount label="Favourites" />);

    expect(view.container.querySelector('span')).toBeNull();
    await view.unmount();
  });
});
