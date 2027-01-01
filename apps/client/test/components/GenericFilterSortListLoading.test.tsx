import { render } from '@testing-library/react-native';
import { Text } from 'react-native';
import GenericFilterSortList from '@/src/components/common/lists/GenericFilterSortList/GenericFilterSortList';

jest.mock('react-native-safe-area-context', () => ({
  __esModule: true,
  useSafeAreaInsets: jest.fn(() => ({ top: 0, right: 0, bottom: 0, left: 0 })),
}));

jest.mock('@/src/theme', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      primary: '#00f',
      primaryContainer: '#ddf',
      surface: '#fff',
      text: '#111',
      textSecondary: '#555',
    },
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) =>
      options?.count !== undefined ? `${key}:${options.count}` : key,
  }),
  initReactI18next: { type: '3rdParty' },
}));

jest.mock('@/src/components/common/lists/GenericFilterSortList/ActiveFilterChips', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/src/components/features/guides/GuideAnchor', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

jest.mock('@/src/components/common/modals/AdvancedSearchModal/AdvancedSearchModal', () => ({
  __esModule: true,
  default: () => null,
}));

const listProps = {
  onSearch: jest.fn(),
  onFilterChange: jest.fn(),
  selectedFilterValues: [],
  onSortChange: jest.fn(),
  onSortDirectionChange: jest.fn(),
  currentSortDirection: 'asc' as const,
  currentSortValue: null,
};

describe('GenericFilterSortList loading state', () => {
  it('shows loading instead of the empty state while the first fetch is in flight', async () => {
    const screen = await render(
      <GenericFilterSortList
        {...listProps}
        data={[]}
        isLoading
        renderItem={() => <Text>row</Text>}
        keyExtractor={(item: { id: string }) => item.id}
      />,
    );

    expect(screen.getByTestId('generic-list-loading')).toBeTruthy();
    expect(screen.queryByText('no_items_found')).toBeNull();
  });

  it('shows the empty state when not loading and there are no rows', async () => {
    const screen = await render(
      <GenericFilterSortList
        {...listProps}
        data={[]}
        renderItem={() => <Text>row</Text>}
        keyExtractor={(item: { id: string }) => item.id}
      />,
    );

    expect(screen.queryByTestId('generic-list-loading')).toBeNull();
    expect(screen.getByText('no_items_found')).toBeTruthy();
  });
});
