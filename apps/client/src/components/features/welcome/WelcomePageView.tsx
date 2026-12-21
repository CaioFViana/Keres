import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Extrapolation,
  FadeInDown,
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { type ThemeColors, useTheme } from '@/src/theme';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import type { ClientFlavor } from '@/src/utils/platform/clientFlavor';
import WelcomeHero from './WelcomeHero';
import {
  WELCOME_TITLE_KEYS,
  welcomeHeroIcon,
  welcomeRows,
  type WelcomePageId,
} from './welcomeContent';

/** Stacked: the picture over the text, for narrow screens. Split: the two side by side, for wide ones. */
export type WelcomeLayout = 'stacked' | 'split';

/** A split page shorter than this gets the smaller picture: the large panel would not fit it. */
const LARGE_PICTURE_MIN_HEIGHT = 420;

/** Where the text starts in a split page: the picture takes this share of the width, and a gap. */
const SPLIT_PICTURE_SHARE = 0.46;
const SPLIT_GAP = 48;

interface WelcomePageViewProps {
  page: WelcomePageId;
  flavor: ClientFlavor;
  layout: WelcomeLayout;
  /** Where this page sits in the pager, and how far the pager has scrolled. */
  index: number;
  scrollX: SharedValue<number>;
  pageWidth: number;
  /** Whether this is the page on screen: the others are present for the swipe, and stay out of reach. */
  active: boolean;
  /** A line above the title, for the first page. */
  eyebrow?: string;
  /** The server asks for an account right after this welcome: the last page says so. */
  accountRequired?: boolean;
  /** What goes under the rows, such as the form of the last page. */
  children?: React.ReactNode;
  /**
   * The fixed height of a split page: what the screen has left once the bars around the pager are
   * paid for. Given, the picture is centered in it for good and the text scrolls on its own; the
   * stacked layout ignores it and scrolls as one column, picture included.
   */
  pageHeight?: number;
  /** Reports this page's measured height, so the pager can be exactly as tall as the step on screen. */
  onHeightChange?: (height: number) => void;
}

/**
 * One step of the first-run welcome: the picture, a title, and a few short rows each led by an icon
 * badge. The text drifts and fades with the swipe, a little behind the page.
 */
const WelcomePageView: React.FC<WelcomePageViewProps> = ({
  page,
  flavor,
  layout,
  index,
  scrollX,
  pageWidth,
  active,
  eyebrow,
  accountRequired,
  children,
  pageHeight,
  onHeightChange,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const split = layout === 'split';
  // Only a split page has a height of its own to center the picture in (see the prop): the
  // stacked pages keep scrolling as one column, picture included.
  const fixedHeight = split ? pageHeight : undefined;
  const pictureWidth = split ? Math.round(pageWidth * SPLIT_PICTURE_SHARE) : pageWidth;
  const styles = useThemedStyles(createStyles, [split, pageWidth, fixedHeight]);

  const bodyStyle = useAnimatedStyle(() => {
    const distance = (scrollX.value - index * pageWidth) / pageWidth;
    return {
      opacity: interpolate(Math.abs(distance), [0, 0.7], [1, 0], Extrapolation.CLAMP),
      transform: [{ translateX: distance * -pageWidth * 0.15 }],
    };
  });

  const bodyContent = (
    <>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text style={styles.title}>{t(WELCOME_TITLE_KEYS[page])}</Text>
      {welcomeRows(page, flavor, accountRequired).map((row) => (
        <View key={row.textKey} style={styles.row}>
          <View style={styles.badge}>
            <Ionicons name={row.icon} size={split ? 24 : 20} color={colors.onPrimaryContainer} />
          </View>
          <Text style={styles.text}>{t(row.textKey)}</Text>
        </View>
      ))}
      {children}
    </>
  );
  const entering = index === 0 ? FadeInDown.duration(480).delay(180) : undefined;
  // Split only: the right inset lives on a plain view inside the scroll, because padding on the
  // scroll itself does not inset its content on web - fields ran flush to the right edge there.
  const paddedBody = split ? (
    <View style={styles.bodyInner} testID="welcome-page-body-inner">
      {bodyContent}
    </View>
  ) : (
    bodyContent
  );

  return (
    <View
      style={styles.page}
      onLayout={
        onHeightChange ? (event) => onHeightChange(event.nativeEvent.layout.height) : undefined
      }
      testID={`welcome-page-${page}`}
      pointerEvents={active ? 'auto' : 'none'}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    >
      <View style={split ? styles.heroColumn : undefined}>
        <WelcomeHero
          icon={welcomeHeroIcon(page, flavor)}
          index={index}
          scrollX={scrollX}
          pageWidth={pageWidth}
          width={pictureWidth}
          size={
            split && (!fixedHeight || fixedHeight >= LARGE_PICTURE_MIN_HEIGHT) ? 'large' : 'regular'
          }
          entrance={index === 0}
        />
      </View>
      {fixedHeight ? (
        <Animated.ScrollView
          style={[styles.body, bodyStyle]}
          contentContainerStyle={styles.bodyContent}
          entering={entering}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator
        >
          {paddedBody}
        </Animated.ScrollView>
      ) : (
        <Animated.View style={[styles.body, bodyStyle]} entering={entering}>
          {paddedBody}
        </Animated.View>
      )}
    </View>
  );
};

const createStyles = (
  colors: ThemeColors,
  [split, pageWidth, fixedHeight]: [boolean, number, number | undefined],
) =>
  StyleSheet.create({
    // Fixed height (split pages only): the picture column takes the whole height and centers the
    // square in it, so the square sits at the same place whatever the text beside it does, and
    // the text scrolls on its own. Without a fixed height the picture simply starts at the top.
    page: {
      width: pageWidth,
      height: fixedHeight,
      flexDirection: split ? 'row' : 'column',
      alignItems: split ? (fixedHeight ? 'stretch' : 'flex-start') : 'center',
    },
    heroColumn: { justifyContent: 'center' },
    // The text column ends before the edge (and, on split, before its own scrollbar): fields and
    // switches sit a little in from the border instead of running under it.
    bodyContent: { paddingBottom: 24 },
    bodyInner: { paddingRight: 16 },
    body: split
      ? { flex: 1, marginLeft: SPLIT_GAP }
      : { width: '100%', paddingTop: 22, paddingHorizontal: 12 },
    eyebrow: {
      fontSize: 13,
      fontWeight: '700',
      letterSpacing: 1,
      textTransform: 'uppercase',
      color: colors.primary,
      marginBottom: 6,
    },
    title: {
      fontSize: split ? 36 : 28,
      fontWeight: 'bold',
      color: colors.text,
      marginBottom: split ? 24 : 18,
    },
    row: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: split ? 20 : 16 },
    badge: {
      width: split ? 44 : 38,
      height: split ? 44 : 38,
      borderRadius: split ? 22 : 19,
      marginRight: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primaryContainer,
    },
    text: { flex: 1, fontSize: split ? 18 : 16, lineHeight: split ? 28 : 24, color: colors.text },
  });

export default WelcomePageView;
