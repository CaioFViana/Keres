import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import MultiSelectPill, {
  SingleSelectPill,
} from '@/src/components/common/inputs/MultiSelectPill/MultiSelectPill';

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
  useTranslation: () => ({ t: (key: string) => key }),
}));

const groups = [
  {
    key: 'Character',
    label: 'Characters',
    options: [
      { label: 'Atena', value: 'atena' },
      { label: 'Keres', value: 'keres' },
    ],
  },
];

describe('MultiSelectPill grouped mode, singleSelect', () => {
  it('opens a single group directly, replaces the selection, and closes after choosing', async () => {
    const onSelectionChange = jest.fn();
    const screen = await render(
      <MultiSelectPill
        groups={groups}
        selectedValues={['atena']}
        onSelectionChange={onSelectionChange}
        placeholder="Choose a character"
        singleSelect
      />,
    );

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    expect(screen.getByPlaceholderText('search')).toBeTruthy();
    expect(screen.getByText('Keres')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('multiselect-option-keres'));
    expect(onSelectionChange).toHaveBeenCalledWith(['keres']);
    await waitFor(() => expect(screen.queryByPlaceholderText('search')).toBeNull());
  });

  it('clears the selection when the already selected option is tapped', async () => {
    const onSelectionChange = jest.fn();
    const screen = await render(
      <MultiSelectPill
        groups={groups}
        selectedValues={['atena']}
        onSelectionChange={onSelectionChange}
        placeholder="Choose a character"
        singleSelect
      />,
    );

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    await fireEvent.press(screen.getByTestId('multiselect-option-atena'));

    expect(onSelectionChange).toHaveBeenCalledWith([]);
  });

  it('keeps a required selection when deselection is disabled', async () => {
    const onSelectionChange = jest.fn();
    const screen = await render(
      <MultiSelectPill
        groups={groups}
        selectedValues={['atena']}
        onSelectionChange={onSelectionChange}
        singleSelect
        allowDeselect={false}
      />,
    );

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    await fireEvent.press(screen.getByTestId('multiselect-option-atena'));

    expect(onSelectionChange).toHaveBeenCalledWith(['atena']);
  });

  it('renders a single selection as input text instead of a colored pill', async () => {
    const screen = await render(
      <MultiSelectPill
        options={groups[0].options}
        selectedValues={['atena']}
        onSelectionChange={jest.fn()}
        singleSelect
      />,
    );

    expect(screen.getByText('Atena')).toBeTruthy();
    expect(screen.queryByTestId('multiselect-pill-atena')).toBeNull();
  });

  it('adapts the former one-value selector API to the searchable picker', async () => {
    const onValueChange = jest.fn();
    const screen = await render(
      <SingleSelectPill
        options={groups[0].options}
        value={null}
        onValueChange={onValueChange}
        placeholder="Choose a character"
      />,
    );

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    await fireEvent.press(screen.getByTestId('multiselect-option-keres'));

    expect(onValueChange).toHaveBeenCalledWith('keres');
  });
});

it('shows the entity icon beside options that inherit their group appearance', async () => {
  const screen = await render(
    <MultiSelectPill
      groups={[
        {
          key: 'Character',
          label: 'Characters',
          entityType: 'Character',
          options: [{ label: 'Atena', value: 'atena' }],
        },
      ]}
      selectedValues={[]}
      onSelectionChange={jest.fn()}
    />,
  );

  await fireEvent.press(screen.getByTestId('multiselect-trigger'));

  expect(screen.getByTestId('multiselect-option-icon-atena')).toBeTruthy();
});

describe('MultiSelectPill flat mode (options)', () => {
  const options = [
    { label: 'Aventura', value: 'adventure', color: '#f00' },
    { label: 'Mistério', value: 'mystery' },
  ];

  it('skips the group picker (a single synthetic group) and lists options directly', async () => {
    const onSelectionChange = jest.fn();
    const screen = await render(
      <MultiSelectPill
        options={options}
        selectedValues={[]}
        onSelectionChange={onSelectionChange}
        placeholder="Choose tags"
      />,
    );

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    expect(screen.getByText('Aventura')).toBeTruthy();
    expect(screen.getByText('Mistério')).toBeTruthy();
  });

  it('toggles multiple selections without closing the modal', async () => {
    const onSelectionChange = jest.fn();
    const screen = await render(
      <MultiSelectPill
        options={options}
        selectedValues={['adventure']}
        onSelectionChange={onSelectionChange}
      />,
    );

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    await fireEvent.press(screen.getByTestId('multiselect-option-mystery'));

    expect(onSelectionChange).toHaveBeenCalledWith(['adventure', 'mystery']);
  });

  it('keeps unselected options unavailable after reaching a selection limit', async () => {
    const onSelectionChange = jest.fn();
    const screen = await render(
      <MultiSelectPill
        options={options}
        selectedValues={['adventure']}
        onSelectionChange={onSelectionChange}
        maxSelections={1}
      />,
    );

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    await fireEvent.press(screen.getByTestId('multiselect-option-mystery'));

    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('uses the placeholder as the modal title instead of the generic "Select Tags"', async () => {
    const screen = await render(
      <MultiSelectPill
        options={options}
        selectedValues={[]}
        onSelectionChange={jest.fn()}
        placeholder="Choose tags"
      />,
    );

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));

    expect(screen.queryByText('Select Tags')).toBeNull();
    // The placeholder appears twice: inside the pill and as the modal title (a flat list would
    // otherwise show an empty header).
    expect(screen.getAllByText('Choose tags').length).toBe(2);
  });

  it('renders the label above the pill and as the modal title', async () => {
    const screen = await render(
      <MultiSelectPill
        options={options}
        selectedValues={[]}
        onSelectionChange={jest.fn()}
        placeholder="Choose tags"
        label="World Rule Tags"
      />,
    );

    // The label is a persistent title above the field, before the modal is opened.
    expect(screen.getAllByText('World Rule Tags').length).toBe(1);

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));

    // With the modal open, the label is both above the pill and the modal title.
    expect(screen.getAllByText('World Rule Tags').length).toBe(2);
  });
});

/**
 * The field had a variable height: each pill carried a `marginBottom`, so choosing the first option
 * stretched the field by 8px and left the pill above the centre, with the slack underneath. On screens
 * with a narrow field - the presence matrix, the plot one - that was enough to make the whole bar jump.
 * The spacing is now the container's `gap`.
 */
describe('MultiSelectPill, pill spacing', () => {
  const options = [
    { label: 'Atena', value: 'atena' },
    { label: 'Keres', value: 'keres' },
  ];

  /** The field's style, already flattened - it is where the minimum height and the spacing live. */
  const triggerStyleOf = (screen: {
    getByTestId: (id: string) => { props: { style?: unknown } };
  }) =>
    StyleSheet.flatten(screen.getByTestId('multiselect-trigger').props.style as never) as {
      gap?: number;
      minHeight?: number;
    };

  it('separates the pills through the wrap box, with no margin on each one', async () => {
    const screen = await render(
      <MultiSelectPill
        options={options}
        selectedValues={['atena']}
        onSelectionChange={jest.fn()}
      />,
    );

    const content = StyleSheet.flatten(
      screen.getByTestId('multiselect-trigger-content').props.style,
    );
    expect(content.gap).toBe(8);
    expect(content.flexWrap).toBe('wrap');

    const pill = StyleSheet.flatten(screen.getByTestId('multiselect-pill-atena').props.style);
    expect(pill.marginBottom).toBeUndefined();
    expect(pill.marginRight).toBeUndefined();
  });

  it('keeps the trailing icon outside the wrapping content', async () => {
    const screen = await render(
      <MultiSelectPill
        options={options}
        selectedValues={['atena']}
        onSelectionChange={jest.fn()}
      />,
    );

    const trigger = StyleSheet.flatten(screen.getByTestId('multiselect-trigger').props.style);
    const icon = StyleSheet.flatten(screen.getByTestId('multiselect-trigger-icon').props.style);
    expect(trigger.flexWrap).toBeUndefined();
    expect(trigger.alignItems).toBe('center');
    expect(icon.width).toBe(24);
    expect(icon.height).toBe(24);
  });

  it('keeps the same minimum height with and without a selection', async () => {
    const empty = await render(
      <MultiSelectPill options={options} selectedValues={[]} onSelectionChange={jest.fn()} />,
    );
    const filled = await render(
      <MultiSelectPill
        options={options}
        selectedValues={['atena']}
        onSelectionChange={jest.fn()}
      />,
    );

    expect(triggerStyleOf(filled).minHeight).toBe(triggerStyleOf(empty).minHeight);
    // The content's height must not exceed the minimum: a pill (14px of text + 10 of vertical padding)
    // plus the container's padding fits within the 50px.
    expect(triggerStyleOf(filled).minHeight).toBe(50);
  });
});

describe('SingleSelectPill layout', () => {
  it('forwards compact layout styles to its multi-select foundation', async () => {
    const screen = await render(
      <SingleSelectPill
        options={[{ label: 'Name', value: 'name' }]}
        value={null}
        onValueChange={jest.fn()}
        style={{ marginBottom: 0 }}
        triggerStyle={{ height: 50 }}
      />,
    );

    const trigger = StyleSheet.flatten(screen.getByTestId('multiselect-trigger').props.style);
    expect(trigger.height).toBe(50);
  });
});

/**
 * The options list also changed height: the check only existed on the ticked option, and since it is
 * taller than the text, ticking an option pushed the ones below it a few pixels down. The check's space
 * now always exists, ticked or not.
 */
describe('MultiSelectPill, option height in the modal', () => {
  const options = [
    { label: 'Atena', value: 'atena' },
    { label: 'Keres', value: 'keres' },
  ];

  const checkSlotOf = (
    screen: { getByTestId: (id: string) => { props: { style?: unknown } } },
    value: string,
  ) =>
    StyleSheet.flatten(screen.getByTestId(`multiselect-check-${value}`).props.style as never) as {
      width?: number;
      height?: number;
    };

  it('reserves the checkmark space on both the selected and the unselected option', async () => {
    const screen = await render(
      <MultiSelectPill
        options={options}
        selectedValues={['atena']}
        onSelectionChange={jest.fn()}
      />,
    );
    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    await waitFor(() => screen.getByTestId('multiselect-option-atena'));

    expect(checkSlotOf(screen, 'atena')).toMatchObject({ width: 24, height: 24 });
    expect(checkSlotOf(screen, 'keres')).toEqual(checkSlotOf(screen, 'atena'));
  });
});

describe('MultiSelectPill, custom trigger', () => {
  it('opens the identical modal from a caller trigger instead of the pill frame', async () => {
    const { Text, TouchableOpacity } = require('react-native');
    const onSelectionChange = jest.fn();
    const screen = await render(
      <MultiSelectPill
        options={[{ label: 'Harbor', value: 'loc-1' }]}
        selectedValues={[]}
        onSelectionChange={onSelectionChange}
        placeholder="Add locations"
        trigger={(open) => (
          <TouchableOpacity testID="custom-trigger" onPress={open}>
            <Text>icon</Text>
          </TouchableOpacity>
        )}
      />,
    );

    expect(screen.queryByTestId('multiselect-trigger')).toBeNull();
    await fireEvent.press(screen.getByTestId('custom-trigger'));
    await waitFor(() => screen.getByTestId('multiselect-option-loc-1'));
    expect(screen.getByText('Harbor')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('multiselect-option-loc-1'));
    expect(onSelectionChange).toHaveBeenCalledWith(['loc-1']);
  });

  it('keeps a disabled trigger inert', async () => {
    const { Text, TouchableOpacity } = require('react-native');
    const screen = await render(
      <MultiSelectPill
        options={[{ label: 'Harbor', value: 'loc-1' }]}
        selectedValues={[]}
        onSelectionChange={jest.fn()}
        disabled
        trigger={(open) => (
          <TouchableOpacity testID="custom-trigger" onPress={open}>
            <Text>icon</Text>
          </TouchableOpacity>
        )}
      />,
    );

    await fireEvent.press(screen.getByTestId('custom-trigger'));
    expect(screen.queryByTestId('multiselect-option-loc-1')).toBeNull();
  });
});

describe('SingleSelectPill, wording of the list', () => {
  const render1 = (props: Partial<React.ComponentProps<typeof SingleSelectPill>> = {}) =>
    render(
      <SingleSelectPill
        options={[{ label: 'Atena', value: 'atena' }]}
        value={null}
        onValueChange={jest.fn()}
        {...props}
      />,
    );

  it('hands the label, the search hint and the empty text to the list it opens', async () => {
    const screen = await render1({
      label: 'Related character',
      searchPlaceholder: 'Find a character',
      noOptionsText: 'No characters found',
    });

    // The label above the field, and again as the title of the list.
    expect(screen.getByText('Related character')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    expect(screen.getAllByText('Related character')).toHaveLength(2);

    await fireEvent.changeText(screen.getByPlaceholderText('Find a character'), 'zzz');
    expect(screen.getByText('No characters found')).toBeTruthy();
  });

  it('keeps the standard wording when none is given', async () => {
    const screen = await render1();

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));
    await fireEvent.changeText(screen.getByPlaceholderText('search'), 'zzz');

    expect(screen.getByText('no_options_available')).toBeTruthy();
  });

  it('shows the chosen option as the value of the field', async () => {
    const screen = await render1({ value: 'atena', placeholder: 'Choose' });

    expect(screen.getByText('Atena')).toBeTruthy();
    expect(screen.queryByText('Choose')).toBeNull();
  });

  it('keeps a disabled field closed', async () => {
    const screen = await render1({ disabled: true });

    await fireEvent.press(screen.getByTestId('multiselect-trigger'));

    expect(screen.queryByTestId('multiselect-option-atena')).toBeNull();
  });
});
