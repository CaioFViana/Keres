import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTheme } from '@/src/theme';

interface ShowcaseTabsProps<K extends string> {
  tabs: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
  /**
   * `filled` (the showcase catalogue's segmented control, the selected part filled) or
   * `underline` (the news feed's sections, text with a rule under the one being read).
   */
  variant?: 'filled' | 'underline';
}

/** The parts of a server's public site, side by side: the one being looked at is filled. */
function ShowcaseTabs<K extends string>({
  tabs,
  value,
  onChange,
  variant = 'filled',
}: ShowcaseTabsProps<K>) {
  const { colors } = useTheme();
  const underline = variant === 'underline';

  return (
    <View
      style={[underline ? styles.underlineBar : styles.bar, { borderColor: colors.border }]}
      accessibilityRole="tablist"
    >
      {tabs.map((tab) => {
        const selected = tab.key === value;
        return (
          <TouchableOpacity
            key={tab.key}
            testID={`showcase-tab-${tab.key}`}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(tab.key)}
            style={[
              styles.tab,
              !underline && selected && { backgroundColor: colors.primary },
              underline && selected && { borderBottomColor: colors.primary, borderBottomWidth: 2 },
            ]}
          >
            <Text
              style={[
                styles.label,
                underline && styles.underlineLabel,
                { color: selected ? (underline ? colors.primary : colors.onPrimary) : colors.text },
              ]}
              numberOfLines={1}
            >
              {tab.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderWidth: 1, borderRadius: 10, overflow: 'hidden' },
  underlineBar: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center' },
  label: { fontSize: 15, fontWeight: '600' },
  underlineLabel: { fontSize: 16 },
});

export default ShowcaseTabs;
