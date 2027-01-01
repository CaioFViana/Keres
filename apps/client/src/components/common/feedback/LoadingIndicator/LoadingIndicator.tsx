import React, { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { ThemeContext } from '@/src/theme/ThemeContext';

/**
 * The one loading spinner of the app.
 *
 * Every screen used to reach for `ActivityIndicator` on its own — its own size, its own colour
 * (or none, falling back to the platform grey), its own centred block with a caption. Changing
 * how loading looks meant hunting those down one by one. They all go through here now: the
 * colour defaults to the theme's primary (a caller may still pass one, e.g. `onPrimary` on a
 * coloured button), and `LoadingState` is the centred spinner-plus-caption block the list and
 * detail screens show while their first read is in flight.
 *
 * The theme is read with `useContext` rather than `useTheme` on purpose: the boot screen in
 * `App.tsx` renders before any theme provider exists (and most tests render without one), so
 * the fallback is the default palette's primary until a provider mounts.
 */
const FALLBACK_PRIMARY = '#6200EE';

type LoadingSize = 'small' | 'large' | number;

interface LoadingIndicatorProps {
  size?: LoadingSize;
  /** Defaults to the theme's primary colour. */
  color?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export const LoadingIndicator: React.FC<LoadingIndicatorProps> = ({
  size = 'small',
  color,
  style,
  testID,
}) => {
  const theme = useContext(ThemeContext);
  return (
    <ActivityIndicator
      size={size}
      color={color ?? theme?.colors.primary ?? FALLBACK_PRIMARY}
      style={style}
      testID={testID}
    />
  );
};

interface LoadingStateProps {
  /** Caption under the spinner. Omitted shows the generic "loading…"; `null` hides it. */
  message?: string | null;
  size?: LoadingSize;
  /** Defaults to the theme's primary colour. */
  color?: string;
  /** Extra container style — e.g. `flex: 1` for a whole-screen state. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export const LoadingState: React.FC<LoadingStateProps> = ({
  message,
  size = 'large',
  color,
  style,
  testID,
}) => {
  const { t } = useTranslation();
  const theme = useContext(ThemeContext);
  const caption = message === undefined ? `${t('loading')}...` : message;
  return (
    <View style={[styles.container, style]} testID={testID}>
      <LoadingIndicator size={size} color={color} />
      {caption ? (
        <Text style={[styles.message, { color: theme?.colors.textSecondary ?? '#666666' }]}>
          {caption}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingVertical: 24,
  },
  message: {
    fontSize: 16,
  },
});
