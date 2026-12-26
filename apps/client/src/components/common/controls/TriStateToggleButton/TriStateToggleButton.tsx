import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useMemo } from 'react';
import { StyleSheet, TouchableOpacity, type StyleProp, type ViewStyle } from 'react-native';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import { type ThemeColors, useTheme } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';

interface TriStateToggleButtonProps {
  /** What the button filters by: read by screen readers, and shown as the hover text on the web. */
  label: string;
  value: boolean | undefined; // true, false, or undefined for "any"
  onChange: (newValue: boolean | undefined) => void;
  style?: StyleProp<ViewStyle>;
}

const TriStateToggleButton: React.FC<TriStateToggleButtonProps> = ({
  label,
  value,
  onChange,
  style,
}) => {
  const { colors } = useTheme();

  const handlePress = useCallback(() => {
    if (value === undefined) {
      onChange(true); // From Any to True
    } else if (value === true) {
      onChange(false); // From True to False
    } else {
      onChange(undefined); // From False to Any
    }
  }, [value, onChange]);

  const { iconName, iconColor, backgroundColor } = useMemo(() => {
    if (value === true) {
      return {
        iconName: 'checkmark-circle' as const,
        iconColor: colors.onPrimary,
        backgroundColor: colors.primary,
      };
    } else if (value === false) {
      return {
        iconName: 'close-circle' as const,
        iconColor: colors.onError,
        backgroundColor: colors.error,
      };
    } else {
      // undefined
      return {
        iconName: 'square-outline' as const, // Indifferent symbol
        iconColor: colors.text,
        backgroundColor: colors.card,
      };
    }
  }, [value, colors]);

  const styles = useThemedStyles(createStyles);

  // react-native-web forwards no `title`, which is what the browser shows on hover.
  const setHoverText = useCallback(
    (node: { setAttribute?: (name: string, value: string) => void } | null) => {
      if (isWebPlatform()) node?.setAttribute?.('title', label);
    },
    [label],
  );

  return (
    <TouchableOpacity
      style={[styles.buttonContainer, { backgroundColor: backgroundColor }, style]}
      onPress={handlePress}
      ref={setHoverText as never}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: value === undefined ? 'mixed' : value }}
    >
      <Ionicons name={iconName} size={20} color={iconColor} />
    </TouchableOpacity>
  );
};

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    buttonContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      width: 50,
      height: 50,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
  });

export default TriStateToggleButton;
