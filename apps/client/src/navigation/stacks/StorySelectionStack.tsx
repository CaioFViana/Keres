import { Ionicons } from '@expo/vector-icons';
import { createDrawerNavigator } from '@react-navigation/drawer';
import type { NavigationState, NavigatorScreenParams } from '@react-navigation/native';
import { StackActions } from '@react-navigation/native';
import FriendshipDrawerIcon from '@/src/components/features/messages/FriendshipDrawerIcon';
import ServerDrawerIcon from '@/src/components/features/messages/ServerDrawerIcon';
import StorySelectionMenu from '@/src/components/common/navigation/SelectionDrawerMenu/SelectionDrawerMenu';
import { useHasRegisteredServers } from '@/src/screens/enter-stack/servers/useHasRegisteredServers';
import ResizableDrawerContent from '@/src/components/common/navigation/ResizableDrawerContent/ResizableDrawerContent';
import ShippedPacksInstallerOverlay from '@/src/components/features/packs/ShippedPacksInstallerOverlay';
import { isServerless } from '@/src/utils/platform/clientFlavor';
import ImportStoryScreen from '@/src/screens/enter-stack/story-entry/ImportStoryScreen';
import ExampleStoriesScreen from '@/src/screens/example-stories/ExampleStoriesScreen';
import { ServerReLoginStackNavigator } from './ServerReLoginStack';
import type { ServerReLoginStackParamList } from './ServerReLoginStack';
import type { HelpStackParamList } from './HelpStack';
import { HelpStackNavigator } from '@/src/navigation/lazyStacks';
import {
  drawerScreenOptions,
  readDrawerHeaderRoute,
  useDrawerChrome,
} from '@/src/navigation/drawer/drawerHeaderOptions';
import { drawerItemListeners } from '@/src/navigation/drawer/drawerInteraction';
import {
  StorySelectionMainStackNavigator,
  type StorySelectionMainStackParamList,
} from '@/src/navigation/stacks/StorySelectionMainStack';
import {
  ServerManagementStackNavigator,
  type ServerManagementStackParamList,
} from '@/src/navigation/stacks/ServerManagementStack';
import {
  FriendshipStackNavigator,
  type FriendshipStackParamList,
} from '@/src/navigation/stacks/FriendshipStack';
import { PacksStackNavigator, type PacksStackParamList } from '@/src/navigation/stacks/PacksStack';
import {
  ShowcaseStackNavigator,
  type ShowcaseStackParamList,
} from '@/src/navigation/stacks/ShowcaseStack';
import { NewsStackNavigator, type NewsStackParamList } from '@/src/navigation/stacks/NewsStack';
import {
  SettingsStackNavigator,
  type SettingsStackParamList,
} from '@/src/navigation/stacks/SettingsStack';

/**
 * The story-selection drawer: one entry per subflow, each subflow its own stack module beside
 * this file (`ServerManagementStack`, `FriendshipStack`, `PacksStack`, `ShowcaseStack`,
 * `NewsStack`, `SettingsStack`, `StorySelectionMainStack`). What stays here is the drawer
 * itself: its param list, the root-screen set the header reads, and the drawer chrome.
 */
export type StorySelectionDrawerParamList = {
  StorySelectionMain: NavigatorScreenParams<StorySelectionMainStackParamList>;
  ServerManagementDrawer: NavigatorScreenParams<ServerManagementStackParamList>;
  ServerReLoginDrawer: NavigatorScreenParams<ServerReLoginStackParamList>;
  FriendshipDrawer: NavigatorScreenParams<FriendshipStackParamList>;
  ImportStory: undefined;
  ExampleStories: undefined;
  PacksDrawer: NavigatorScreenParams<PacksStackParamList>;
  ShowcaseDrawer: NavigatorScreenParams<ShowcaseStackParamList>;
  NewsDrawer: NavigatorScreenParams<NewsStackParamList>;
  Settings: NavigatorScreenParams<SettingsStackParamList>;
  HelpDrawer: NavigatorScreenParams<HelpStackParamList>;
};

const Drawer = createDrawerNavigator<StorySelectionDrawerParamList>();

const storySelectionStackRootScreens = new Set([
  'StorySelectionScreen',
  'ServerManagement',
  'ServerReLoginList',
  'FriendshipList',
  'PackList',
  'ShowcaseHome',
  'NewsHome',
  // The same reason as the story's drawer: the root of a stack opened from the menu shows no arrow.
  'HelpIndex',
  // The settings stack's own root: the drawer entry it sits behind is called `Settings`.
  'SettingsHome',
]);

const StorySelectionNavigator = () => {
  const hasServers = useHasRegisteredServers();
  const chrome = useDrawerChrome();
  const { t, isCompact, isWide, drawerWidth, setDrawerWidth, maximumWidth } = chrome;
  const drawerIcon = (name: keyof typeof Ionicons.glyphMap) =>
    function DrawerMenuIcon({ color, size }: { color: string; size: number }) {
      return <Ionicons name={name} color={color} size={size} />;
    };

  return (
    <>
      <Drawer.Navigator
        defaultStatus={isWide ? 'open' : 'closed'}
        drawerContent={(props) => (
          <ResizableDrawerContent
            {...props}
            drawerId="story-selection"
            drawerWidth={drawerWidth}
            maximumWidth={maximumWidth}
            onDrawerWidthChange={setDrawerWidth}
            resizable={!isCompact}
          >
            <StorySelectionMenu
              state={props.state}
              navigation={props.navigation}
              drawerId="story-selection"
              hasServers={hasServers}
            />
          </ResizableDrawerContent>
        )}
        screenOptions={({ navigation, route }) => {
          const header = readDrawerHeaderRoute(route);
          const showNestedBackButton =
            (header.activeRouteName !== route.name &&
              !storySelectionStackRootScreens.has(header.activeRouteName)) ||
            header.nestedStackHasBack;
          // Same lazy resolution as the main drawer's back button: the route object captured
          // while the header mounts can hold a partial state, so the live target is read
          // from the drawer navigation at press time.
          const goBackInNestedStack = () => {
            const liveDrawerRoute = navigation
              .getState()
              .routes.find((drawerRoute) => drawerRoute.key === route.key) as
              | (typeof route & { state?: NavigationState })
              | undefined;
            const target = liveDrawerRoute?.state?.key ?? header.nestedStackKey;

            if (target) {
              navigation.dispatch({ ...StackActions.pop(), target });
            } else {
              navigation.dispatch(StackActions.pop());
            }
          };

          return drawerScreenOptions({
            chrome,
            navigation,
            route,
            header,
            showNestedBackButton,
            goBack: goBackInNestedStack,
          });
        }}
      >
        <Drawer.Screen
          name="StorySelectionMain"
          component={StorySelectionMainStackNavigator}
          options={{
            title: t('story_selection_title'),
            drawerLabel: t('story_selection_title'),
            drawerIcon: drawerIcon('book-outline'),
          }}
          listeners={drawerItemListeners('StorySelectionMain', 'StorySelectionScreen')}
        />
        {/* Servers and friends only exist with a server: a serverless build registers neither. */}
        {isServerless() ? null : (
          <>
            <Drawer.Screen
              name="ServerManagementDrawer"
              component={ServerManagementStackNavigator}
              options={{
                title: t('manage_servers'),
                drawerLabel: t('manage_servers'),
                drawerIcon: ({ color, size }) => <ServerDrawerIcon color={color} size={size} />,
              }}
              listeners={drawerItemListeners('ServerManagementDrawer', 'ServerManagement')}
            />
            <Drawer.Screen
              name="ServerReLoginDrawer"
              component={ServerReLoginStackNavigator}
              options={{
                title: t('server_relogin_title'),
                drawerLabel: t('server_relogin_title'),
                drawerIcon: drawerIcon('log-in-outline'),
              }}
              listeners={drawerItemListeners('ServerReLoginDrawer', 'ServerReLoginList')}
            />
            <Drawer.Screen
              name="ShowcaseDrawer"
              component={ShowcaseStackNavigator}
              options={{
                title: t('showcase_title'),
                drawerLabel: t('showcase_title'),
                drawerIcon: drawerIcon('storefront-outline'),
              }}
              listeners={drawerItemListeners('ShowcaseDrawer', 'ShowcaseHome')}
            />
            <Drawer.Screen
              name="NewsDrawer"
              component={NewsStackNavigator}
              options={{
                title: t('news_title'),
                drawerLabel: t('news_title'),
                drawerIcon: drawerIcon('newspaper-outline'),
              }}
              listeners={drawerItemListeners('NewsDrawer', 'NewsHome')}
            />
            <Drawer.Screen
              name="FriendshipDrawer"
              component={FriendshipStackNavigator}
              options={{
                title: t('manage_friendships'),
                drawerLabel: t('manage_friendships'),
                drawerIcon: ({ color, size }) => <FriendshipDrawerIcon color={color} size={size} />,
              }}
              listeners={drawerItemListeners('FriendshipDrawer', 'FriendshipList')}
            />
          </>
        )}
        {/*
        Importing lives in the main menu, not in a story's menu: it creates a new story, so there is
        no active one at that point. Taking a story out (publish, export) lives in the story's own menu.
      */}
        <Drawer.Screen
          name="ImportStory"
          component={ImportStoryScreen}
          options={{
            title: t('import_story_title'),
            drawerLabel: t('import_story_title'),
            drawerIcon: drawerIcon('download-outline'),
          }}
          listeners={drawerItemListeners('ImportStory')}
        />
        {/*
        Same reasoning as Import and the examples below: a pack is made from a story and
        applied when a new one is created, so it belongs to the app's menu rather than to any single
        story's.
      */}
        <Drawer.Screen
          name="PacksDrawer"
          component={PacksStackNavigator}
          options={{
            title: t('packs_title'),
            drawerLabel: t('packs_title'),
            drawerIcon: drawerIcon('archive-outline'),
          }}
          listeners={drawerItemListeners('PacksDrawer', 'PackList')}
        />
        {/*
        Same reasoning as Import above: installing an example creates a new
        story, so it depends on (and belongs to the menu of) no already-open story.
      */}
        <Drawer.Screen
          name="ExampleStories"
          component={ExampleStoriesScreen}
          options={{
            title: t('examples_title'),
            drawerLabel: t('examples_title'),
            drawerIcon: drawerIcon('flask-outline'),
          }}
          listeners={drawerItemListeners('ExampleStories')}
        />
        <Drawer.Screen
          name="HelpDrawer"
          component={HelpStackNavigator}
          options={{
            title: t('help_title'),
            drawerLabel: t('help_title'),
            drawerIcon: drawerIcon('help-circle-outline'),
          }}
          listeners={drawerItemListeners('HelpDrawer', 'HelpIndex')}
        />
        <Drawer.Screen
          name="Settings"
          component={SettingsStackNavigator}
          options={{
            title: t('settings_title'),
            drawerLabel: t('settings_title'),
            drawerIcon: drawerIcon('settings-outline'),
          }}
          listeners={drawerItemListeners('Settings', 'SettingsHome')}
        />
      </Drawer.Navigator>
      <ShippedPacksInstallerOverlay />
    </>
  );
};

export default StorySelectionNavigator;
