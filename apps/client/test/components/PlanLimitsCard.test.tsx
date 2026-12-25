import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import PlanLimitsCard from '@/src/components/features/servers/PlanLimitsCard';

jest.mock('@/src/theme', () => ({
  useTheme: () => ({
    colors: {
      border: '#ddd',
      card: '#fff',
      text: '#111',
      textSecondary: '#555',
      primary: '#00f',
      primaryContainer: '#ddf',
      onPrimaryContainer: '#111',
      accent: '#fa0',
      error: '#f00',
    },
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
  }),
}));

const plan = (over: Record<string, unknown> = {}) =>
  ({
    tierName: 'Free',
    isDefault: true,
    maxStories: 3,
    maxEntitiesPerStory: 200,
    maxEntitiesTotal: 500,
    maxPublicationsPerDay: 1,
    maxPublishedArcs: null,
    maxCommentsPerStory: 50,
    maxContributorsPerStory: null,
    maxNewsPostsPerDay: 5,
    maxNewsImagesPerPost: 4,
    maxNewsMediaBytesPerPost: 1048576,
    maxNewsStorageBytesTotal: 10485760,
    storiesUsed: 2,
    entitiesUsedTotal: 480,
    newsPostsPublishedToday: 2,
    newsStorageBytesUsed: 5242880,
    ...over,
  }) as never;

describe('PlanLimitsCard', () => {
  it('names the plan in the collapsible title, says it is the default, and lists each aspect with its value', async () => {
    const view = await render(<PlanLimitsCard plan={plan()} />);

    expect(view.getByText('Free')).toBeTruthy();
    expect(view.getByText('plan_default_badge')).toBeTruthy();
    expect(view.getByText('plan_row_stories')).toBeTruthy();
    expect(view.getByText('3')).toBeTruthy();
    expect(view.getByText('plan_row_entities')).toBeTruthy();
    expect(view.getByText('500')).toBeTruthy();
    expect(view.getByText('plan_row_publications')).toBeTruthy();
    expect(view.getByText('1')).toBeTruthy();
    expect(view.getByText('plan_row_works')).toBeTruthy();
    expect(view.getByText('plan_row_comments')).toBeTruthy();
    expect(view.getByText('50')).toBeTruthy();
    // Works on show and collaborators per story both have no ceiling.
    expect(view.getAllByText('news_quota_unlimited')).toHaveLength(2);
  });

  it('lists the news posting ceilings with their values, bytes formatted', async () => {
    const view = await render(<PlanLimitsCard plan={plan()} />);

    expect(view.getByText('plan_row_news_posts')).toBeTruthy();
    expect(view.getByText('5')).toBeTruthy();
    expect(view.getByText('plan_row_news_images')).toBeTruthy();
    expect(view.getByText('4')).toBeTruthy();
    expect(view.getByText('plan_row_news_media')).toBeTruthy();
    expect(view.getByText('1.0 MB')).toBeTruthy();
    expect(view.getByText('plan_row_news_storage')).toBeTruthy();
    expect(view.getByText('10.0 MB')).toBeTruthy();
  });

  it('lists the cap on collaborators per story', async () => {
    const view = await render(<PlanLimitsCard plan={plan({ maxContributorsPerStory: 2 })} />);

    expect(view.getByText('plan_row_contributors')).toBeTruthy();
    expect(view.getByText('2')).toBeTruthy();
  });

  it('says a plan with no collaborators per story allows none', async () => {
    const view = await render(<PlanLimitsCard plan={plan({ maxContributorsPerStory: 0 })} />);

    expect(view.getByText('plan_row_none')).toBeTruthy();
  });

  it('shows how much of the capped ceilings is in use, posts and storage included', async () => {
    const view = await render(<PlanLimitsCard plan={plan()} />);

    expect(view.getByText('plan_row_stories_used')).toBeTruthy();
    expect(view.getByText('plan_card_story_items_of:{"used":2,"limit":3}')).toBeTruthy();
    expect(view.getByText('plan_row_entities_used')).toBeTruthy();
    expect(view.getByText('plan_card_story_items_of:{"used":480,"limit":500}')).toBeTruthy();
    expect(view.getByText('news_quota_posts_per_day')).toBeTruthy();
    expect(view.getByText('plan_card_story_items_of:{"used":2,"limit":5}')).toBeTruthy();
    expect(
      view.getByText('plan_card_story_items_of:{"used":"5.0 MB","limit":"10.0 MB"}'),
    ).toBeTruthy();
  });

  it('leaves out the usage of a ceiling the plan does not have, and the default hint of a chosen plan', async () => {
    const view = await render(
      <PlanLimitsCard
        plan={plan({ tierName: 'Pro', isDefault: false, maxStories: null, maxEntitiesTotal: null })}
      />,
    );

    expect(view.getByText('Pro')).toBeTruthy();
    expect(view.queryByText('plan_default_badge')).toBeNull();
    expect(view.queryByText('plan_row_stories_used')).toBeNull();
    expect(view.queryByText('plan_row_entities_used')).toBeNull();
  });

  it('draws how much of each capped usage is really used, coloured by how close it is', async () => {
    const view = await render(<PlanLimitsCard plan={plan()} />);

    const barOf = (key: string) =>
      StyleSheet.flatten(view.getByTestId(`plan-usage-bar-${key}`).props.style) as {
        width?: string;
        backgroundColor?: string;
      };
    expect(parseFloat(barOf('stories').width ?? '')).toBeCloseTo(66.667, 2);
    expect(barOf('stories').backgroundColor).toBe('#00f');
    expect(barOf('entities').width).toBe('96%');
    expect(barOf('entities').backgroundColor).toBe('#f00');
    expect(barOf('news-posts').width).toBe('40%');
    expect(barOf('news-posts').backgroundColor).toBe('#00f');
    expect(barOf('news-storage').width).toBe('50%');
    expect(barOf('news-storage').backgroundColor).toBe('#00f');
  });

  it('says there are no limits when the server has no plan at all', async () => {
    const view = await render(
      <PlanLimitsCard
        plan={plan({ tierName: null, isDefault: false, maxStories: null, maxEntitiesTotal: null })}
      />,
    );

    expect(view.getByText('plan_card_no_plan')).toBeTruthy();
  });
});
