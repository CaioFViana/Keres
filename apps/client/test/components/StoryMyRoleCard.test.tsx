import { render } from '@testing-library/react-native';
import StoryMyRoleCard from '@/src/components/features/story/StoryMyRoleCard/StoryMyRoleCard';

jest.mock('@/src/theme', () => ({
  __esModule: true,
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      card: '#fff',
      primary: '#00f',
      text: '#111',
      textSecondary: '#555',
    },
  }),
}));

jest.mock('react-i18next', () => ({
  __esModule: true,
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: jest.fn() },
}));

jest.mock('@expo/vector-icons', () => {
  const ReactActual = require('react');
  const { Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    Ionicons: ({ name }: { name: string }) =>
      ReactActual.createElement(Text, { testID: `icon-${name}` }, name),
  };
});

let mockRoleState: {
  role: string | null;
  capabilities: { role: string; roleName?: string } | null;
  loading: boolean;
} = { role: null, capabilities: null, loading: true };

jest.mock('@/src/hooks/story/useStoryRole', () => ({
  __esModule: true,
  useStoryRole: () => mockRoleState,
}));

beforeEach(() => {
  mockRoleState = { role: null, capabilities: null, loading: true };
});

describe('StoryMyRoleCard', () => {
  it('shows a placeholder of its own while the local role is still loading', async () => {
    const screen = await render(<StoryMyRoleCard storyId="story-1" />);

    expect(screen.getByTestId('my-story-role')).toBeTruthy();
    expect(screen.getByText('my_story_role_loading')).toBeTruthy();
  });

  it('says the role is unconfirmed once loaded without one (linked story not yet synced)', async () => {
    mockRoleState = { role: null, capabilities: null, loading: false };
    const screen = await render(<StoryMyRoleCard storyId="story-1" />);

    expect(screen.getByText('my_story_role_pending')).toBeTruthy();
  });

  it('names the owner, the tiers and a named custom role, falling back on the generic label', async () => {
    mockRoleState = { role: 'owner', capabilities: null, loading: false };
    const owner = await render(<StoryMyRoleCard storyId="story-1" />);
    expect(owner.getByText('my_story_role_owner')).toBeTruthy();
    await owner.unmount();

    mockRoleState = { role: 'reader', capabilities: null, loading: false };
    const reader = await render(<StoryMyRoleCard storyId="story-1" />);
    expect(reader.getByText('permission_reader')).toBeTruthy();
    await reader.unmount();

    mockRoleState = {
      role: 'writer',
      capabilities: { role: 'custom:role-1', roleName: 'Editor' },
      loading: false,
    };
    const custom = await render(<StoryMyRoleCard storyId="story-1" />);
    expect(custom.getByText('Editor')).toBeTruthy();
    await custom.unmount();

    // A snapshot from an older server carries no name: say it is a custom role, never a tier.
    mockRoleState = { role: 'writer', capabilities: { role: 'custom:role-1' }, loading: false };
    const unnamed = await render(<StoryMyRoleCard storyId="story-1" />);
    expect(unnamed.getByText('story_role_custom_fallback')).toBeTruthy();
  });
});
