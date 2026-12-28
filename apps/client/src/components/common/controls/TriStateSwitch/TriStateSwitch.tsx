import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Animated, Easing, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTheme } from '@/src/theme';

export interface TriStateOption<T extends string> {
  value: T;
  icon: keyof typeof Ionicons.glyphMap;
  /** What this segment means, read by screen readers and shown as the hover text on the web. */
  label: string;
}

interface TriStateSwitchProps<T extends string> {
  options: readonly TriStateOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
}

const SEGMENT_WIDTH = 34;
const SEGMENT_HEIGHT = 30;

/**
 * A switch with one stop per option, shown as icons on a single track - the three-state sibling
 * of `ThemedSwitch`. The selected segment rides a thumb that glides along the track, in the
 * theme's colours; every stop stays visible and tappable, so the choice itself is the label.
 */
const TriStateSwitch = <T extends string>({
  options,
  value,
  onValueChange,
  disabled = false,
  style,
  testID,
  accessibilityLabel,
}: TriStateSwitchProps<T>) => {
  const { colors } = useTheme();
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const [thumbPosition] = useState(() => new Animated.Value(selectedIndex));
  const isInitialRender = useRef(true);

  useEffect(() => {
    if (isInitialRender.current) {
      isInitialRender.current = false;
      return;
    }
    const animation = Animated.timing(thumbPosition, {
      toValue: selectedIndex,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [thumbPosition, selectedIndex]);

  const thumbTranslateX = useMemo(
    () =>
      thumbPosition.interpolate({
        inputRange: options.map((_, index) => index),
        outputRange: options.map((_, index) => index * SEGMENT_WIDTH),
      }),
    [options, thumbPosition],
  );

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      style={[
        styles.track,
        {
          borderColor: colors.border,
          backgroundColor: colors.card,
          opacity: disabled ? 0.5 : 1,
        },
        style,
      ]}
    >
      <Animated.View
        style={[
          styles.thumb,
          {
            backgroundColor: colors.primary,
            transform: [{ translateX: thumbTranslateX }],
          },
        ]}
      />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <TouchableOpacity
            key={option.value}
            activeOpacity={0.8}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: selected, disabled }}
            // The web build reads the `aria-*` form: without it the role says "radio" and nothing says which is selected.
            aria-checked={selected}
            aria-disabled={disabled}
            disabled={disabled}
            testID={testID ? `${testID}-${option.value}` : undefined}
            onPress={() => onValueChange(option.value)}
            style={styles.segment}
          >
            <Ionicons
              name={option.icon}
              size={17}
              color={selected ? colors.onPrimary : colors.textSecondary}
            />
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  track: {
    height: SEGMENT_HEIGHT,
    borderRadius: SEGMENT_HEIGHT / 2,
    borderWidth: 1,
    padding: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  thumb: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: SEGMENT_WIDTH,
    height: SEGMENT_HEIGHT,
    borderRadius: SEGMENT_HEIGHT / 2,
  },
  segment: {
    width: SEGMENT_WIDTH,
    height: SEGMENT_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default TriStateSwitch;
