import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { StoryFiltersBar } from '@/showcase/components/StoryFiltersBar';
import { NO_FILTERS } from '@/showcase/storyFilters';
import { flush, render } from '@test/helpers/react';

const facetsWithPoetry = {
  genres: [{ value: 'Poetry', count: 3 }],
  languages: [],
  mediums: [],
  types: [],
};

describe('StoryFiltersBar', () => {
  it('keeps a filter the server no longer offers among the options', async () => {
    const view = await render(
      <StoryFiltersBar
        filters={{ ...NO_FILTERS, genre: 'Poetry' }}
        facets={null}
        onChange={vi.fn()}
      />,
    );
    await flush();

    const select = view.container.querySelectorAll('select')[0]!;
    expect(select.value).toBe('Poetry');
    expect([...select.options].filter((option) => option.value === 'Poetry')).toHaveLength(1);
    await view.unmount();
  });

  it('does not duplicate a filter the server still offers', async () => {
    const view = await render(
      <StoryFiltersBar
        filters={{ ...NO_FILTERS, genre: 'Poetry' }}
        facets={facetsWithPoetry}
        onChange={vi.fn()}
      />,
    );
    await flush();

    const select = view.container.querySelectorAll('select')[0]!;
    expect(select.value).toBe('Poetry');
    expect([...select.options].filter((option) => option.value === 'Poetry')).toHaveLength(1);
    await view.unmount();
  });

  it('swallows the form submit instead of reloading the page', async () => {
    const onChange = vi.fn();
    const view = await render(
      <StoryFiltersBar filters={NO_FILTERS} facets={null} onChange={onChange} />,
    );
    await flush();

    const form = view.container.querySelector('form.story-filters')!;
    const event = new Event('submit', { bubbles: true, cancelable: true });
    await act(async () => {
      form.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    await view.unmount();
  });
});
