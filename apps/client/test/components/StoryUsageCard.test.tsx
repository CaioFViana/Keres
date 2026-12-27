import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import StoryUsageCard from '@/src/components/features/servers/StoryUsageCard';

jest.mock('@/src/theme', () => ({
  useTheme: () => ({
    colors: {
      border: '#ddd',
      card: '#fff',
      text: '#111',
      textSecondary: '#555',
      primary: '#00f',
      error: '#f00',
      accent: '#fa0',
    },
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
  }),
}));

const stories = [
  { id: 'a', title: 'Alpha', total: 200 },
  { id: 'b', title: 'Beta', total: 185 },
  { id: 'c', title: 'Gamma', total: 20 },
];

const colorOf = (view: Awaited<ReturnType<typeof render>>, text: string) =>
  // The last colour wins, as it does on screen.
  (view.getByText(text).props.style as { color?: string }[])
    .flat()
    .filter((s) => s?.color)
    .at(-1)?.color;

const barOf = (view: Awaited<ReturnType<typeof render>>, storyId: string) =>
  StyleSheet.flatten(view.getByTestId(`story-usage-bar-${storyId}`).props.style) as {
    width?: string;
    backgroundColor?: string;
  };

describe('StoryUsageCard', () => {
  it('shows each story with its count against the ceiling, coloured by how close it is', async () => {
    const view = await render(<StoryUsageCard stories={stories} limit={200} />);

    expect(view.getByText('Alpha')).toBeTruthy();
    expect(view.getByText('plan_card_story_items_of:{"used":200,"limit":200}')).toBeTruthy();
    expect(colorOf(view, 'plan_card_story_items_of:{"used":200,"limit":200}')).toBe('#f00');
    expect(colorOf(view, 'plan_card_story_items_of:{"used":185,"limit":200}')).toBe('#fa0');
    expect(colorOf(view, 'plan_card_story_items_of:{"used":20,"limit":200}')).toBe('#111');
  });

  it('shows how much of the ceiling each story really uses, coloured by how close it is', async () => {
    const view = await render(<StoryUsageCard stories={stories} limit={200} />);

    expect(barOf(view, 'a').width).toBe('100%');
    expect(barOf(view, 'a').backgroundColor).toBe('#f00');
    expect(barOf(view, 'b').width).toBe('92.5%');
    expect(barOf(view, 'b').backgroundColor).toBe('#fa0');
    expect(barOf(view, 'c').width).toBe('10%');
    expect(barOf(view, 'c').backgroundColor).toBe('#00f');
  });

  it('shows only the count when the plan has no per-story ceiling', async () => {
    const view = await render(<StoryUsageCard stories={stories} limit={null} />);

    expect(view.getByText('200')).toBeTruthy();
    expect(view.queryByText(/plan_card_story_items_of/)).toBeNull();
    expect(colorOf(view, '200')).toBe('#111');
    expect(view.queryByTestId('story-usage-bar-a')).toBeNull();
  });

  it('shows nothing when there is no story', async () => {
    const view = await render(<StoryUsageCard stories={[]} limit={200} />);

    expect(view.queryByTestId('story-usage-card')).toBeNull();
  });
});
