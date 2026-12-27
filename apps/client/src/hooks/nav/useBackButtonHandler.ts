import { useCallback, useEffect, useRef } from 'react';
import { DrawerActions, useFocusEffect, useNavigation } from '@react-navigation/native';
import { BackHandler } from 'react-native';
import { isWebPlatform } from '@/src/utils/platform/clientFlavor';
import { useHeaderBackActionStore } from '@/src/state/ui/headerBackActionStore';

interface BackButtonHandlerOptions {
  /**
   * Retained for existing callers. Drawer navigators own visible header navigation, so this
   * option no longer changes the header from a nested screen.
   */
  showWebBackButton?: boolean;
  /**
   * Where to go back to when the default is wrong.
   *
   * `goBack` goes back within the focused stack, which is right almost always. It is not when the screen was
   * opened from *another* drawer stack: the stat comparison opened from a character's
   * detail would land on the stats list, and not back on the character, because the stats
   * stack starts at its own list. Whoever knows where it came from passes the correct way back here.
   */
  onBack?: () => void;
}

/**
 * Whether a navigation state has its drawer open: the last `{ type: 'drawer' }` history
 * entry's status, falling back to the state's default. This mirrors
 * `getDrawerStatusFromState` without importing '@react-navigation/drawer', whose index pulls
 * navigator factories that break suites with partial navigation mocks.
 */
function isDrawerOpen(state: unknown): boolean {
  if (typeof state !== 'object' || state === null) {
    return false;
  }
  const history = (state as { history?: unknown }).history;
  if (Array.isArray(history)) {
    for (let index = history.length - 1; index >= 0; index--) {
      const entry = history[index] as { type?: unknown; status?: unknown } | null | undefined;
      if (entry?.type === 'drawer') {
        return entry.status === 'open';
      }
    }
  }
  return (state as { default?: unknown }).default === 'open';
}

/**
 * Custom hook to handle hardware back button presses for nested navigators.
 * It prioritizes going back within the current navigator. If at the root of the nested navigator,
 * it attempts to go back in the parent navigator (DrawerNavigator). If the parent cannot go back,
 * it returns false to allow other BackHandlers (like the app exit handler) to process the event.
 */
export const useBackButtonHandler = ({
  showWebBackButton = false,
  onBack,
}: BackButtonHandlerOptions = {}) => {
  const navigation = useNavigation();
  const setBackAction = useHeaderBackActionStore((state) => state.setBackAction);
  const clearBackAction = useHeaderBackActionStore((state) => state.clearBackAction);
  const consumeCrossStackReturnAction = useHeaderBackActionStore(
    (state) => state.consumeCrossStackReturnAction,
  );
  // The screen this back is pressed on: a way back registered for another screen of the stack is not its.
  const focusedScreenName = useCallback((): string | undefined => {
    try {
      const state = navigation.getState?.();
      return state?.routes[state.index]?.name;
    } catch {
      return undefined;
    }
  }, [navigation]);
  // A ref keeps the custom way back out of the effects' dependencies: the caller almost
  // always passes a new function on every render, and without this the handler would register itself again
  // on every key typed on the screen.
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useFocusEffect(
    useCallback(() => {
      if (!showWebBackButton) {
        return undefined;
      }

      const backAction = () => {
        if (onBackRef.current) onBackRef.current();
        else {
          const crossStackReturn = consumeCrossStackReturnAction(focusedScreenName());
          if (crossStackReturn) crossStackReturn();
          else navigation.goBack();
        }
      };
      setBackAction(backAction);

      return () => clearBackAction(backAction);
    }, [
      clearBackAction,
      consumeCrossStackReturnAction,
      focusedScreenName,
      navigation,
      setBackAction,
      showWebBackButton,
    ]),
  );

  useEffect(() => {
    // The web build has no hardware back button; registering only logs
    // "BackHandler is not supported on web" noise on every screen mount.
    if (isWebPlatform()) {
      return;
    }

    const backAction = () => {
      const parentNavigation = navigation.getParent();
      // -1. An open drawer is the topmost layer: hardware back dismisses it before anything
      // below (stack pops, custom returns) gets a say. Without this the drawer could only be
      // closed by tapping the overlay or the hamburger.
      if (parentNavigation) {
        let drawerOpen = false;
        try {
          drawerOpen = isDrawerOpen(parentNavigation.getState());
        } catch {
          // No state yet (or an unexpected shape): fall through to the stack handling below.
        }
        if (drawerOpen) {
          parentNavigation.dispatch(DrawerActions.closeDrawer());
          return true;
        }
      }
      // 0. Custom back: whoever opened the screen knows where it should go back to.
      if (onBackRef.current) {
        onBackRef.current();
        return true;
      }
      const crossStackReturn = consumeCrossStackReturnAction(focusedScreenName());
      if (crossStackReturn) {
        crossStackReturn();
        return true;
      }
      // 1. Try to go back within the current navigator (nested stack)
      if (navigation.canGoBack()) {
        navigation.goBack();
        return true; // Event handled
      } else {
        // 2. If the current nested stack cannot go back, delegate to the parent navigator (DrawerNavigator).
        // This is the DrawerNavigator's navigation object (fetched above for the drawer check).

        if (parentNavigation && parentNavigation.canGoBack()) {
          // Check if parent can go back
          parentNavigation.goBack(); // Attempt to go back in the parent (DrawerNavigator)
          return true; // Event handled
        }
        // If no parent navigation, or if the parent cannot go back,
        // return false to allow the event to propagate to other BackHandlers.
        // This is crucial for the MainDashboardScreen's "double press to exit" logic.
        return false; // Event not handled by this hook
      }
    };

    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [consumeCrossStackReturnAction, focusedScreenName, navigation]);
};
