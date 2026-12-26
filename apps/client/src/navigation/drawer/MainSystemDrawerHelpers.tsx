import { Ionicons } from '@expo/vector-icons';
import type { DrawerNavigationProp } from '@react-navigation/drawer';
import type { NavigationState, ParamListBase } from '@react-navigation/native';
import { DrawerActions, StackActions, useNavigation } from '@react-navigation/native';
import React from 'react';
import MapIcon from '@/src/components/common/display/MapIcon/MapIcon';
import DrawerMenuButton from '@/src/components/common/navigation/DrawerMenuButton/DrawerMenuButton';
import { useHeaderBackActionStore } from '@/src/state/ui/headerBackActionStore';
import type { MainSystemDrawerParamList } from './MainSystemDrawer';

/**
 * Route names that count as a stack's root for header purposes. `MainSystemDrawer` shows
 * its nested back button only off these roots, and `drawerItemListeners` navigates each
 * drawer entry back to its root: a new stack's list screen belongs here, or the drawer
 * header will draw a back arrow on it.
 */
export const mainSystemStackRootScreens = new Set([
  'Characters',
  'NarrativeElements',
  'Items',
  'ItemJourneys',
  'Locations',
  'GalleryList',
  'BoardList',
  'SketchList',
  'SongList',
  'StoryArcList',
  'Tags',
  'WorldRules',
  'Notes',
  'Plots',
  'OperationLog',
  'StoryAnalysis',
  'CommentsList',
  'StorySettingsIndex',
  'StoryShareIndex',
  'StatList',
  'StoryCalendarList',
  'Manuscript',
  'HelpIndex',
  'DeviceIndex',
  'StoryServerReLogin',
]);

export type MainDashboardScreenNavigationProp = DrawerNavigationProp<MainSystemDrawerParamList>;

export const drawerIcon = (name: keyof typeof Ionicons.glyphMap) =>
  function DrawerMenuIcon({ color, size }: { color: string; size: number }) {
    return <Ionicons name={name} color={color} size={size} />;
  };

/**
 * A drawer icon from a stored icon name (plain/`ion:`/`keres:`), for the arc context
 * entry: the active arc's picked icon, or the fallback when no arc (or no icon) is set.
 */
export const drawerStoredIcon = (name: string | null | undefined, fallback: string) =>
  function DrawerStoredMenuIcon({ color, size }: { color: string; size: number }) {
    return <MapIcon name={name || fallback} size={size} color={color} />;
  };

/** The menu button both drawers show on a narrow screen: it opens and closes the drawer it belongs to. */
export const DrawerToggleButton = ({
  navigation,
}: {
  navigation: DrawerNavigationProp<ParamListBase>;
}) => <DrawerMenuButton onPress={() => navigation.dispatch(DrawerActions.toggleDrawer())} />;

/**
 * Placeholder behind the arc-picker drawer entry: it redirects straight to the dashboard
 * because the entry's `drawerItemPress` (in `MainSystemDrawer`) is intercepted to open the
 * picker instead - this component only renders if that interception is bypassed.
 */
export const ArcContextDrawerScreen = () => {
  const navigation = useNavigation<MainDashboardScreenNavigationProp>();
  React.useEffect(() => navigation.navigate('MainDashboard'), [navigation]);
  return null;
};

/**
 * What the drawer header's back arrow does for the stack on show: the way back a shortcut registered for this
 * screen (the dashboard, say), or else one screen back in the stack. The stack is resolved when the arrow is
 * pressed - the route object received while the header mounts can hold a partial state, while the drawer's
 * navigation always has the live one.
 */
export function headerBackAction({
  navigation,
  routeKey,
  fallbackStackKey,
  screen,
}: {
  navigation: {
    getState: () => { routes: { key: string }[] };
    dispatch: (action: never) => void;
  };
  routeKey: string;
  fallbackStackKey?: string;
  screen: string;
}) {
  return () => {
    const wayBack = useHeaderBackActionStore.getState().consumeCrossStackReturnAction(screen);
    if (wayBack) {
      wayBack();
      return;
    }
    const liveDrawerRoute = navigation.getState().routes.find((route) => route.key === routeKey) as
      | { state?: NavigationState }
      | undefined;
    const target = liveDrawerRoute?.state?.key ?? fallbackStackKey;
    (navigation.dispatch as (action: object) => void)(
      target ? { ...StackActions.pop(), target } : StackActions.pop(),
    );
  };
}
