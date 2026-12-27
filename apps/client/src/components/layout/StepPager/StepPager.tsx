import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ScrollViewInstance } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

interface useStepPagerOptions {
  /** The page on screen, as the screen knows it: buttons change it, the swipe reports it. */
  page: number;
  pageWidth: number;
  /**
   * Called with the page a swipe asks for. Return `false` to veto it - a step that cannot be left
   * yet: the pager heads back to the page on screen instead of reporting the change. Returning
   * nothing (or true) accepts it.
   */
  onPageChange: (page: number) => boolean | void;
}

/**
 * Keeps the screen's idea of the current page and the pager's position as one.
 *
 * Either one can be the one that moves: a button changes `page` and the pager scrolls there; a swipe
 * - or a trackpad, or a mouse wheel - moves the pager and the page is reported as soon as the scroll
 * passes the middle between two pages, not when it comes to rest. Waiting for the rest was the bug:
 * some inputs never send the "momentum ended" event, so the dots showed the third page while the
 * screen still believed in the first - Back hidden, Next going nowhere.
 *
 * A scroll the code itself started (a button) is not reported on the way: passing the middle
 * pages on the way to the third would otherwise turn a request for the third into the second.
 *
 * A page the screen vetoes (see `onPageChange`) is answered by heading back to the page on screen:
 * the report only raises the signal, and an effect does the travelling - the shared values are
 * touched by the scroll worklet and by effects, never by a callback the scroll schedules.
 */
export function useStepPager({ page, pageWidth, onPageChange }: useStepPagerOptions) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  /** The horizontal offset, kept on the UI thread so the swipe drives animations without a render per frame. */
  const scrollX = useSharedValue(0);
  /** The page a scroll started by code is heading to, or -1 when there is none. */
  const heading = useSharedValue(-1);
  /** The page last reported or requested, on both threads, so only a change is ever reported. */
  const known = useSharedValue(page);
  const knownRef = useRef(page);
  /** Raised by a vetoed report; the page effect below does the travelling back. */
  const [snapBack, setSnapBack] = useState(0);
  /** The last veto signal the page effect has already travelled back for. */
  const handledSnapRef = useRef(0);

  const report = useCallback(
    (next: number) => {
      if (onPageChange(next) === false) {
        setSnapBack((count) => count + 1);
        return;
      }
      knownRef.current = next;
    },
    [onPageChange],
  );

  const onScroll = useAnimatedScrollHandler({
    // A hand on the pager takes it back from whatever code was scrolling it.
    onBeginDrag: () => {
      heading.value = -1;
    },
    onScroll: (event) => {
      const x = event.contentOffset.x;
      scrollX.value = x;
      if (pageWidth <= 0) return;
      if (heading.value >= 0) {
        // Arrived (within a pixel or two): from here on the scroll is the person's again.
        if (Math.abs(x - heading.value * pageWidth) < 2) heading.value = -1;
        return;
      }
      const at = Math.round(x / pageWidth);
      if (at !== known.value) {
        known.value = at;
        scheduleOnRN(report, at);
      }
    },
  });

  // A page asked for from outside - a button, the back key - scrolls there. One that the scroll
  // itself just reported is already where it should be, and must not be scrolled to again.
  useEffect(() => {
    if (snapBack > handledSnapRef.current) {
      // A vetoed swipe travelling back: the page on screen did not change, so the button branch
      // below would do nothing - head back to the page on screen instead, and swallow reports
      // until arrival, like a button scroll in reverse.
      handledSnapRef.current = snapBack;
      known.value = knownRef.current;
      heading.value = knownRef.current;
      scrollRef.current?.scrollTo({ x: knownRef.current * pageWidth, animated: true });
      // Inputs with no "begin drag" (a wheel, a trackpad) may never come back near the page:
      // give the pager back anyway, as the button path does.
      const giveBack = setTimeout(() => {
        if (heading.value === knownRef.current) heading.value = -1;
      }, 900);
      return () => clearTimeout(giveBack);
    }
    if (page === knownRef.current) return;
    knownRef.current = page;
    known.value = page;
    heading.value = page;
    scrollRef.current?.scrollTo({ x: page * pageWidth, animated: true });
    // Inputs with no "begin drag" (a wheel, a trackpad) cannot take it back: it is given back anyway.
    const giveBack = setTimeout(() => {
      heading.value = -1;
    }, 900);
    return () => clearTimeout(giveBack);
  }, [page, snapBack, pageWidth, known, heading]);

  // A window that changes width moves the pages: stay on the one being read.
  useEffect(() => {
    scrollRef.current?.scrollTo({ x: knownRef.current * pageWidth, animated: false });
  }, [pageWidth]);

  // Separate, not an object: a ref may only be handed on as it is, never read out of a bundle.
  return [scrollX, scrollRef, onScroll] as const;
}

interface StepPagerProps {
  scrollRef: ReturnType<typeof useStepPager>[1];
  onScroll: ReturnType<typeof useStepPager>[2];
  pageWidth: number;
  /**
   * The height of the page on screen, when measured. Without it the pager is as tall as its
   * tallest page: on the stacked first-run welcome that left every shorter step a screenful of blank
   * scroll under it, because the preferences step is much taller than the others.
   */
  height?: number;
  children: React.ReactNode;
}

/**
 * The steps side by side in a horizontal, paged scroll: a swipe moves between them, and
 * the buttons ask for the same movement. All pages stay mounted - that is what lets the next one
 * slide in under the finger instead of appearing after it.
 */
const StepPager: React.FC<StepPagerProps> = ({
  scrollRef,
  onScroll,
  pageWidth,
  height,
  children,
}) => (
  <Animated.ScrollView
    ref={scrollRef as never}
    horizontal
    pagingEnabled
    bounces={false}
    showsHorizontalScrollIndicator={false}
    keyboardShouldPersistTaps="handled"
    scrollEventThrottle={16}
    onScroll={onScroll}
    style={{ width: pageWidth, flexGrow: 0, height }}
    testID="step-pager"
  >
    {children}
  </Animated.ScrollView>
);

export default StepPager;
