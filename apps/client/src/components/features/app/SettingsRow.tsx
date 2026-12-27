import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTheme } from '@/src/theme';

interface SettingsRowProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  /** A small pill after the label, for a warning the name alone does not carry (e.g. EXPERIMENTAL). */
  badge?: string;
  hint?: string;
  /** What is changed on the row: a switch, a button. Sits at the right of the text. */
  control?: React.ReactNode;
  /** What is changed on the row when it needs the width: a field or a list, under the text. */
  below?: React.ReactNode;
  /** A row that does something when touched, drawn with a chevron. */
  onPress?: () => void;
  destructive?: boolean;
  testID?: string;
}

/** One setting: an icon tile, what it is called, a line saying what it does now, and how to change it. */
const SettingsRow: React.FC<SettingsRowProps> = ({
  icon,
  label,
  badge,
  hint,
  control,
  below,
  onPress,
  destructive = false,
  testID,
}) => {
  const { colors } = useTheme();
  const tone = destructive ? colors.error : colors.onPrimaryContainer;
  const tile = destructive ? `${colors.error}22` : colors.primaryContainer;

  const content = (
    <>
      <View style={styles.top}>
        <View style={[styles.tile, { backgroundColor: tile }]}>
          <Ionicons name={icon} size={19} color={tone} />
        </View>
        <View style={styles.text}>
          <View style={styles.labelLine}>
            <Text style={[styles.label, { color: destructive ? colors.error : colors.text }]}>
              {label}
            </Text>
            {badge ? (
              <View
                style={[styles.badge, { backgroundColor: colors.primaryContainer }]}
                testID="settings-row-badge"
              >
                <Text
                  style={[styles.badgeText, { color: colors.onPrimaryContainer }]}
                  accessibilityLabel={badge}
                >
                  {badge}
                </Text>
              </View>
            ) : null}
          </View>
          {hint ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{hint}</Text> : null}
        </View>
        {control}
        {onPress ? (
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        ) : null}
      </View>
      {below ? <View style={styles.below}>{below}</View> : null}
    </>
  );

  if (onPress) {
    return (
      <TouchableOpacity
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.row}
        onPress={onPress}
      >
        {content}
      </TouchableOpacity>
    );
  }
  return (
    <View testID={testID} style={styles.row}>
      {content}
    </View>
  );
};

const styles = StyleSheet.create({
  row: { paddingHorizontal: 14, paddingVertical: 12 },
  top: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 36 },
  tile: {
    alignItems: 'center',
    borderRadius: 9,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  text: { flexGrow: 1, flexShrink: 1 },
  labelLine: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  label: { fontSize: 16, fontWeight: '600' },
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase' },
  hint: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  below: { marginLeft: 48, marginTop: 10 },
});

export default SettingsRow;
