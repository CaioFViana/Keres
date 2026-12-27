import type { DrawerContentComponentProps } from '@react-navigation/drawer';
import { DrawerContentScrollView } from '@react-navigation/drawer';
import React, { useEffect, useRef, useState } from 'react';
import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { StyleSheet, View } from 'react-native';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import type { GuideDrawerId } from '@/src/guides/types';
import {
  registerGuideDrawer,
  unregisterGuideDrawer,
} from '@/src/navigation/drawer/drawerGuideRegistry';
import type { ThemeColors } from '@/src/theme';
import { AnchoredDrawerItemList } from './AnchoredDrawerItemList';
import { useThemedStyles } from '@/src/theme/useThemedStyles';
import { webOnlyStyle } from '@/src/theme/webStyle';
import { usePanResponder } from '@/src/hooks/ui/usePanResponder';

export const DRAWER_MIN_WIDTH = 280;
export const DRAWER_DEFAULT_WIDTH = 280;
export const DRAWER_MAX_WIDTH = 520;

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(Math.max(value, minimum), maximum);

export function useResizableDrawerWidth(viewportWidth: number) {
  const maximumWidth = Math.max(
    DRAWER_MIN_WIDTH,
    Math.min(DRAWER_MAX_WIDTH, Math.floor(viewportWidth * 0.5)),
  );
  const [drawerWidth, setDrawerWidth] = useState(DRAWER_DEFAULT_WIDTH);

  const [prevMaximumWidth, setPrevMaximumWidth] = useState(maximumWidth);
  if (maximumWidth !== prevMaximumWidth) {
    setPrevMaximumWidth(maximumWidth);
    setDrawerWidth((current) => clamp(current, DRAWER_MIN_WIDTH, maximumWidth));
  }

  return { drawerWidth, setDrawerWidth, maximumWidth };
}

interface ResizableDrawerContentProps extends DrawerContentComponentProps {
  drawerWidth: number;
  maximumWidth: number;
  onDrawerWidthChange: (width: number) => void;
  resizable: boolean;
  /** Which navigator this drawer belongs to; keys the tour anchors and the guide registry. */
  drawerId: GuideDrawerId;
  /** Replaces the plain list of the drawer's routes, for a menu that groups them. */
  children?: React.ReactNode;
}

const ResizableDrawerContent: React.FC<ResizableDrawerContentProps> = ({
  drawerWidth,
  maximumWidth,
  onDrawerWidthChange,
  resizable,
  drawerId,
  children,
  ...drawerProps
}) => {
  const currentWidthRef = useRef(drawerWidth);
  const dragStartWidthRef = useRef(drawerWidth);
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const containerRef = useRef<ViewInstance | null>(null);
  const scrollOffsetRef = useRef(0);

  useEffect(() => {
    currentWidthRef.current = drawerWidth;
  }, [drawerWidth]);

  // The guide host lives outside the drawer, so the drawer publishes the handle the tours
  // drive: navigation for opening, the scroll view for scrolling to a group.
  useEffect(() => {
    registerGuideDrawer(drawerId, {
      navigation: drawerProps.navigation,
      scrollTo: (y: number) => scrollRef.current?.scrollTo({ y, animated: true }),
      getScrollOffset: () => scrollOffsetRef.current,
      // The scroll view starts at the container's top edge, so the container's window Y
      // is the scroll view's window Y - measured off the View, which types the call.
      measureScrollWindowY: () =>
        new Promise((resolve) => {
          const container = containerRef.current;
          if (!container) {
            resolve(null);
            return;
          }
          try {
            container.measureInWindow((_x, y) => resolve(y));
          } catch {
            resolve(null);
          }
        }),
    });
    return () => {
      unregisterGuideDrawer(drawerId);
    };
  }, [drawerId, drawerProps.navigation]);

  const panResponder = usePanResponder({
    onStartShouldSetPanResponder: () => resizable,
    onMoveShouldSetPanResponder: (_, gestureState) =>
      resizable && Math.abs(gestureState.dx) > Math.abs(gestureState.dy),
    onPanResponderGrant: () => {
      dragStartWidthRef.current = currentWidthRef.current;
    },
    onPanResponderMove: (_, gestureState) => {
      onDrawerWidthChange(
        clamp(dragStartWidthRef.current + gestureState.dx, DRAWER_MIN_WIDTH, maximumWidth),
      );
    },
    onPanResponderTerminationRequest: () => false,
  });

  const styles = useThemedStyles(createStyles, [resizable]);

  return (
    <View ref={containerRef} style={styles.container}>
      <DrawerContentScrollView
        {...drawerProps}
        // The drawer's own typings still name the old class type for this ref.
        ref={scrollRef as unknown as React.ComponentProps<typeof DrawerContentScrollView>['ref']}
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        scrollEventThrottle={16}
        onScroll={(event) => {
          scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
        }}
      >
        {children ?? (
          <AnchoredDrawerItemList
            state={drawerProps.state}
            navigation={drawerProps.navigation}
            descriptors={drawerProps.descriptors}
            drawerId={drawerId}
          />
        )}
      </DrawerContentScrollView>
      {resizable && (
        <View style={styles.resizeHandle} {...panResponder.panHandlers}>
          <View style={styles.resizeIndicator} />
        </View>
      )}
    </View>
  );
};

const createStyles = (colors: ThemeColors, [resizable]: [boolean]) =>
  StyleSheet.create({
    container: {
      flex: 1,
    },
    content: {
      flexGrow: 1,
      // SafeAreaWrapper already reserves the window's insets for the whole application. The
      // DrawerContentScrollView would add those same insets again, leaving the menu's first item further from
      // the top than the last one is from the bottom.
      paddingBottom: 12,
      paddingTop: 12,
    },
    scrollView: {
      // The handle overlaps the drawer's right edge. Reserving the same width for the ScrollView keeps its
      // scrollbar visible, beside the handle, rather than behind it.
      marginRight: resizable ? 10 : 0,
    },
    resizeHandle: {
      alignItems: 'center',
      bottom: 0,
      justifyContent: 'center',
      position: 'absolute',
      right: 0,
      top: 0,
      width: 10,
      zIndex: 10,
      ...(isWebPlatform() ? webOnlyStyle({ cursor: 'col-resize', userSelect: 'none' }) : {}),
    },
    resizeIndicator: {
      backgroundColor: colors.border,
      borderRadius: 1,
      height: '100%',
      opacity: 0.45,
      width: 2,
    },
  });

export default ResizableDrawerContent;
