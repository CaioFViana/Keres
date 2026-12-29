import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import StoryRoleDetailScreen from '@/src/screens/story-settings/StoryRoleDetailScreen';
import StoryRoleFormScreen from '@/src/screens/story-settings/StoryRoleFormScreen';
import StorySettingsIndexScreen from '@/src/screens/story-settings/StorySettingsIndexScreen';
import StorySettingsRolesScreen from '@/src/screens/story-settings/StorySettingsRolesScreen';
import {
  buildRoleGrantsPayload,
  complexGrantTypes,
  groupRoleEntityTypesForEditor,
  roleEntityTypeTagKey,
  initialRoleGrantChoices,
  roleEntityTypes,
  summarizeRoleGrants,
} from '@/src/screens/story-settings/storyRoleGrants';

const mockGoBack = jest.fn();
const mockNavigate = jest.fn();
const mockAppAlert = jest.fn();
const mockCreateRole = jest.fn();
const mockUpdateRole = jest.fn();
const mockDeleteRole = jest.fn();
const mockDeleteStory = jest.fn();

let mockSelectedStory: { id: string; title: string; serverId: string | null } | null = {
  id: 'story-1',
  title: 'My Story',
  serverId: 'server-1',
};
let mockCanManageStoryPolicy = true;
let mockRouteParams: Record<string, unknown> = {};
let mockHeaderActions: { id: string; label: string; onPress: () => void; visible?: boolean }[] = [];

interface MockCollaborator {
  id: string;
  userId: string;
  roleId: string | null;
  user: { id: string; username: string } | null;
}

let mockRoles: {
  id: string;
  storyId: string;
  name: string;
  grants: Record<string, string>;
  version: number;
  createdAt: string;
  updatedAt: string;
}[] = [];
let mockCollaborators: MockCollaborator[] = [];
let mockLinked = true;
let mockLoading = false;
let mockLoadFailed = false;

const mockNavigation = { goBack: mockGoBack, navigate: mockNavigate };
const mockT = (key: string) => key;
const mockDrizzleDb = {};

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  __esModule: true,
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: mockRouteParams }),
}));
jest.mock('@/src/db', () => ({ __esModule: true, useDrizzle: () => mockDrizzleDb }));
jest.mock('@/src/hooks/nav/useBackButtonHandler', () => ({
  __esModule: true,
  useBackButtonHandler: () => undefined,
}));
jest.mock('@/src/hooks/nav/useScreenHeader', () => ({
  __esModule: true,
  useScreenHeader: (config: { actions?: typeof mockHeaderActions }) => {
    mockHeaderActions = config.actions ?? [];
    return undefined;
  },
}));
jest.mock('@/src/screens/story-settings/useResetToStorySelection', () => ({
  __esModule: true,
  useResetToStorySelection: () => jest.fn(),
}));
jest.mock('@/src/hooks/vocabulary/useStoryVocabulary', () => ({
  __esModule: true,
  useStoryVocabulary: () => ({
    label: (type: string, plural = false) => (plural ? `${type}s-vocab` : `${type}-vocab`),
  }),
}));
jest.mock('@/src/hooks/story/useStoryRole', () => ({
  __esModule: true,
  useStoryRole: () => ({ canEdit: true, canManageStoryPolicy: mockCanManageStoryPolicy }),
}));
jest.mock('@/src/services/storymanagement/story-lifecycle/StoryService', () => ({
  __esModule: true,
  createStoryService: () => ({ deleteStory: mockDeleteStory }),
}));
jest.mock('@/src/hooks/social/useStoryRoles', () => ({
  __esModule: true,
  useStoryRoles: () => ({
    server: mockLinked ? { id: 'server-1' } : null,
    linked: mockLinked,
    roles: mockRoles,
    collaborators: mockCollaborators,
    loading: mockLoading,
    loadFailed: mockLoadFailed,
    refresh: jest.fn(),
    createRole: mockCreateRole,
    updateRole: mockUpdateRole,
    deleteRole: mockDeleteRole,
    membersOfRole: (roleId?: string) =>
      mockCollaborators.filter((c) => (roleId === undefined ? true : c.roleId === roleId)),
  }),
}));
jest.mock('@/src/state/story/storyStore', () => ({
  __esModule: true,
  useStoryStore: (selector?: (state: unknown) => unknown) => {
    const state = { selectedStory: mockSelectedStory, setSelectedStory: jest.fn() };
    return selector ? selector(state) : state;
  },
}));
jest.mock('@/src/theme', () => ({
  __esModule: true,
  useTheme: () => ({
    colors: {
      error: '#f00',
      text: '#111',
      textSecondary: '#555',
      card: '#fff',
      border: '#ddd',
      background: '#fff',
      primary: '#00f',
      secondary: '#0a0',
      primaryContainer: '#d0d8ff',
      onPrimary: '#fff',
      onPrimaryContainer: '#111',
    },
  }),
}));
jest.mock('@/src/theme/commonStyles', () => ({
  __esModule: true,
  getCommonInputStyles: () => ({ input: {}, multiline: {} }),
}));
jest.mock('@/src/state/ui/AppAlert', () => ({
  __esModule: true,
  AppAlert: { alert: (...args: unknown[]) => mockAppAlert(...args) },
}));
jest.mock('@/src/components/common', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    Button: ({
      onPress,
      disabled,
      children,
    }: {
      onPress?: () => void;
      disabled?: boolean;
      children?: ReactNode;
    }) => (
      <Text testID={`btn-${children}`} onPress={disabled ? undefined : onPress}>
        {`${children}:${disabled ? 'disabled' : 'enabled'}`}
      </Text>
    ),
    TriStateSwitch: ({
      options,
      value,
      onValueChange,
      testID,
    }: {
      options: { label: string; value: string }[];
      value: string;
      onValueChange: (value: string) => void;
      testID?: string;
    }) => (
      <View testID={testID}>
        {options.map((option) => (
          <Text
            key={option.value}
            testID={`${testID}-${option.value}`}
            accessibilityState={{ checked: option.value === value }}
            onPress={() => onValueChange(option.value)}
          >
            {`seg:${option.value}`}
          </Text>
        ))}
      </View>
    ),
  };
});
jest.mock('@/src/components/common/feedback/ScreenState/ScreenState', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ScreenLoading: () => <Text testID="screen-loading">loading</Text>,
    ScreenError: ({ message }: { message: string }) => <Text testID="screen-error">{message}</Text>,
  };
});
jest.mock('@/src/components/layout/DetailContainer/DetailContainer', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => <View>{children}</View>,
  };
});
jest.mock('@/src/components/layout/ScreenSection/ScreenSection', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ title, children }: { title: ReactNode; children?: ReactNode }) => (
      <View>
        <Text>{title}</Text>
        {children}
      </View>
    ),
  };
});
jest.mock('@/src/components/common/display/ThemedText/ThemedText', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ children }: { children?: ReactNode }) => <Text>{children}</Text>,
  };
});
jest.mock('@/src/components/common/forms/EntityFormContainer/EntityFormContainer', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({
      title,
      actions,
      children,
    }: {
      title?: string;
      actions?: ReactNode;
      children?: ReactNode;
    }) => (
      <>
        <Text testID="form-title">{title}</Text>
        {actions}
        {children}
      </>
    ),
  };
});
jest.mock('@/src/components/common/forms/FormField/FormField', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      label,
      help,
      children,
    }: {
      label?: string;
      help?: string;
      children?: (a11y: object) => ReactNode;
    }) => (
      <View>
        <Text>{label}</Text>
        {help ? <Text>{help}</Text> : null}
        {children ? children({}) : null}
      </View>
    ),
  };
});
jest.mock('@/src/components/common/inputs/TextInput/TextInput', () => {
  const { TextInput } = require('react-native');
  return { __esModule: true, default: TextInput };
});
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  __esModule: true,
  useTranslation: () => ({ t: mockT }),
}));

function alertButtons(callIndex: number): { text: string; onPress?: () => void }[] {
  return mockAppAlert.mock.calls[callIndex][2] as { text: string; onPress?: () => void }[];
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSelectedStory = { id: 'story-1', title: 'My Story', serverId: 'server-1' };
  mockCanManageStoryPolicy = true;
  mockRouteParams = {};
  mockHeaderActions = [];
  mockRoles = [
    {
      id: 'role-1',
      storyId: 'story-1',
      name: 'Editor',
      grants: { Scene: 'write', Character: 'write', Note: 'none' },
      version: 3,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'role-2',
      storyId: 'story-1',
      name: 'Guest',
      grants: {},
      version: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  mockCollaborators = [
    { id: 'p1', userId: 'user-2', roleId: 'role-1', user: { id: 'user-2', username: 'bia' } },
    { id: 'p2', userId: 'user-3', roleId: null, user: { id: 'user-3', username: 'caio' } },
  ];
  mockLinked = true;
  mockLoading = false;
  mockLoadFailed = false;
  mockCreateRole.mockResolvedValue({ id: 'role-new' });
  mockUpdateRole.mockResolvedValue({});
  mockDeleteRole.mockResolvedValue(undefined);
  mockDeleteStory.mockResolvedValue(undefined);
});

afterEach(async () => {
  await cleanup();
});

describe('StorySettingsIndexScreen roles entry', () => {
  it('offers the roles section to the owner and opens it', async () => {
    const view = await render(<StorySettingsIndexScreen />);
    await fireEvent.press(view.getByTestId('story-settings-roles'));
    expect(mockNavigate).toHaveBeenCalledWith('StorySettingsRoles');
  });

  it('hides the roles section from anyone who does not own the story', async () => {
    mockCanManageStoryPolicy = false;
    const view = await render(<StorySettingsIndexScreen />);
    expect(view.queryByTestId('story-settings-roles')).toBeNull();
    expect(view.getByTestId('story-settings-collaboration')).toBeTruthy();
  });

  it('hides the roles section in a serverless build', async () => {
    process.env.EXPO_PUBLIC_SERVERLESS = '1';
    try {
      const view = await render(<StorySettingsIndexScreen />);
      expect(view.queryByTestId('story-settings-roles')).toBeNull();
    } finally {
      delete process.env.EXPO_PUBLIC_SERVERLESS;
    }
  });
});

describe('StorySettingsRolesScreen', () => {
  it('lists roles with member counts and opens the detail on tap', async () => {
    const view = await render(<StorySettingsRolesScreen />);
    expect(view.getByText('Editor')).toBeTruthy();
    expect(view.getByText('Guest')).toBeTruthy();
    await fireEvent.press(view.getByTestId('story-role-role-1'));
    expect(mockNavigate).toHaveBeenCalledWith('StoryRoleDetail', { roleId: 'role-1' });
  });

  it('offers creation through the header action', async () => {
    await render(<StorySettingsRolesScreen />);
    const create = mockHeaderActions.find((a) => a.id === 'action-0');
    expect(create?.visible).toBe(true);
    await act(async () => {
      create!.onPress();
    });
    expect(mockNavigate).toHaveBeenCalledWith('StoryRoleForm', {});
  });

  it('shows the empty state when the story has no roles', async () => {
    mockRoles = [];
    const view = await render(<StorySettingsRolesScreen />);
    expect(view.getByText('story_roles_empty')).toBeTruthy();
  });

  it('explains linking when the story is not on a server', async () => {
    mockLinked = false;
    const view = await render(<StorySettingsRolesScreen />);
    expect(view.getByText('story_role_not_linked')).toBeTruthy();
  });

  it('shows the prospective-sync note', async () => {
    const view = await render(<StorySettingsRolesScreen />);
    expect(view.getByText('story_roles_intro')).toBeTruthy();
  });
});

describe('StoryRoleDetailScreen', () => {
  beforeEach(() => {
    mockRouteParams = { roleId: 'role-1' };
  });

  it('shows who has the role and what it allows', async () => {
    const view = await render(<StoryRoleDetailScreen />);
    expect(view.getByText('bia')).toBeTruthy();
    expect(view.queryByText('caio')).toBeNull();
    // The detail mirrors the form's cards: disabled switches show each grant, implicit reads included.
    expect(view.getByTestId('story-role-grant-Scene-write').props.accessibilityState).toMatchObject(
      { checked: true },
    );
    expect(view.getByTestId('story-role-grant-Note-none').props.accessibilityState).toMatchObject({
      checked: true,
    });
    expect(
      view.getByTestId('story-role-grant-Location-read').props.accessibilityState,
    ).toMatchObject({ checked: true });
    expect(view.getByTestId('story-role-category-structure')).toBeTruthy();
    expect(view.getByTestId('story-role-category-content')).toBeTruthy();
    expect(view.getByTestId('story-role-badge-Scene')).toBeTruthy();
    expect(view.queryByText('story_role_default_read')).toBeNull();
    // Tags render in the detail too: branching-only on Choice, experimental only on Song.
    expect(view.getByTestId('story-role-tag-Choice')).toBeTruthy();
    expect(view.getByTestId('story-role-tag-Song')).toBeTruthy();
    expect(view.queryByTestId('story-role-tag-Gallery')).toBeNull();
  });

  it('opens the form from the edit action', async () => {
    const view = await render(<StoryRoleDetailScreen />);
    await fireEvent.press(view.getByTestId('btn-edit'));
    expect(mockNavigate).toHaveBeenCalledWith('StoryRoleForm', { roleId: 'role-1' });
  });

  it('refuses deletion while somebody carries the role', async () => {
    const view = await render(<StoryRoleDetailScreen />);
    expect(view.getByTestId('btn-delete').props.children).toContain('disabled');
    expect(view.getByText('story_role_in_use_hint')).toBeTruthy();
    await fireEvent.press(view.getByTestId('btn-delete'));
    expect(mockAppAlert).not.toHaveBeenCalled();
    expect(mockDeleteRole).not.toHaveBeenCalled();
  });

  it('deletes an unused role after confirmation and goes back', async () => {
    mockRouteParams = { roleId: 'role-2' };
    const view = await render(<StoryRoleDetailScreen />);
    expect(view.getByText('story_role_people_empty')).toBeTruthy();
    await fireEvent.press(view.getByTestId('btn-delete'));
    expect(mockAppAlert).toHaveBeenCalledWith(
      'story_role_delete_title',
      'story_role_delete_message',
      expect.any(Array),
    );
    const confirm = alertButtons(0).find((b) => b.text === 'delete');
    await act(async () => {
      await confirm!.onPress!();
    });
    await waitFor(() => expect(mockDeleteRole).toHaveBeenCalledWith('role-2'));
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('explains a refused deletion with the in-use hint instead of a generic failure', async () => {
    mockRouteParams = { roleId: 'role-2' };
    mockDeleteRole.mockRejectedValue({ response: { status: 409 } });
    const view = await render(<StoryRoleDetailScreen />);
    await fireEvent.press(view.getByTestId('btn-delete'));
    const confirm = alertButtons(0).find((b) => b.text === 'delete');
    await act(async () => {
      await confirm!.onPress!();
    });
    await waitFor(() =>
      expect(mockAppAlert).toHaveBeenCalledWith('error', 'story_role_in_use_hint'),
    );
    expect(mockAppAlert).not.toHaveBeenCalledWith('error', 'story_role_delete_failed');
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('reports a missing role', async () => {
    mockRouteParams = { roleId: 'role-gone' };
    const view = await render(<StoryRoleDetailScreen />);
    expect(view.getByTestId('screen-error').props.children).toBe('story_role_not_found');
  });
});

describe('StoryRoleFormScreen', () => {
  it('groups the entity switches under their category headers', async () => {
    mockRouteParams = {};
    const view = await render(<StoryRoleFormScreen />);
    expect(view.getByTestId('story-role-category-structure')).toBeTruthy();
    expect(view.getByTestId('story-role-category-content')).toBeTruthy();
    expect(view.getByTestId('story-role-category-flow_time')).toBeTruthy();
    expect(view.getByTestId('story-role-category-media')).toBeTruthy();
    // Choices exist only in branching stories; media rows carry the Settings EXPERIMENTAL pill.
    expect(view.getByTestId('story-role-tag-Choice')).toBeTruthy();
    expect(view.getByTestId('story-role-tag-Route')).toBeTruthy();
    expect(view.getAllByText('story_role_tag_branching_only')).toHaveLength(2);
    expect(view.getByTestId('story-role-tag-Song')).toBeTruthy();
    expect(view.queryByTestId('story-role-tag-Gallery')).toBeNull();
    expect(view.getAllByText('experimental')).toHaveLength(1);
    expect(view.queryByTestId('story-role-tag-Scene')).toBeNull();
    expect(view.getByTestId('story-role-grant-legend')).toBeTruthy();
    // Each entity row wears its type's badge, like the Story Analysis count rows.
    expect(view.getByTestId('story-role-badge-Scene')).toBeTruthy();
    expect(view.getByTestId('story-role-badge-Board')).toBeTruthy();
  });

  it('creates a role with view-only defaults everywhere', async () => {
    mockRouteParams = {};
    const view = await render(<StoryRoleFormScreen />);
    await fireEvent.changeText(view.getByTestId('story-role-name-input'), 'Reviewer');
    expect(view.getByTestId('btn-save').props.children).toContain('enabled');
    await fireEvent.press(view.getByTestId('btn-save'));
    await waitFor(() => expect(mockCreateRole).toHaveBeenCalledTimes(1));
    const [name, grants] = mockCreateRole.mock.calls[0] as [string, Record<string, string>];
    expect(name).toBe('Reviewer');
    expect(grants.Scene).toBe('read');
    expect(grants.Character).toBe('read');
    await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
  });

  it('seeds an existing role and saves its grants with the loaded version', async () => {
    mockRouteParams = { roleId: 'role-1' };
    const view = await render(<StoryRoleFormScreen />);
    await waitFor(() =>
      expect(view.getByTestId('story-role-name-input').props.value).toBe('Editor'),
    );
    // Scene starts editable: its write segment is the checked one.
    expect(view.getByTestId('story-role-grant-Scene-write').props.accessibilityState).toEqual({
      checked: true,
    });
    expect(view.getByTestId('story-role-grant-legend')).toBeTruthy();
    await fireEvent.press(view.getByTestId('story-role-grant-Scene-none'));
    await fireEvent.press(view.getByTestId('btn-save'));
    await waitFor(() => expect(mockUpdateRole).toHaveBeenCalledTimes(1));
    const [roleId, changes] = mockUpdateRole.mock.calls[0] as [
      string,
      { name: string; grants: Record<string, string>; version: number },
    ];
    expect(roleId).toBe('role-1');
    expect(changes.version).toBe(3);
    expect(changes.grants.Scene).toBe('none');
    expect(changes.grants.Note).toBe('none');
    expect(changes.grants.Location).toBe('read');
  });

  it('surfaces a version conflict instead of saving over it', async () => {
    mockRouteParams = { roleId: 'role-1' };
    mockUpdateRole.mockRejectedValue({ response: { status: 409 } });
    const view = await render(<StoryRoleFormScreen />);
    await waitFor(() =>
      expect(view.getByTestId('story-role-name-input').props.value).toBe('Editor'),
    );
    await fireEvent.press(view.getByTestId('btn-save'));
    await waitFor(() => expect(mockAppAlert).toHaveBeenCalledWith('error', 'story_role_conflict'));
    expect(mockGoBack).not.toHaveBeenCalled();
  });
});

describe('storyRoleGrants helpers', () => {
  it('governs only roots and personal rows - derived links, parts and values derive from their rows', () => {
    const governable = roleEntityTypes();
    // Roots and the personal rows carry their own grant.
    expect(governable).toEqual(
      expect.arrayContaining(['Scene', 'Character', 'Chapter', 'Comment', 'Favorite', 'Board']),
    );
    // Links, parts and values are decided by the rows they point at, never by a grant of their own.
    for (const derived of [
      'CharacterRelation',
      'CharacterScene',
      'LocationRelation',
      'NoteRelation',
      'TagRelation',
      'GalleryRelation',
      'SeeAlsoRelation',
      'PlotScene',
      'RouteStep',
      'ItemJourney',
      'ScenePage',
      'SceneMusic',
      'ChoiceCheckGroup',
      'ChoiceCheck',
      'StatStrength',
      'Effect',
      'ChapterAnchor',
      'AttributeValue',
      'StatRelation',
      'Mode',
    ]) {
      expect(governable).not.toContain(derived);
    }
  });

  it('preserves stored grants of derived types when saving', () => {
    const existing = { CharacterScene: 'write', ScenePage: 'none', Scene: 'write' } as never;
    const payload = buildRoleGrantsPayload(existing, initialRoleGrantChoices(existing));
    expect(payload.CharacterScene).toBe('write');
    expect(payload.ScenePage).toBe('none');
    expect(payload.Scene).toBe('write');
    expect(payload.Character).toBe('read');
  });

  it('groups every governable type in editorial order, none lost or duplicated', () => {
    const groups = groupRoleEntityTypesForEditor();
    const grouped = groups.flatMap((group) => group.entityTypes);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(grouped.sort()).toEqual([...roleEntityTypes()].sort());
    expect(groups.map((group) => group.id)).toEqual([
      'structure',
      'content',
      'flow_time',
      'media',
      'system',
      'collaboration',
    ]);
    expect(groups[0].entityTypes).toEqual(['Story', 'StoryArc', 'Chapter', 'Scene']);
    expect(groups[1].entityTypes).toEqual(['Character', 'Location', 'Item', 'WorldRule']);
    expect(groups[2].entityTypes).toEqual(['Plot', 'Choice', 'Route', 'StoryCalendar']);
    expect(groups[3].entityTypes).toEqual(['Gallery', 'Board', 'LocationMap', 'Sketch', 'Song']);
    expect(groups[4].entityTypes).toEqual(['Tag', 'Note', 'StorySchemaField', 'Stat']);
    expect(groups[5].entityTypes).toEqual(['Favorite', 'Comment', 'Suggestion']);
  });

  it('tags choices and routes as branching-only and only songs as experimental', () => {
    expect(roleEntityTypeTagKey('Choice')).toBe('story_role_tag_branching_only');
    expect(roleEntityTypeTagKey('Route')).toBe('story_role_tag_branching_only');
    expect(roleEntityTypeTagKey('Plot')).toBeUndefined();
    expect(roleEntityTypeTagKey('StoryCalendar')).toBeUndefined();
    expect(roleEntityTypeTagKey('Song')).toBe('experimental');
    for (const type of ['Gallery', 'Board', 'LocationMap', 'Sketch']) {
      expect(roleEntityTypeTagKey(type)).toBeUndefined();
    }
    expect(roleEntityTypeTagKey('Scene')).toBeUndefined();
    expect(roleEntityTypeTagKey('Character')).toBeUndefined();
  });

  it('defaults every type to view-only and keeps simple stored grants', () => {
    const choices = initialRoleGrantChoices({ Scene: 'write', Note: 'none' });
    expect(choices.Scene).toBe('write');
    expect(choices.Note).toBe('none');
    expect(choices.Character).toBe('read');
    expect(initialRoleGrantChoices(undefined).Scene).toBe('read');
    expect(initialRoleGrantChoices(null).Scene).toBe('read');
  });

  it('preserves complex grants untouched in the payload', () => {
    const existing = { Scene: 'own', Character: ['id-1', 'id-2'] } as never;
    const payload = buildRoleGrantsPayload(existing, initialRoleGrantChoices(existing));
    expect(payload.Scene).toBe('own');
    expect(payload.Character).toEqual(['id-1', 'id-2']);
    expect(complexGrantTypes(existing)).toEqual(expect.arrayContaining(['Scene', 'Character']));
    expect(complexGrantTypes({ Scene: 'write' })).toEqual([]);
  });

  it('summarizes explicit grants and counts everything else as implicit read', () => {
    const summary = summarizeRoleGrants({
      Scene: 'write',
      Note: 'none',
      Tag: 'own',
      Item: ['a'],
    } as never);
    expect(summary.counts.write).toBe(1);
    expect(summary.counts.none).toBe(1);
    expect(summary.counts.own).toBe(1);
    expect(summary.counts.specific).toBe(1);
    expect(summary.counts.implicitRead).toBeGreaterThan(0);
    expect(summary.lines.find((l) => l.entityType === 'Item')?.count).toBe(1);
    expect(summarizeRoleGrants({}).lines).toEqual([]);
    expect(summarizeRoleGrants(null).counts.implicitRead).toBeGreaterThan(0);
  });
});
