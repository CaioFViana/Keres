import React, { useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { ThemeContext } from '@/src/theme/ThemeContext';

/**
 * The one loading indicator of the app, drawn in the web's thread language: Keres Knots
 * passes a line through points and ends it in a knot, tied. Here the line is spun out from
 * the first point, through each point in turn, until it reaches the knot at the end — and
 * then it is cut, and spun again. Underneath, the thread not yet spun stays as the web's
 * dashed base.
 *
 * Every screen used to reach for `ActivityIndicator` on its own — its own size, its own colour
 * (or none, falling back to the platform grey), its own centred block with a caption. They all
 * go through here now: the colour defaults to the theme's primary (a caller may still pass one,
 * e.g. `onPrimary` on a coloured button), and `LoadingState` is the centred thread-plus-caption
 * block the list and detail screens show while their first read is in flight.
 *
 * The thread is plain views — short segments on the angle between two points, revealed by an
 * animating clip — so it needs no drawing library and runs anywhere the app does. The theme is
 * read with `useContext` rather than `useTheme` on purpose: the boot screen in `App.tsx`
 * renders before any theme provider exists (and most tests render without one), so the fallback
 * is the default palette's primary until a provider mounts. Someone who asked the system for
 * less motion gets the thread already spun, still.
 */
const FALLBACK_PRIMARY = '#6200EE';

/** Where, as fractions of the width, the thread passes a point; the last one carries the knot. */
const POINT_FRACTIONS = [0.06, 0.3, 0.52, 0.74, 0.94];
/** How far (as a fraction of the height) each stretch bows off the straight line, alternating. */
const BOW_FRACTION = 0.17;
/** The spin, the hold at the knot and the cut, in milliseconds. */
const SPIN_MS = 1900;
const HOLD_MS = 320;
const CUT_MS = 260;

type LoadingSize = 'small' | 'large' | number;

interface Segment {
  cx: number;
  cy: number;
  length: number;
  /** Rotation in degrees, about the segment's own centre. */
  angle: number;
}

interface ThreadGeometry {
  width: number;
  height: number;
  thickness: number;
  /** Solid stretches of the spun thread, bowed between points. */
  segments: Segment[];
  /** The dashed base: the same stretches before the thread is spun over them. */
  dashes: Segment[];
  /** The points the thread passes through (the knot sits on the last). */
  points: { x: number; y: number }[];
  /** Where two sub-stretches meet at a bow's extreme; a bead covers the joint. */
  joints: { x: number; y: number }[];
  knot: { x: number; y: number; radius: number };
  dotRadius: number;
}

function segmentBetween(from: { x: number; y: number }, to: { x: number; y: number }): Segment {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return {
    cx: (from.x + to.x) / 2,
    cy: (from.y + to.y) / 2,
    length: Math.hypot(dx, dy),
    angle: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
}

/** The thread's geometry for a given width: bowed stretches between points, dashed underneath. */
function buildThread(width: number): ThreadGeometry {
  const height = Math.max(10, Math.round(width * 0.21));
  const centerY = height / 2;
  const thickness = Math.max(1.5, Math.round(width * 0.018 * 2) / 2);
  const points = POINT_FRACTIONS.map((fraction) => ({ x: fraction * width, y: centerY }));
  const knotPoint = points[points.length - 1];

  const segments: Segment[] = [];
  const joints: ThreadGeometry['joints'] = [];
  const bow = height * BOW_FRACTION;
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    // Each stretch bows through a midpoint off the line, alternating sides supplementing the
    // ruled look — the web thread's own alternating bow, rotated ninety degrees.
    const mid = {
      x: (from.x + to.x) / 2,
      y: centerY + (index % 2 === 0 ? bow : -bow),
    };
    joints.push(mid);
    segments.push(segmentBetween(from, mid), segmentBetween(mid, to));
  }

  const dashes: Segment[] = [];
  const dashLength = width * 0.045;
  const gap = width * 0.03;
  for (const segment of segments) {
    const radians = (segment.angle * Math.PI) / 180;
    const ux = Math.cos(radians);
    const uy = Math.sin(radians);
    const startX = segment.cx - (segment.length / 2) * ux;
    const startY = segment.cy - (segment.length / 2) * uy;
    for (let along = 0; along < segment.length - dashLength / 2; along += dashLength + gap) {
      const own = Math.min(dashLength, segment.length - along);
      const centerAlong = along + own / 2;
      dashes.push({
        cx: startX + centerAlong * ux,
        cy: startY + centerAlong * uy,
        length: own,
        angle: segment.angle,
      });
    }
  }

  return {
    width,
    height,
    thickness,
    segments,
    dashes,
    points,
    joints,
    knot: { x: knotPoint.x, y: knotPoint.y, radius: Math.max(4, width * 0.045) },
    dotRadius: Math.max(1.8, width * 0.022),
  };
}

function widthForSize(size: LoadingSize): number {
  if (size === 'large') return 132;
  if (size === 'small') return 56;
  return Math.min(176, Math.max(32, size * 2.2));
}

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
  const threadColor = color ?? theme?.colors.primary ?? FALLBACK_PRIMARY;
  const width = widthForSize(size);
  const geometry = useMemo(() => buildThread(width), [width]);

  const [progress] = useState(() => new Animated.Value(0));
  const [cut] = useState(() => new Animated.Value(1));
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => {
        if (alive && enabled) setReduceMotion(true);
      })
      .catch(() => {
        // Unreadable: spin as usual.
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
      cut.setValue(1);
      return undefined;
    }
    // Spin the thread to the knot, hold while it ties, cut it away and spin again. The knot
    // scales in over the last stretch of the spin, so it lands as the thread arrives.
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(progress, {
          toValue: 1,
          duration: SPIN_MS,
          easing: Easing.inOut(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.delay(HOLD_MS),
        Animated.timing(cut, {
          toValue: 0,
          duration: CUT_MS,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: false,
        }),
        // Cut: while the thread is invisible, rewind it and bring the cut back.
        Animated.timing(progress, { toValue: 0, duration: 0, useNativeDriver: false }),
        Animated.timing(cut, { toValue: 1, duration: 0, useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [progress, cut, reduceMotion]);

  const revealedWidth = progress.interpolate({ inputRange: [0, 1], outputRange: [0, width] });
  const knotScale = progress.interpolate({ inputRange: [0.78, 1], outputRange: [0.45, 1] });

  const pieces = (stroke: string, dashed: boolean) =>
    (dashed ? geometry.dashes : geometry.segments).map((segment, index) => (
      <View
        key={index}
        style={{
          position: 'absolute',
          left: segment.cx - segment.length / 2,
          top: segment.cy - geometry.thickness / 2,
          width: segment.length,
          height: geometry.thickness,
          borderRadius: geometry.thickness / 2,
          backgroundColor: stroke,
          transform: [{ rotate: `${segment.angle}deg` }],
        }}
      />
    ));

  const bead = (x: number, y: number, radius: number, fill: string, key: string) => (
    <View
      key={key}
      style={{
        position: 'absolute',
        left: x - radius,
        top: y - radius,
        width: radius * 2,
        height: radius * 2,
        borderRadius: radius,
        backgroundColor: fill,
      }}
    />
  );

  const { knot } = geometry;
  const knotBorder = Math.max(1.5, width * 0.014);

  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      style={[style, { width: geometry.width, height: geometry.height }]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: cut }]}>
        {/* The thread not yet spun: dashed and faint, underneath. */}
        <View style={[StyleSheet.absoluteFill, { opacity: 0.32 }]}>
          {pieces(threadColor, true)}
          {geometry.points.map((point, index) =>
            bead(point.x, point.y, geometry.dotRadius, threadColor, `base-dot-${index}`),
          )}
          {geometry.joints.map((joint, index) =>
            bead(joint.x, joint.y, geometry.thickness * 0.75, threadColor, `base-joint-${index}`),
          )}
          <View
            style={{
              position: 'absolute',
              left: knot.x - knot.radius,
              top: knot.y - knot.radius,
              width: knot.radius * 2,
              height: knot.radius * 2,
              borderRadius: knot.radius,
              borderWidth: knotBorder,
              borderColor: threadColor,
            }}
          />
        </View>

        {/* The spun thread, revealed left to right by the clip; the knot ties at the end. */}
        <Animated.View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            height: geometry.height,
            width: revealedWidth,
            overflow: 'hidden',
          }}
        >
          <View style={{ width: geometry.width, height: geometry.height }}>
            {pieces(threadColor, false)}
            {geometry.points.map((point, index) =>
              bead(point.x, point.y, geometry.dotRadius, threadColor, `lit-dot-${index}`),
            )}
            {geometry.joints.map((joint, index) =>
              bead(joint.x, joint.y, geometry.thickness * 0.75, threadColor, `lit-joint-${index}`),
            )}
            <Animated.View
              style={{
                position: 'absolute',
                left: knot.x - knot.radius,
                top: knot.y - knot.radius,
                width: knot.radius * 2,
                height: knot.radius * 2,
                transform: [{ scale: knotScale }],
              }}
            >
              <View
                style={{
                  width: knot.radius * 2,
                  height: knot.radius * 2,
                  borderRadius: knot.radius,
                  borderWidth: knotBorder,
                  borderColor: threadColor,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <View
                  style={{
                    width: knot.radius * 0.9,
                    height: knot.radius * 0.9,
                    borderRadius: knot.radius * 0.45,
                    backgroundColor: threadColor,
                  }}
                />
              </View>
            </Animated.View>
          </View>
        </Animated.View>
      </Animated.View>
    </View>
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
